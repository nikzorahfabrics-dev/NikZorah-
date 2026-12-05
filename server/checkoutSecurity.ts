import { calculateCheckoutBreakdown } from '../shared/businessPolicy.js';
import { firebaseConfig, fromFirestoreValue } from './aiProductAssistant.js';

export interface CheckoutItemInput {
  productId: string;
  unitPrice?: number;
  quantity: number;
}

export interface AuthoritativeProductPriceRecord {
  id: string;
  published: boolean;
  retailPrice: number;
  salePrice?: number;
  stockQuantity?: number;
  isPreOrder?: boolean;
  effectiveUnitPrice: number;
}

function getFirestoreBaseUrl(): string {
  const projectId = firebaseConfig.projectId;
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(dbId)}`;
}

function parseFirestoreDoc(docJson: { name?: string; fields?: Record<string, unknown> }): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (docJson.name) {
    out.id = docJson.name.split('/').pop() || '';
  }
  for (const [k, v] of Object.entries(docJson.fields || {})) {
    out[k] = fromFirestoreValue(v);
  }
  return out;
}

export async function fetchAuthoritativeProductPrice(
  productId: string,
  idToken: string
): Promise<AuthoritativeProductPriceRecord | null> {
  if (!firebaseConfig.projectId || !/^[a-zA-Z0-9_-]{1,128}$/.test(productId)) {
    return null;
  }
  const url = `${getFirestoreBaseUrl()}/documents/products/${encodeURIComponent(productId)}`;
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!resp.ok) {
    return null;
  }
  const raw = (await resp.json()) as { name?: string; fields?: Record<string, unknown> };
  const doc = parseFirestoreDoc(raw);
  const published = doc.published === true;
  const retailPrice = Number(doc.retailPrice ?? 0);
  const salePrice = typeof doc.salePrice === 'number' ? doc.salePrice : undefined;
  const effectiveUnitPrice =
    salePrice && Number.isFinite(salePrice) && salePrice > 0 && salePrice < retailPrice
      ? salePrice
      : retailPrice;

  return {
    id: String(doc.id || productId),
    published,
    retailPrice,
    salePrice,
    stockQuantity: typeof doc.stockQuantity === 'number' ? doc.stockQuantity : undefined,
    isPreOrder: doc.isPreOrder === true,
    effectiveUnitPrice: Math.max(0, Math.round(effectiveUnitPrice)),
  };
}

export async function fetchAuthoritativeCouponDiscount(
  couponCode: string,
  subtotalPkr: number,
  idToken: string
): Promise<{ valid: boolean; discountAmount: number; code?: string; error?: string }> {
  const cleanCode = couponCode.trim().toUpperCase().slice(0, 64);
  if (!cleanCode) return { valid: true, discountAmount: 0 };
  if (!firebaseConfig.projectId) {
    return { valid: false, discountAmount: 0, error: 'Coupon verification unavailable.' };
  }

  const queryUrl = `${getFirestoreBaseUrl()}/documents:runQuery`;
  const resp = await fetch(queryUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'coupons' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'code' },
            op: 'EQUAL',
            value: { stringValue: cleanCode },
          },
        },
        limit: 1,
      },
    }),
  });

  if (!resp.ok) {
    return { valid: false, discountAmount: 0, error: 'Unable to validate coupon.' };
  }

  const rows = (await resp.json()) as Array<{ document?: { name?: string; fields?: Record<string, unknown> } }>;
  const foundDoc = rows.find((r) => r.document)?.document;
  if (!foundDoc) {
    return { valid: false, discountAmount: 0, error: 'Invalid or inactive coupon code.' };
  }
  const coupon = parseFirestoreDoc(foundDoc);
  if (coupon.active !== true) {
    return { valid: false, discountAmount: 0, error: 'Coupon is not active.' };
  }
  const minOrder = Number(coupon.minOrderAmount || 0);
  if (Number.isFinite(minOrder) && minOrder > 0 && subtotalPkr < minOrder) {
    return { valid: false, discountAmount: 0, error: 'Order does not meet coupon minimum.' };
  }

  const discountType = coupon.discountType === 'percentage' ? 'percentage' : 'fixed';
  const val = Number(coupon.value || 0);
  if (!Number.isFinite(val) || val <= 0) {
    return { valid: false, discountAmount: 0, error: 'Invalid coupon configuration.' };
  }

  const rawDiscount =
    discountType === 'percentage' ? Math.round((subtotalPkr * Math.min(90, val)) / 100) : Math.round(val);
  const clamped = Math.max(0, Math.min(subtotalPkr, rawDiscount));
  return { valid: true, discountAmount: clamped, code: cleanCode };
}

export async function validateAuthoritativeCheckout(params: {
  items: CheckoutItemInput[];
  couponCode?: string;
  clientDiscountAmount?: number;
  clientLoyaltyRedeemed?: number;
  idToken: string;
  productLookup?: (productId: string, idToken: string) => Promise<AuthoritativeProductPriceRecord | null>;
  couponLookup?: (
    couponCode: string,
    subtotalPkr: number,
    idToken: string
  ) => Promise<{ valid: boolean; discountAmount: number; code?: string; error?: string }>;
}) {
  const lookupProduct = params.productLookup || fetchAuthoritativeProductPrice;
  const lookupCoupon = params.couponLookup || fetchAuthoritativeCouponDiscount;

  const authoritativeItems: Array<{ productId: string; unitPrice: number; quantity: number }> = [];

  for (const rawItem of params.items) {
    const productId = String(rawItem.productId || '').trim();
    const qty = Math.floor(Number(rawItem.quantity));
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(productId) || !Number.isFinite(qty) || qty < 1 || qty > 500) {
      return {
        ok: false as const,
        status: 400 as const,
        code: 'INVALID_CHECKOUT_ITEM',
        error: 'Invalid product ID or item quantity.',
      };
    }

    const dbProduct = await lookupProduct(productId, params.idToken);
    if (!dbProduct || !dbProduct.published || !Number.isFinite(dbProduct.effectiveUnitPrice) || dbProduct.effectiveUnitPrice <= 0) {
      return {
        ok: false as const,
        status: 400 as const,
        code: 'PRODUCT_UNAVAILABLE',
        error: 'One or more items in your cart are no longer available.',
      };
    }
    if (!dbProduct.isPreOrder && typeof dbProduct.stockQuantity === 'number' && dbProduct.stockQuantity < qty) {
      return {
        ok: false as const,
        status: 409 as const,
        code: 'INSUFFICIENT_STOCK',
        error: 'Insufficient stock available for one or more items.',
      };
    }

    // Reject explicit price tampering (e.g. forged client unitPrice significantly below authoritative price)
    if (
      rawItem.unitPrice !== undefined &&
      Number.isFinite(Number(rawItem.unitPrice)) &&
      Math.round(Number(rawItem.unitPrice)) !== dbProduct.effectiveUnitPrice
    ) {
      return {
        ok: false as const,
        status: 400 as const,
        code: 'PRICE_TAMPERING_DETECTED',
        error: 'Product pricing changed or did not match live catalog prices. Please refresh your cart.',
      };
    }

    authoritativeItems.push({
      productId,
      unitPrice: dbProduct.effectiveUnitPrice,
      quantity: qty,
    });
  }

  const prelim = calculateCheckoutBreakdown(authoritativeItems, 0, 0);
  let authoritativeDiscount = 0;

  if (typeof params.couponCode === 'string' && params.couponCode.trim()) {
    const couponRes = await lookupCoupon(params.couponCode, prelim.productTotal, params.idToken);
    if (!couponRes.valid) {
      return {
        ok: false as const,
        status: 400 as const,
        code: 'INVALID_COUPON',
        error: couponRes.error || 'Coupon is invalid.',
      };
    }
    authoritativeDiscount = couponRes.discountAmount;
  } else if (Number(params.clientDiscountAmount || 0) > 0) {
    return {
      ok: false as const,
      status: 400 as const,
      code: 'UNVERIFIED_DISCOUNT_REJECTED',
      error: 'Discounts require a verified active coupon code.',
    };
  }

  // Loyalty redemption requires verified user balance check; block arbitrary unverified loyalty discount spoofing
  const loyaltyRequested = Number(params.clientLoyaltyRedeemed || 0);
  if (Number.isFinite(loyaltyRequested) && loyaltyRequested > 0) {
    return {
      ok: false as const,
      status: 400 as const,
      code: 'LOYALTY_VERIFICATION_REQUIRED',
      error: 'Loyalty credit redemption is currently unavailable via direct API override.',
    };
  }

  const breakdown = calculateCheckoutBreakdown(authoritativeItems, authoritativeDiscount, 0);
  return {
    ok: true as const,
    breakdown,
    authoritativeItems,
  };
}
