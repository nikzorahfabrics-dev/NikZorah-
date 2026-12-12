import crypto from 'crypto';
import type { Request, Response } from 'express';
import {
  calculateCheckoutBreakdown,
  isOrderEditableByCustomerStatus,
} from '../shared/businessPolicy.js';
import {
  firebaseConfig,
  fromFirestoreValue,
  toFirestoreValue,
} from './aiProductAssistant.js';
import { FieldValue, Timestamp, getAdminFirebaseServices } from './firebaseAdmin.js';
import {
  validateAuthoritativeCheckout,
  type AuthoritativeProductPriceRecord,
  type CheckoutItemInput,
} from './checkoutSecurity.js';
import { authenticateVerifiedCustomerSession } from './customerAuthSecurity.js';
import { defaultSecurityMonitoring } from './securityMonitoring.js';
import { extractClientIp } from './securityMiddleware.js';
import { recordCustomerActivity } from './customerActivityLog.js';

function isTestRuntime(): boolean {
  return Boolean(process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV === 'test');
}

function isServerFlagTrue(envName: string, defaultValue: boolean): boolean {
  const raw = process.env[envName];
  if (typeof raw !== 'string' || !raw.trim()) return defaultValue;
  const norm = raw.trim().toLowerCase();
  if (norm === 'true' || norm === '1' || norm === 'yes') return true;
  if (norm === 'false' || norm === '0' || norm === 'no') return false;
  return defaultValue;
}

export function resolveAllowedOrderPaymentMethod(requestedRaw: unknown):
  | { ok: true; paymentMethod: 'COD' | 'BankTransfer' | 'JazzCash' | 'Easypaisa' | 'Card' | 'Raast'; paymentStatus: 'Unpaid' | 'PendingVerification' }
  | { ok: false; code: string; error: string } {
  const method = typeof requestedRaw === 'string' && requestedRaw.trim() ? requestedRaw.trim() : 'COD';
  if (method === 'COD') {
    if (!isServerFlagTrue('FEATURE_COD', true)) {
      return { ok: false, code: 'PAYMENT_METHOD_DISABLED', error: 'Cash on Delivery is currently disabled.' };
    }
    return { ok: true, paymentMethod: 'COD', paymentStatus: 'Unpaid' };
  }
  if (method === 'BankTransfer') {
    return { ok: true, paymentMethod: 'BankTransfer', paymentStatus: 'PendingVerification' };
  }
  const flagMap: Record<string, { enabledEnv: string; credEnvs: string[]; label: string }> = {
    JazzCash: {
      enabledEnv: 'FEATURE_JAZZCASH',
      credEnvs: ['JAZZCASH_MERCHANT_ID', 'JAZZCASH_PASSWORD', 'JAZZCASH_INTEGRITY_SALT'],
      label: 'JazzCash',
    },
    Easypaisa: {
      enabledEnv: 'FEATURE_EASYPAISA',
      credEnvs: ['EASYPAISA_STORE_ID', 'EASYPAISA_HASH_KEY'],
      label: 'Easypaisa',
    },
    Card: {
      enabledEnv: 'FEATURE_STRIPE',
      credEnvs: ['STRIPE_SECRET_KEY'],
      label: 'Card (Stripe)',
    },
    Raast: {
      enabledEnv: 'FEATURE_RAAST',
      credEnvs: ['RAAST_MERCHANT_IBAN'],
      label: 'Raast',
    },
  };
  const entry = flagMap[method];
  if (!entry) {
    return { ok: false, code: 'INVALID_PAYMENT_METHOD', error: `Unsupported payment method "${method}".` };
  }
  const enabled = isServerFlagTrue(entry.enabledEnv, false);
  const configured = entry.credEnvs.every((k) => Boolean((process.env[k] || '').trim()));
  if (!enabled || !configured) {
    return {
      ok: false,
      code: 'PAYMENT_METHOD_DISABLED',
      error: `${entry.label} is not active or configured. Use Cash on Delivery (COD) or Bank Transfer.`,
    };
  }
  return {
    ok: true,
    paymentMethod: method as 'JazzCash' | 'Easypaisa' | 'Card' | 'Raast',
    paymentStatus: 'PendingVerification',
  };
}

function getFirestoreBaseUrl(): string {
  const projectId = firebaseConfig.projectId;
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(dbId)}`;
}

function getDocName(collectionName: string, docId: string): string {
  const projectId = firebaseConfig.projectId;
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  return `projects/${projectId}/databases/${dbId}/documents/${collectionName}/${docId}`;
}

function parseFirestoreDoc(docJson: {
  name?: string;
  fields?: Record<string, unknown>;
}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (docJson.name) {
    out.id = docJson.name.split('/').pop() || '';
  }
  for (const [k, v] of Object.entries(docJson.fields || {})) {
    out[k] = fromFirestoreValue(v);
  }
  return out;
}

export interface CustomerOrderItemUpdate {
  productId: string;
  quantity: number;
  selectedVariant?: string;
  unitPrice?: number;
}

export interface CustomerOrderPatchInput {
  customerName?: string;
  phone?: string;
  email?: string;
  city?: string;
  address?: string;
  postalCode?: string;
  deliveryInstructions?: string;
  items?: CustomerOrderItemUpdate[];
  // Explicit disallowed tampering fields inspected if supplied:
  paymentStatus?: unknown;
  orderStatus?: unknown;
  paymentMethod?: unknown;
  userId?: unknown;
  subtotal?: unknown;
  discount?: unknown;
  deliveryCharges?: unknown;
  total?: unknown;
  loyaltyRedeemed?: unknown;
}

const FORBIDDEN_CUSTOMER_ORDER_FIELDS = [
  'paymentStatus',
  'orderStatus',
  'paymentMethod',
  'userId',
  'subtotal',
  'discount',
  'deliveryCharges',
  'total',
  'loyaltyRedeemed',
] as const;

export async function validateCustomerOrderModification(params: {
  existingOrder: Record<string, unknown>;
  callerUid: string;
  patch: CustomerOrderPatchInput;
  idToken: string;
  productLookup?: (
    productId: string,
    idToken: string
  ) => Promise<AuthoritativeProductPriceRecord | null>;
  couponLookup?: (
    couponCode: string,
    subtotalPkr: number,
    idToken: string
  ) => Promise<{ valid: boolean; discountAmount: number; code?: string; error?: string }>;
}): Promise<
  | {
      ok: true;
      updatedFields: Record<string, unknown>;
      breakdown: ReturnType<typeof calculateCheckoutBreakdown>;
    }
  | {
      ok: false;
      status: 400 | 403 | 409;
      code: string;
      error: string;
    }
> {
  const existing = params.existingOrder;
  const ownerUid = String(existing.userId || '');
  if (!ownerUid || ownerUid !== params.callerUid) {
    return {
      ok: false,
      status: 403,
      code: 'ORDER_FORBIDDEN',
      error: 'You are not authorized to modify this order.',
    };
  }

  if (!isOrderEditableByCustomerStatus(existing.orderStatus)) {
    return {
      ok: false,
      status: 409,
      code: 'ORDER_ALREADY_PROCESSING',
      error: `Order cannot be modified because status is already "${String(existing.orderStatus || 'Unknown')}". Edits are only permitted before Processing starts.`,
    };
  }

  for (const forbiddenField of FORBIDDEN_CUSTOMER_ORDER_FIELDS) {
    if (params.patch[forbiddenField] !== undefined) {
      return {
        ok: false,
        status: 403,
        code: 'ORDER_TAMPERING_REJECTED',
        error: `Field "${forbiddenField}" cannot be modified by customer requests.`,
      };
    }
  }

  const nextName =
    params.patch.customerName !== undefined
      ? String(params.patch.customerName).trim().slice(0, 120)
      : String(existing.customerName || '').trim();
  const nextPhone =
    params.patch.phone !== undefined
      ? String(params.patch.phone).trim().slice(0, 32)
      : String(existing.phone || '').trim();
  const nextCity =
    params.patch.city !== undefined
      ? String(params.patch.city).trim().slice(0, 80)
      : String(existing.city || '').trim();
  const nextAddress =
    params.patch.address !== undefined
      ? String(params.patch.address).trim().slice(0, 400)
      : String(existing.address || '').trim();
  const nextEmail =
    params.patch.email !== undefined
      ? String(params.patch.email).trim().slice(0, 200)
      : String(existing.email || '').trim();
  const nextPostalCode =
    params.patch.postalCode !== undefined
      ? String(params.patch.postalCode).trim().slice(0, 20)
      : String(existing.postalCode || '').trim();
  const nextInstructions =
    params.patch.deliveryInstructions !== undefined
      ? String(params.patch.deliveryInstructions).trim().slice(0, 400)
      : String(existing.deliveryInstructions || '').trim();

  if (nextName.length < 2 || nextPhone.length < 7 || nextCity.length < 2 || nextAddress.length < 5) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_DELIVERY_DETAILS',
      error: 'Valid recipient name, phone number, city, and delivery address are required.',
    };
  }

  const existingItems = Array.isArray(existing.items)
    ? (existing.items as Array<Record<string, unknown>>)
    : [];
  const requestedItems = Array.isArray(params.patch.items) ? params.patch.items : null;

  if (requestedItems && (requestedItems.length === 0 || requestedItems.length > 50)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_ORDER_ITEMS',
      error: 'Order must contain between 1 and 50 line items.',
    };
  }

  const checkoutInputs: CheckoutItemInput[] = requestedItems
    ? requestedItems.map((it) => ({
        productId: String(it.productId || '').trim(),
        quantity: Number(it.quantity),
        unitPrice: it.unitPrice,
      }))
    : existingItems.map((it) => ({
        productId: String(it.productId || '').trim(),
        quantity: Number(it.quantity || 0),
        unitPrice: undefined,
      }));

  for (const item of checkoutInputs) {
    if (
      !item.productId ||
      !Number.isInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > 500
    ) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_ITEM_QUANTITY',
        error: 'Item quantities must be positive whole numbers between 1 and 500.',
      };
    }
  }

  const existingCouponCode =
    typeof existing.couponCode === 'string' ? existing.couponCode.trim() : '';
  const authoritative = await validateAuthoritativeCheckout({
    items: checkoutInputs,
    couponCode: existingCouponCode,
    clientDiscountAmount: 0,
    clientLoyaltyRedeemed: 0,
    idToken: params.idToken,
    productLookup: params.productLookup,
    couponLookup: params.couponLookup,
  });

  if (authoritative.ok === false) {
    return {
      ok: false,
      status: authoritative.status,
      code: authoritative.code,
      error: authoritative.error,
    };
  }

  const existingByPid = new Map<string, Record<string, unknown>>();
  for (const item of existingItems) {
    const pid = String(item.productId || '');
    if (pid && !existingByPid.has(pid)) existingByPid.set(pid, item);
  }

  const mergedItems = authoritative.authoritativeItems.map((authItem, idx) => {
    const prev = existingByPid.get(authItem.productId) || {};
    const reqMeta = requestedItems?.[idx];
    const lineTotal = authItem.unitPrice * authItem.quantity;
    return {
      productId: authItem.productId,
      code: String(prev.code || authItem.productId).slice(0, 40),
      nameEn: String(prev.nameEn || 'NikZorah Product').slice(0, 160),
      nameUr: String(prev.nameUr || '').slice(0, 160),
      image: String(prev.image || '').slice(0, 512),
      selectedVariant:
        typeof reqMeta?.selectedVariant === 'string'
          ? reqMeta.selectedVariant.slice(0, 60)
          : String(prev.selectedVariant || '').slice(0, 60),
      unitPrice: authItem.unitPrice,
      quantity: authItem.quantity,
      lineTotal,
    };
  });

  const breakdown = authoritative.breakdown;
  const prevHistory = Array.isArray(existing.trackingHistory)
    ? (existing.trackingHistory as Array<Record<string, unknown>>).slice(-28)
    : [];
  const nextHistory = [
    ...prevHistory,
    {
      status: String(existing.orderStatus || 'Pending'),
      note: 'Order items/delivery details updated by verified customer before Processing started.',
      updatedAt: new Date().toISOString(),
    },
  ];

  const updatedFields: Record<string, unknown> = {
    customerName: nextName,
    phone: nextPhone,
    email: nextEmail,
    city: nextCity,
    address: nextAddress,
    postalCode: nextPostalCode,
    deliveryInstructions: nextInstructions,
    items: mergedItems,
    totalUnits: breakdown.totalUnits,
    subtotal: breakdown.productTotal,
    discount: breakdown.discountAmount,
    loyaltyRedeemed: 0,
    deliveryCharges: breakdown.deliveryCharges,
    advanceDeliveryPayment: breakdown.advanceDeliveryPayment,
    remainingCodAmount: breakdown.remainingCodAmount,
    total: breakdown.grandTotal,
    trackingHistory: nextHistory,
  };

  return { ok: true, updatedFields, breakdown };
}

export function validateCustomerOrderCancellation(params: {
  existingOrder: Record<string, unknown>;
  callerUid: string;
  reason?: string;
}):
  | { ok: true; updatedFields: Record<string, unknown> }
  | { ok: false; status: 400 | 403 | 409; code: string; error: string } {
  const existing = params.existingOrder;
  const ownerUid = String(existing.userId || '');
  if (!ownerUid || ownerUid !== params.callerUid) {
    return {
      ok: false,
      status: 403,
      code: 'ORDER_FORBIDDEN',
      error: 'You are not authorized to cancel this order.',
    };
  }

  if (!isOrderEditableByCustomerStatus(existing.orderStatus)) {
    return {
      ok: false,
      status: 409,
      code: 'ORDER_ALREADY_PROCESSING',
      error: `Cancellation is only permitted before Processing starts (current status: "${String(existing.orderStatus || 'Unknown')}").`,
    };
  }

  const cleanReason = String(params.reason || 'Customer requested cancellation before processing')
    .trim()
    .slice(0, 400);
  if (cleanReason.length < 3) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_REASON',
      error: 'Please provide a brief cancellation reason.',
    };
  }

  return {
    ok: true,
    updatedFields: {
      cancellationRequested: true,
      cancellationReason: cleanReason,
    },
  };
}

async function fetchOrderDoc(
  orderId: string,
  idToken: string
): Promise<{ ok: boolean; status: number; doc: Record<string, unknown> | null }> {
  if (!firebaseConfig.projectId) {
    return { ok: false, status: 500, doc: null };
  }
  const url = `${getFirestoreBaseUrl()}/documents/orders/${encodeURIComponent(orderId)}`;
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!resp.ok) {
    return { ok: false, status: resp.status, doc: null };
  }
  const raw = (await resp.json()) as { name?: string; fields?: Record<string, unknown> };
  return { ok: true, status: 200, doc: parseFirestoreDoc(raw) };
}

export async function handleCustomerOrderUpdate(req: Request, res: Response): Promise<void> {
  const auth = await authenticateVerifiedCustomerSession(req);
  if ('status' in auth) {
    res.status(auth.status).json({ ok: false, code: auth.code, error: auth.details });
    return;
  }

  const orderId = String(req.params.orderId || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(orderId)) {
    res.status(400).json({ ok: false, code: 'INVALID_ORDER_ID', error: 'Invalid order ID.' });
    return;
  }

  const fetched = await fetchOrderDoc(orderId, auth.caller.idToken);
  if (!fetched.ok || !fetched.doc) {
    res.status(fetched.status === 404 ? 404 : 403).json({
      ok: false,
      code: fetched.status === 404 ? 'ORDER_NOT_FOUND' : 'ORDER_FORBIDDEN',
      error: fetched.status === 404 ? 'Order not found.' : 'Unable to access this order.',
    });
    return;
  }

  const body = (req.body || {}) as CustomerOrderPatchInput;
  const validation = await validateCustomerOrderModification({
    existingOrder: fetched.doc,
    callerUid: auth.caller.uid,
    patch: body,
    idToken: auth.caller.idToken,
  });

  if (validation.ok === false) {
    if (validation.code === 'ORDER_FORBIDDEN' || validation.code === 'ORDER_TAMPERING_REJECTED') {
      void defaultSecurityMonitoring.raiseAlert({
        triggerType: validation.code === 'ORDER_FORBIDDEN' ? 'unauthorized_customer_access' : 'security_rule_violation',
        severity: 'high',
        actorUid: auth.caller.uid,
        actorEmail: auth.caller.email,
        targetPath: `orders/${orderId}`,
        clientIp: extractClientIp(req),
        summary: `Blocked unauthorized order update attempt (${validation.code}) on orders/${orderId} by UID ${auth.caller.uid}.`,
      });
    }
    res.status(validation.status).json({
      ok: false,
      code: validation.code,
      error: validation.error,
    });
    return;
  }

  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(validation.updatedFields)) {
    fields[k] = toFirestoreValue(v);
  }
  const updateMaskPaths = Object.keys(fields);

  const commitResp = await fetch(`${getFirestoreBaseUrl()}/documents:commit`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${auth.caller.idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      writes: [
        {
          update: {
            name: getDocName('orders', orderId),
            fields,
          },
          currentDocument: { exists: true },
          updateMask: { fieldPaths: updateMaskPaths },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        },
      ],
    }),
  });

  if (!commitResp.ok) {
    res.status(commitResp.status >= 400 ? commitResp.status : 500).json({
      ok: false,
      code: commitResp.status === 403 ? 'ORDER_EDIT_LOCKED' : 'ORDER_UPDATE_FAILED',
      error: 'Unable to update order right now. Only orders prior to Processing can be updated.',
    });
    return;
  }

  await recordCustomerActivity({
    uid: auth.caller.uid,
    email: auth.caller.email || undefined,
    eventType: 'order_updated',
    method: 'session',
    orderNumber: String(fetched.doc.orderNumber || orderId),
    summary: `Customer updated order ${String(fetched.doc.orderNumber || orderId)} before processing.`,
    req,
  });

  res.json({
    ok: true,
    orderId,
    breakdown: validation.breakdown,
    updated: validation.updatedFields,
  });
}

export async function handleCustomerOrderCancel(req: Request, res: Response): Promise<void> {
  const auth = await authenticateVerifiedCustomerSession(req);
  if ('status' in auth) {
    res.status(auth.status).json({ ok: false, code: auth.code, error: auth.details });
    return;
  }

  const orderId = String(req.params.orderId || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(orderId)) {
    res.status(400).json({ ok: false, code: 'INVALID_ORDER_ID', error: 'Invalid order ID.' });
    return;
  }

  const fetched = await fetchOrderDoc(orderId, auth.caller.idToken);
  if (!fetched.ok || !fetched.doc) {
    res.status(fetched.status === 404 ? 404 : 403).json({
      ok: false,
      code: fetched.status === 404 ? 'ORDER_NOT_FOUND' : 'ORDER_FORBIDDEN',
      error: fetched.status === 404 ? 'Order not found.' : 'Unable to access this order.',
    });
    return;
  }

  const body = (req.body || {}) as { reason?: string };
  const validation = validateCustomerOrderCancellation({
    existingOrder: fetched.doc,
    callerUid: auth.caller.uid,
    reason: body.reason,
  });

  if (validation.ok === false) {
    if (validation.code === 'ORDER_FORBIDDEN') {
      void defaultSecurityMonitoring.raiseAlert({
        triggerType: 'unauthorized_customer_access',
        severity: 'high',
        actorUid: auth.caller.uid,
        actorEmail: auth.caller.email,
        targetPath: `orders/${orderId}`,
        clientIp: extractClientIp(req),
        summary: `Blocked unauthorized order cancellation attempt on orders/${orderId} by UID ${auth.caller.uid}.`,
      });
    }
    res.status(validation.status).json({
      ok: false,
      code: validation.code,
      error: validation.error,
    });
    return;
  }

  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(validation.updatedFields)) {
    fields[k] = toFirestoreValue(v);
  }

  const commitResp = await fetch(`${getFirestoreBaseUrl()}/documents:commit`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${auth.caller.idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      writes: [
        {
          update: {
            name: getDocName('orders', orderId),
            fields,
          },
          currentDocument: { exists: true },
          updateMask: { fieldPaths: Object.keys(fields) },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        },
      ],
    }),
  });

  if (!commitResp.ok) {
    res.status(commitResp.status >= 400 ? commitResp.status : 500).json({
      ok: false,
      code: commitResp.status === 403 ? 'ORDER_CANCEL_LOCKED' : 'ORDER_CANCEL_FAILED',
      error: 'Unable to submit cancellation request right now.',
    });
    return;
  }

  await recordCustomerActivity({
    uid: auth.caller.uid,
    email: auth.caller.email || undefined,
    eventType: 'order_cancelled',
    method: 'session',
    orderNumber: String(fetched.doc.orderNumber || orderId),
    summary: `Customer requested cancellation for order ${String(fetched.doc.orderNumber || orderId)}.`,
    req,
  });

  res.json({
    ok: true,
    orderId,
    cancellationRequested: true,
    cancellationReason: validation.updatedFields.cancellationReason,
  });
}

export interface CreateCustomerOrderInput {
  idempotencyKey?: string;
  orderType?: string;
  customerName?: string;
  phone?: string;
  email?: string;
  city?: string;
  address?: string;
  postalCode?: string;
  deliveryInstructions?: string;
  courier?: string;
  paymentMethod?: string;
  paymentReference?: string;
  couponCode?: string;
  loyaltyRedeemed?: number;
  items?: Array<{
    productId: string;
    quantity: number;
    selectedVariant?: string;
    unitPrice?: number;
  }>;
}

export interface OrderCreateTxContext {
  getIdempotency(keyDocId: string): Promise<{
    orderId?: string;
    orderNumber?: string;
    total?: number;
    subtotal?: number;
    discount?: number;
    deliveryCharges?: number;
    uid?: string;
    status?: string;
  } | null>;
  getUser(uid: string): Promise<Record<string, unknown> | null>;
  getProduct(productId: string): Promise<Record<string, unknown> | null>;
  findCouponByCode(code: string): Promise<Record<string, unknown> | null>;
  decrementProductStock(productId: string, newStock: number, quantityPurchased: number): void;
  createOrder(orderId: string, orderData: Record<string, unknown>): void;
  setIdempotency(keyDocId: string, payload: Record<string, unknown>): void;
}

export type OrderCreateResult =
  | {
      ok: true;
      replayed: boolean;
      orderId: string;
      orderNumber: string;
      total: number;
      subtotal: number;
      discount: number;
      deliveryCharges: number;
      paymentMethod: string;
      paymentStatus: string;
      orderStatus: 'Pending';
    }
  | {
      ok: false;
      status: 400 | 403 | 409 | 500 | 503;
      code: string;
      error: string;
    };

export async function executeCreateCustomerOrder(params: {
  callerUid: string;
  callerEmail?: string | null;
  input: CreateCustomerOrderInput;
  runTransaction: <T>(fn: (tx: OrderCreateTxContext) => Promise<T>) => Promise<T>;
}): Promise<OrderCreateResult> {
  const body = params.input || {};
  const customerName = String(body.customerName || '').trim().slice(0, 120);
  const phone = String(body.phone || '').trim().slice(0, 32);
  const email = String(body.email || params.callerEmail || '').trim().slice(0, 200);
  const city = String(body.city || '').trim().slice(0, 80);
  const address = String(body.address || '').trim().slice(0, 400);
  const postalCode = String(body.postalCode || '').trim().slice(0, 20);
  const deliveryInstructions = String(body.deliveryInstructions || '').trim().slice(0, 400);
  const courier = String(body.courier || 'TCS Courier').trim().slice(0, 60) || 'TCS Courier';
  const paymentReference = String(body.paymentReference || '').trim().slice(0, 120);
  const couponCode = typeof body.couponCode === 'string' ? body.couponCode.trim().toUpperCase().slice(0, 64) : '';
  const loyaltyRequested = Number(body.loyaltyRedeemed || 0);

  if (customerName.length < 2 || phone.length < 7 || city.length < 2 || address.length < 5) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_DELIVERY_DETAILS',
      error: 'Valid recipient name, phone number, city, and delivery address are required.',
    };
  }

  if (Number.isFinite(loyaltyRequested) && loyaltyRequested > 0) {
    return {
      ok: false,
      status: 400,
      code: 'LOYALTY_VERIFICATION_REQUIRED',
      error: 'Loyalty credit redemption is currently unavailable via direct API override.',
    };
  }

  const paymentCheck = resolveAllowedOrderPaymentMethod(body.paymentMethod);
  if (paymentCheck.ok === false) {
    return {
      ok: false,
      status: 400,
      code: paymentCheck.code,
      error: paymentCheck.error,
    };
  }

  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (rawItems.length === 0 || rawItems.length > 50) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_ORDER_ITEMS',
      error: 'Order must contain between 1 and 50 items.',
    };
  }

  const normalizedItems: Array<{
    productId: string;
    quantity: number;
    selectedVariant: string;
    clientUnitPrice?: number;
  }> = [];
  const totalQtyByProduct = new Map<string, number>();

  for (const item of rawItems) {
    const productId = String(item?.productId || '').trim();
    const qty = Math.floor(Number(item?.quantity));
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(productId) || !Number.isInteger(qty) || qty < 1 || qty > 500) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_CHECKOUT_ITEM',
        error: 'Invalid product ID or item quantity.',
      };
    }
    normalizedItems.push({
      productId,
      quantity: qty,
      selectedVariant: String(item?.selectedVariant || '').trim().slice(0, 60),
      clientUnitPrice: item?.unitPrice !== undefined ? Number(item.unitPrice) : undefined,
    });
    totalQtyByProduct.set(productId, (totalQtyByProduct.get(productId) || 0) + qty);
  }

  const rawIdemp =
    typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
      ? body.idempotencyKey.trim().slice(0, 128)
      : '';
  const idempDocId = rawIdemp
    ? `idem_${crypto.createHash('sha256').update(`${params.callerUid}:${rawIdemp}`).digest('hex').slice(0, 40)}`
    : '';

  const requestedOrderType =
    body.orderType === 'wholesale' || body.orderType === 'reseller' ? body.orderType : 'retail';

  return params.runTransaction<OrderCreateResult>(async (tx) => {
    // 1. Check persistent idempotency BEFORE stock mutation
    if (idempDocId) {
      const existingIdemp = await tx.getIdempotency(idempDocId);
      if (existingIdemp && existingIdemp.orderId) {
        return {
          ok: true,
          replayed: true,
          orderId: String(existingIdemp.orderId),
          orderNumber: String(existingIdemp.orderNumber || ''),
          total: Number(existingIdemp.total || 0),
          subtotal: Number(existingIdemp.subtotal || 0),
          discount: Number(existingIdemp.discount || 0),
          deliveryCharges: Number(existingIdemp.deliveryCharges || 0),
          paymentMethod: paymentCheck.paymentMethod,
          paymentStatus: paymentCheck.paymentStatus,
          orderStatus: 'Pending',
        };
      }
    }

    // 2. Verify account not deleted + role for non-retail orderType
    const userDoc = await tx.getUser(params.callerUid);
    if (userDoc && userDoc.accountStatus === 'deleted') {
      return {
        ok: false,
        status: 403,
        code: 'ACCOUNT_DELETED',
        error: 'This account has been permanently deactivated.',
      };
    }

    let finalOrderType: 'retail' | 'wholesale' | 'reseller' = 'retail';
    if (requestedOrderType === 'wholesale') {
      if (userDoc?.accountType === 'wholesale' && userDoc?.approvalStatus === 'approved') {
        finalOrderType = 'wholesale';
      } else {
        return {
          ok: false,
          status: 403,
          code: 'WHOLESALE_NOT_APPROVED',
          error: 'Wholesale orders require an approved wholesale account.',
        };
      }
    } else if (requestedOrderType === 'reseller') {
      if (userDoc?.accountType === 'reseller' && userDoc?.approvalStatus === 'approved') {
        finalOrderType = 'reseller';
      } else {
        return {
          ok: false,
          status: 403,
          code: 'RESELLER_NOT_APPROVED',
          error: 'Reseller orders require an approved reseller account.',
        };
      }
    }

    // 3. Read all referenced products (all tx reads BEFORE writes)
    const productDocs = new Map<string, Record<string, unknown>>();
    for (const productId of totalQtyByProduct.keys()) {
      const prod = await tx.getProduct(productId);
      if (!prod) {
        return {
          ok: false,
          status: 400,
          code: 'PRODUCT_UNAVAILABLE',
          error: 'One or more items in your cart are no longer available.',
        };
      }
      productDocs.set(productId, prod);
    }

    const couponDoc = couponCode ? await tx.findCouponByCode(couponCode) : null;
    if (couponCode) {
      if (!couponDoc || couponDoc.active !== true) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_COUPON',
          error: 'Coupon code is invalid or inactive.',
        };
      }
    }

    // 4. Verify availability, prices, and aggregate stock per product
    const authoritativePriceByPid = new Map<string, number>();
    const stockUpdates = new Map<string, { newStock: number; qtyPurchased: number }>();

    for (const [productId, totalQty] of totalQtyByProduct.entries()) {
      const prod = productDocs.get(productId)!;
      if (prod.published !== true) {
        return {
          ok: false,
          status: 400,
          code: 'PRODUCT_UNAVAILABLE',
          error: `Product "${String(prod.nameEn || productId)}" is not published for sale.`,
        };
      }
      const retailPrice = Number(prod.retailPrice ?? 0);
      const salePrice = typeof prod.salePrice === 'number' ? prod.salePrice : undefined;
      const effectiveUnitPrice =
        salePrice && Number.isFinite(salePrice) && salePrice > 0 && salePrice < retailPrice
          ? Math.max(0, Math.round(salePrice))
          : Math.max(0, Math.round(retailPrice));

      if (!Number.isFinite(effectiveUnitPrice) || effectiveUnitPrice <= 0) {
        return {
          ok: false,
          status: 400,
          code: 'PRODUCT_UNAVAILABLE',
          error: 'Product pricing unavailable.',
        };
      }

      authoritativePriceByPid.set(productId, effectiveUnitPrice);

      const isPreOrder = prod.isPreOrder === true;
      if (!isPreOrder && typeof prod.stockQuantity === 'number') {
        if (prod.stockQuantity < totalQty) {
          return {
            ok: false,
            status: 409,
            code: 'INSUFFICIENT_STOCK',
            error: `Insufficient stock for "${String(prod.nameEn || productId)}".`,
          };
        }
        stockUpdates.set(productId, {
          newStock: prod.stockQuantity - totalQty,
          qtyPurchased: totalQty,
        });
      }
    }

    const authoritativeItems: Array<{
      productId: string;
      code: string;
      nameEn: string;
      nameUr: string;
      image: string;
      selectedVariant: string;
      unitPrice: number;
      quantity: number;
      lineTotal: number;
    }> = [];

    for (const reqItem of normalizedItems) {
      const prod = productDocs.get(reqItem.productId)!;
      const unitPrice = authoritativePriceByPid.get(reqItem.productId)!;
      if (
        reqItem.clientUnitPrice !== undefined &&
        Number.isFinite(reqItem.clientUnitPrice) &&
        Math.round(reqItem.clientUnitPrice) !== unitPrice
      ) {
        return {
          ok: false,
          status: 400,
          code: 'PRICE_TAMPERING_DETECTED',
          error: 'Product pricing changed or did not match live catalog prices. Please refresh your cart.',
        };
      }

      const firstImg = Array.isArray(prod.images) && typeof prod.images[0] === 'string'
        ? String(prod.images[0])
        : typeof prod.image === 'string'
        ? prod.image
        : '';

      authoritativeItems.push({
        productId: reqItem.productId,
        code: String(prod.code || reqItem.productId).slice(0, 40),
        nameEn: String(prod.nameEn || 'NikZorah Product').slice(0, 160),
        nameUr: String(prod.nameUr || '').slice(0, 160),
        image: firstImg.slice(0, 512),
        selectedVariant: reqItem.selectedVariant,
        unitPrice,
        quantity: reqItem.quantity,
        lineTotal: unitPrice * reqItem.quantity,
      });
    }

    // 5. Server-side coupon discount & breakdown
    const prelim = calculateCheckoutBreakdown(authoritativeItems, 0, 0);
    let authoritativeDiscount = 0;
    if (couponDoc) {
      const minOrder = Number(couponDoc.minOrderAmount || 0);
      if (Number.isFinite(minOrder) && minOrder > 0 && prelim.productTotal < minOrder) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_COUPON',
          error: 'Order does not meet coupon minimum.',
        };
      }
      const discountType = couponDoc.discountType === 'percentage' ? 'percentage' : 'fixed';
      const val = Number(couponDoc.value || 0);
      if (!Number.isFinite(val) || val <= 0) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_COUPON',
          error: 'Invalid coupon configuration.',
        };
      }
      const rawDiscount =
        discountType === 'percentage'
          ? Math.round((prelim.productTotal * Math.min(90, val)) / 100)
          : Math.round(val);
      authoritativeDiscount = Math.max(0, Math.min(prelim.productTotal, rawDiscount));
    }

    const breakdown = calculateCheckoutBreakdown(authoritativeItems, authoritativeDiscount, 0);

    // 6. Execute writes: decrement stock, create order, store idempotency record
    for (const [productId, upd] of stockUpdates.entries()) {
      tx.decrementProductStock(productId, upd.newStock, upd.qtyPurchased);
    }

    const orderId = `ord_${Date.now()}_${crypto.randomBytes(5).toString('hex')}`;
    const orderNumber = `NZ-${new Date().getFullYear()}-${crypto.randomInt(100000, 999999)}`;
    const nowIso = new Date().toISOString();

    const orderPayload: Record<string, unknown> = {
      orderNumber,
      userId: params.callerUid,
      orderType: finalOrderType,
      customerName,
      phone,
      email,
      city,
      address,
      postalCode,
      deliveryInstructions,
      courier,
      items: authoritativeItems,
      totalUnits: breakdown.totalUnits,
      subtotal: breakdown.productTotal,
      discount: breakdown.discountAmount,
      couponCode,
      loyaltyRedeemed: 0,
      deliveryCharges: breakdown.deliveryCharges,
      advanceDeliveryPayment: breakdown.advanceDeliveryPayment,
      remainingCodAmount: breakdown.remainingCodAmount,
      total: breakdown.grandTotal,
      paymentMethod: paymentCheck.paymentMethod,
      paymentStatus: paymentCheck.paymentStatus,
      paymentReference,
      bankProofUrl: '',
      orderStatus: 'Pending',
      trackingHistory: [
        {
          status: 'Pending',
          location: 'NikZorah Order Desk',
          note: 'Order received and awaiting confirmation.',
          timestamp: nowIso,
        },
      ],
    };

    tx.createOrder(orderId, orderPayload);

    if (idempDocId) {
      tx.setIdempotency(idempDocId, {
        uid: params.callerUid,
        orderId,
        orderNumber,
        subtotal: breakdown.productTotal,
        discount: breakdown.discountAmount,
        deliveryCharges: breakdown.deliveryCharges,
        total: breakdown.grandTotal,
        createdAtIso: nowIso,
      });
    }

    return {
      ok: true,
      replayed: false,
      orderId,
      orderNumber,
      total: breakdown.grandTotal,
      subtotal: breakdown.productTotal,
      discount: breakdown.discountAmount,
      deliveryCharges: breakdown.deliveryCharges,
      paymentMethod: paymentCheck.paymentMethod,
      paymentStatus: paymentCheck.paymentStatus,
      orderStatus: 'Pending',
    };
  });
}

let createOrderTxRunnerOverride:
  | (<T>(fn: (tx: OrderCreateTxContext) => Promise<T>) => Promise<T>)
  | null = null;

export function setCreateOrderTxRunnerForTests(
  runner: (<T>(fn: (tx: OrderCreateTxContext) => Promise<T>) => Promise<T>) | null
): void {
  createOrderTxRunnerOverride = runner;
}

export async function handleCreateCustomerOrder(req: Request, res: Response): Promise<void> {
  const auth = await authenticateVerifiedCustomerSession(req);
  if ('status' in auth) {
    res.status(auth.status).json({ ok: false, code: auth.code, error: auth.details });
    return;
  }

  let runTransaction: <T>(fn: (tx: OrderCreateTxContext) => Promise<T>) => Promise<T>;
  if (createOrderTxRunnerOverride) {
    runTransaction = createOrderTxRunnerOverride;
  } else {
    const services = getAdminFirebaseServices();
    if (!services.ok) {
      res.status(503).json({
        ok: false,
        code: 'ORDER_SERVICE_UNAVAILABLE',
        error: 'Order processing service is temporarily unavailable.',
      });
      return;
    }

    runTransaction = async <T>(fn: (tx: OrderCreateTxContext) => Promise<T>): Promise<T> => {
      return services.firestore.runTransaction(async (fsTx) => {
        const ctx: OrderCreateTxContext = {
          async getIdempotency(keyDocId) {
            const snap = await fsTx.get(services.firestore.collection('orderIdempotencyKeys').doc(keyDocId));
            return snap.exists ? ((snap.data() || null) as Record<string, unknown> | null) : null;
          },
          async getUser(uid) {
            const snap = await fsTx.get(services.firestore.collection('users').doc(uid));
            return snap.exists ? ((snap.data() || null) as Record<string, unknown> | null) : null;
          },
          async getProduct(productId) {
            const snap = await fsTx.get(services.firestore.collection('products').doc(productId));
            return snap.exists ? ((snap.data() || null) as Record<string, unknown> | null) : null;
          },
          async findCouponByCode(code) {
            const q = services.firestore.collection('coupons').where('code', '==', code).limit(1);
            const snap = await fsTx.get(q);
            const first = snap.docs[0];
            return first ? ((first.data() || null) as Record<string, unknown> | null) : null;
          },
          decrementProductStock(productId, _newStock, quantityPurchased) {
            fsTx.update(services.firestore.collection('products').doc(productId), {
              stockQuantity: FieldValue.increment(-quantityPurchased),
              updatedAt: FieldValue.serverTimestamp(),
            });
          },
          createOrder(orderId, orderData) {
            fsTx.create(services.firestore.collection('orders').doc(orderId), {
              ...orderData,
              createdAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            });
          },
          setIdempotency(keyDocId, payload) {
            fsTx.create(services.firestore.collection('orderIdempotencyKeys').doc(keyDocId), {
              ...payload,
              expiresAt: Timestamp.fromDate(new Date(Date.now() + 24 * 60 * 60 * 1000)),
              createdAt: FieldValue.serverTimestamp(),
            });
          },
        };
        return fn(ctx);
      });
    };
  }

  try {
    const result = await executeCreateCustomerOrder({
      callerUid: auth.caller.uid,
      callerEmail: auth.caller.email,
      input: (req.body || {}) as CreateCustomerOrderInput,
      runTransaction,
    });

    if (result.ok === false) {
      if (result.code === 'PRICE_TAMPERING_DETECTED') {
        await defaultSecurityMonitoring.raiseAlert({
          triggerType: 'security_rule_violation',
          severity: 'high',
          actorUid: auth.caller.uid,
          actorEmail: auth.caller.email || '',
          targetPath: 'orders/create',
          clientIp: extractClientIp(req),
          summary: `Blocked price-tampered checkout attempt by UID ${auth.caller.uid}.`,
        });
      }
      res.status(result.status).json({
        ok: false,
        code: result.code,
        error: result.error,
      });
      return;
    }

    if (!result.replayed) {
      await recordCustomerActivity({
        uid: auth.caller.uid,
        email: auth.caller.email || undefined,
        eventType: 'order_created',
        method: 'session',
        orderNumber: result.orderNumber,
        summary: `Customer placed order ${result.orderNumber} (PKR ${result.total}).`,
        req,
      });
    }

    res.status(result.replayed ? 200 : 201).json(result);
  } catch (err) {
    if (!isTestRuntime()) {
      console.error('[Orders] Transactional create failed:', err instanceof Error ? err.message : err);
    }
    res.status(500).json({
      ok: false,
      code: 'ORDER_CREATE_FAILED',
      error: 'Unable to create order right now. Please try again.',
    });
  }
}
