import crypto from 'crypto';
import type { Request, Response } from 'express';
import {
  authenticateProductAdmin,
  getFirestoreTargetConfig,
  hasConfiguredServerServiceAccount,
  toSafeTokenDiagnostics,
  verifyRecentAdminReauth,
  type FirestoreTargetConfig,
  type VerifiedFirebaseUser,
} from './aiProductAssistant.js';
import {
  FieldValue,
  classifyAdminFirestoreError,
  getAdminFirebaseServices,
  isTimestampLike,
  parseAdminServiceAccountFromEnv,
  serializeFirestoreDocSnapshot,
} from './firebaseAdmin.js';
import { recordServerAdminAudit } from './adminAuditService.js';
import {
  defaultSecurityMonitoring,
  detectUnusualProductMutation,
} from './securityMonitoring.js';
import { ADMIN_REAUTH_MAX_AGE_SEC, isMainAdminEmail } from '../shared/businessPolicy.js';
import {
  PRODUCT_ALLOWED_FIELDS,
  isPlainObject,
  sanitizeProductPayload as sanitizeSharedProductPayload,
  validateProductPayload as validateSharedProductPayload,
  type ProductValidationOutcome,
} from '../shared/productSchema.js';

export type ValidationOutcome = ProductValidationOutcome;

export function sanitizeProductPayload(
  raw: Record<string, unknown>,
  mode: 'create' | 'update' = 'update'
): Record<string, unknown> {
  return sanitizeSharedProductPayload(raw, {
    mode,
    stripTimestamps: true,
    preserveFieldValueSentinels: false,
  });
}

export function validateProductPayload(
  data: Record<string, unknown>,
  requireAllRequiredFields: boolean,
  requireProductCategory: boolean = requireAllRequiredFields
): ValidationOutcome {
  return validateSharedProductPayload(data, {
    requireAllRequiredFields,
    requireProductCategory,
  });
}

interface IdempotencyEntry {
  createdAt: number;
  status: number;
  body: Record<string, unknown>;
}

const idempotencyCache = new Map<string, IdempotencyEntry>();

function pruneIdempotencyCache() {
  const cutoff = Date.now() - 60_000;
  for (const [k, entry] of idempotencyCache.entries()) {
    if (entry.createdAt < cutoff) idempotencyCache.delete(k);
  }
}

function summarizePlainFields(fields: Record<string, unknown>): Record<string, string> {
  const summary: Record<string, string> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === 'string') {
      summary[key] = `string(${value.length})`;
    } else if (typeof value === 'number') {
      summary[key] = Number.isInteger(value) ? 'integer' : 'double';
    } else if (typeof value === 'boolean') {
      summary[key] = `bool(${String(value)})`;
    } else if (Array.isArray(value)) {
      summary[key] = `list(${value.length})`;
    } else if (value === null) {
      summary[key] = 'null';
    } else if (typeof value === 'object') {
      summary[key] = `map(${Object.keys(value as Record<string, unknown>).length})`;
    } else {
      summary[key] = typeof value;
    }
  }
  return summary;
}

export interface SafeWriteDiagnostics {
  timestamp: string;
  action: string;
  productId: string;
  projectId: string;
  databaseId: string;
  docPath: string;
  adminSdkMode: 'firebase-admin-sdk';
  fieldCount: number;
  fieldSummary: Record<string, string>;
  errorCode: string;
  firestoreStatus?: string;
  errorMessage: string;
  tokenClaims: ReturnType<typeof toSafeTokenDiagnostics>;
}

const recentWriteDiagnostics: SafeWriteDiagnostics[] = [];

function recordWriteDiagnostic(entry: SafeWriteDiagnostics): void {
  recentWriteDiagnostics.unshift(entry);
  if (recentWriteDiagnostics.length > 10) {
    recentWriteDiagnostics.length = 10;
  }
}

export interface ProductFirestoreErrorDetails {
  stage: 'config' | 'get' | 'preread' | 'commit' | 'read_back' | 'delete';
  httpStatus: number;
  firestoreStatus?: string;
  firestoreMessage: string;
  projectId: string;
  databaseId: string;
  docPath: string;
  actorEmail: string;
  actorUid: string;
  emailVerified: boolean;
  adminRole: 'main_admin' | 'secondary_admin';
  adminSdkMode: 'firebase-admin-sdk';
  serviceAccountConfigured: boolean;
  serviceAccountSource?: string;
  fallbackEligible: false;
  hint: string;
}

export type AdminStoreGetResult =
  | {
      ok: true;
      product: Record<string, unknown>;
      hasValidCreatedAtTimestamp: boolean;
    }
  | {
      ok: false;
      stage: 'config' | 'get';
      status: number;
      code: string;
      firestoreStatus?: string;
      error: string;
      serviceAccountConfigured: boolean;
      serviceAccountSource?: string;
      serviceAccountEmail?: string;
    };

export type AdminStoreCreateResult =
  | {
      ok: true;
      product: Record<string, unknown>;
    }
  | {
      ok: false;
      stage: 'config' | 'commit' | 'read_back';
      status: number;
      code: string;
      firestoreStatus?: string;
      error: string;
      serviceAccountConfigured: boolean;
      serviceAccountSource?: string;
      serviceAccountEmail?: string;
    };

export type AdminStoreUpdateResult =
  | {
      ok: true;
      previousProduct: Record<string, unknown>;
      product: Record<string, unknown>;
    }
  | {
      ok: false;
      stage: 'config' | 'preread' | 'commit' | 'read_back';
      status: number;
      code: string;
      failedField?: string;
      firestoreStatus?: string;
      error: string;
      serviceAccountConfigured: boolean;
      serviceAccountSource?: string;
      serviceAccountEmail?: string;
    };

export type AdminStoreDeleteResult =
  | { ok: true }
  | {
      ok: false;
      stage: 'config' | 'preread' | 'delete';
      status: number;
      code: string;
      firestoreStatus?: string;
      error: string;
      serviceAccountConfigured: boolean;
      serviceAccountSource?: string;
      serviceAccountEmail?: string;
    };

export interface AdminProductStore {
  getProduct(params: {
    productId: string;
    target: FirestoreTargetConfig;
  }): Promise<AdminStoreGetResult>;
  createProduct(params: {
    productId: string;
    cleanPayload: Record<string, unknown>;
    target: FirestoreTargetConfig;
  }): Promise<AdminStoreCreateResult>;
  updateProduct(params: {
    productId: string;
    callerUid: string;
    patch: Record<string, unknown>;
    target: FirestoreTargetConfig;
  }): Promise<AdminStoreUpdateResult>;
  deleteProduct(params: {
    productId: string;
    target: FirestoreTargetConfig;
  }): Promise<AdminStoreDeleteResult>;
}

const VALIDATE_ERR_PREFIX = '__NZ_VALIDATION__';
const NOT_FOUND_SENTINEL = '__NZ_NOT_FOUND__';

class FirestoreAdminSdkProductStore implements AdminProductStore {
  private initServicesOrFail():
    | { ok: true; services: Extract<ReturnType<typeof getAdminFirebaseServices>, { ok: true }> }
    | {
        ok: false;
        status: number;
        code: string;
        error: string;
        serviceAccountConfigured: boolean;
      } {
    const services = getAdminFirebaseServices();
    if (services.ok === false) {
      return {
        ok: false,
        status: services.status,
        code: services.code,
        error: services.error,
        serviceAccountConfigured: services.serviceAccountConfigured,
      };
    }
    return { ok: true, services };
  }

  public async getProduct(params: {
    productId: string;
    target: FirestoreTargetConfig;
  }): Promise<AdminStoreGetResult> {
    const init = this.initServicesOrFail();
    if (init.ok === false) {
      return {
        ok: false,
        stage: 'config',
        status: init.status,
        code: init.code,
        error: init.error,
        serviceAccountConfigured: init.serviceAccountConfigured,
      };
    }
    const { services } = init;
    try {
      const snap = await services.firestore.collection('products').doc(params.productId).get();
      if (!snap.exists) {
        return {
          ok: false,
          stage: 'get',
          status: 404,
          code: 'PRODUCT_NOT_FOUND',
          firestoreStatus: 'NOT_FOUND',
          error: 'Product not found.',
          serviceAccountConfigured: true,
          serviceAccountSource: services.source,
          serviceAccountEmail: services.clientEmail,
        };
      }
      const rawData = snap.data() || {};
      return {
        ok: true,
        product: serializeFirestoreDocSnapshot(snap.id, rawData),
        hasValidCreatedAtTimestamp: isTimestampLike(rawData.createdAt),
      };
    } catch (err) {
      const classified = classifyAdminFirestoreError(err);
      return {
        ok: false,
        stage: 'get',
        status: classified.httpStatus,
        code: classified.code,
        firestoreStatus: classified.firestoreStatus,
        error: classified.message,
        serviceAccountConfigured: true,
        serviceAccountSource: services.source,
        serviceAccountEmail: services.clientEmail,
      };
    }
  }

  public async createProduct(params: {
    productId: string;
    cleanPayload: Record<string, unknown>;
    target: FirestoreTargetConfig;
  }): Promise<AdminStoreCreateResult> {
    const init = this.initServicesOrFail();
    if (init.ok === false) {
      return {
        ok: false,
        stage: 'config',
        status: init.status,
        code: init.code,
        error: init.error,
        serviceAccountConfigured: init.serviceAccountConfigured,
      };
    }
    const { services } = init;
    const docRef = services.firestore.collection('products').doc(params.productId);

    try {
      const toWrite: Record<string, unknown> = {
        ...params.cleanPayload,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      };
      await docRef.create(toWrite);
    } catch (err) {
      const classified = classifyAdminFirestoreError(err);
      return {
        ok: false,
        stage: 'commit',
        status: classified.httpStatus,
        code: classified.code,
        firestoreStatus: classified.firestoreStatus,
        error: classified.message,
        serviceAccountConfigured: true,
        serviceAccountSource: services.source,
        serviceAccountEmail: services.clientEmail,
      };
    }

    try {
      const verifySnap = await docRef.get();
      if (!verifySnap.exists) {
        return {
          ok: false,
          stage: 'read_back',
          status: 500,
          code: 'READ_AFTER_WRITE_FAILED',
          error: 'Product write succeeded but read-back verification returned empty.',
          serviceAccountConfigured: true,
          serviceAccountSource: services.source,
          serviceAccountEmail: services.clientEmail,
        };
      }
      return {
        ok: true,
        product: serializeFirestoreDocSnapshot(verifySnap.id, verifySnap.data()),
      };
    } catch (err) {
      const classified = classifyAdminFirestoreError(err);
      return {
        ok: false,
        stage: 'read_back',
        status: classified.httpStatus >= 500 ? classified.httpStatus : 500,
        code: 'READ_AFTER_WRITE_FAILED',
        firestoreStatus: classified.firestoreStatus,
        error: `Product write succeeded but read-back verification failed: ${classified.message}`,
        serviceAccountConfigured: true,
        serviceAccountSource: services.source,
        serviceAccountEmail: services.clientEmail,
      };
    }
  }

  public async updateProduct(params: {
    productId: string;
    callerUid: string;
    patch: Record<string, unknown>;
    target: FirestoreTargetConfig;
  }): Promise<AdminStoreUpdateResult> {
    const init = this.initServicesOrFail();
    if (init.ok === false) {
      return {
        ok: false,
        stage: 'config',
        status: init.status,
        code: init.code,
        error: init.error,
        serviceAccountConfigured: init.serviceAccountConfigured,
      };
    }
    const { services } = init;
    const docRef = services.firestore.collection('products').doc(params.productId);
    let previousProduct: Record<string, unknown> = {};

    try {
      await services.firestore.runTransaction(async (tx) => {
        const snap = await tx.get(docRef);
        if (!snap.exists) {
          throw new Error(NOT_FOUND_SENTINEL);
        }
        const rawExisting = snap.data() || {};
        previousProduct = serializeFirestoreDocSnapshot(snap.id, rawExisting);
        const hasValidCreatedAtTimestamp = isTimestampLike(rawExisting.createdAt);

        const patchCopy: Record<string, unknown> = { ...params.patch };
        delete patchCopy.createdBy;
        delete patchCopy.createdAt;
        delete patchCopy.updatedAt;

        const mergedCandidate: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(previousProduct)) {
          if (
            k !== 'id' &&
            k !== 'createdAt' &&
            k !== 'updatedAt' &&
            PRODUCT_ALLOWED_FIELDS.has(k) &&
            v !== null
          ) {
            mergedCandidate[k] = v;
          }
        }
        Object.assign(mergedCandidate, patchCopy);

        if (mergedCandidate.published === undefined) {
          mergedCandidate.published = false;
        }
        if (!mergedCandidate.createdBy) {
          mergedCandidate.createdBy = params.callerUid;
        }

        const existingHasCategory =
          'productCategory' in previousProduct &&
          previousProduct.productCategory !== undefined &&
          previousProduct.productCategory !== null &&
          previousProduct.productCategory !== '';

        const validation = validateProductPayload(mergedCandidate, true, existingHasCategory);
        if (!validation.valid) {
          throw new Error(`${VALIDATE_ERR_PREFIX}${JSON.stringify(validation)}`);
        }

        const txUpdate: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(mergedCandidate)) {
          if (k === 'createdAt' || k === 'updatedAt') continue;
          txUpdate[k] = v;
        }
        for (const existingKey of Object.keys(rawExisting)) {
          if (
            existingKey !== 'id' &&
            existingKey !== 'createdAt' &&
            existingKey !== 'updatedAt' &&
            (!PRODUCT_ALLOWED_FIELDS.has(existingKey) || rawExisting[existingKey] === null)
          ) {
            if (!(existingKey in txUpdate)) {
              txUpdate[existingKey] = FieldValue.delete();
            }
          }
        }
        if (!hasValidCreatedAtTimestamp) {
          txUpdate.createdAt = FieldValue.serverTimestamp();
        }
        txUpdate.updatedAt = FieldValue.serverTimestamp();

        tx.update(docRef, txUpdate);
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === NOT_FOUND_SENTINEL) {
        return {
          ok: false,
          stage: 'preread',
          status: 404,
          code: 'PRODUCT_NOT_FOUND',
          firestoreStatus: 'NOT_FOUND',
          error: 'Product not found.',
          serviceAccountConfigured: true,
          serviceAccountSource: services.source,
          serviceAccountEmail: services.clientEmail,
        };
      }
      if (msg.startsWith(VALIDATE_ERR_PREFIX)) {
        const parsed = JSON.parse(msg.slice(VALIDATE_ERR_PREFIX.length)) as ProductValidationOutcome;
        return {
          ok: false,
          stage: 'preread',
          status: 400,
          code: parsed.code || 'INVALID_PRODUCT_PAYLOAD',
          failedField: parsed.failedField,
          error: parsed.message || 'Invalid product payload.',
          serviceAccountConfigured: true,
          serviceAccountSource: services.source,
          serviceAccountEmail: services.clientEmail,
        };
      }
      const classified = classifyAdminFirestoreError(err);
      return {
        ok: false,
        stage: 'commit',
        status: classified.httpStatus,
        code: classified.code,
        firestoreStatus: classified.firestoreStatus,
        error: classified.message,
        serviceAccountConfigured: true,
        serviceAccountSource: services.source,
        serviceAccountEmail: services.clientEmail,
      };
    }

    try {
      const verifySnap = await docRef.get();
      if (!verifySnap.exists) {
        return {
          ok: false,
          stage: 'read_back',
          status: 500,
          code: 'READ_AFTER_WRITE_FAILED',
          error: 'Product update succeeded but read-back verification returned empty.',
          serviceAccountConfigured: true,
          serviceAccountSource: services.source,
          serviceAccountEmail: services.clientEmail,
        };
      }
      return {
        ok: true,
        previousProduct,
        product: serializeFirestoreDocSnapshot(verifySnap.id, verifySnap.data()),
      };
    } catch (err) {
      const classified = classifyAdminFirestoreError(err);
      return {
        ok: false,
        stage: 'read_back',
        status: 500,
        code: 'READ_AFTER_WRITE_FAILED',
        firestoreStatus: classified.firestoreStatus,
        error: `Product update succeeded but read-back verification failed: ${classified.message}`,
        serviceAccountConfigured: true,
        serviceAccountSource: services.source,
        serviceAccountEmail: services.clientEmail,
      };
    }
  }

  public async deleteProduct(params: {
    productId: string;
    target: FirestoreTargetConfig;
  }): Promise<AdminStoreDeleteResult> {
    const init = this.initServicesOrFail();
    if (init.ok === false) {
      return {
        ok: false,
        stage: 'config',
        status: init.status,
        code: init.code,
        error: init.error,
        serviceAccountConfigured: init.serviceAccountConfigured,
      };
    }
    const { services } = init;
    const docRef = services.firestore.collection('products').doc(params.productId);

    try {
      const existing = await docRef.get();
      if (!existing.exists) {
        return {
          ok: false,
          stage: 'preread',
          status: 404,
          code: 'PRODUCT_NOT_FOUND',
          firestoreStatus: 'NOT_FOUND',
          error: 'Product document not found.',
          serviceAccountConfigured: true,
          serviceAccountSource: services.source,
          serviceAccountEmail: services.clientEmail,
        };
      }
      await docRef.delete();
      return { ok: true };
    } catch (err) {
      const classified = classifyAdminFirestoreError(err);
      return {
        ok: false,
        stage: 'delete',
        status: classified.httpStatus,
        code: classified.code,
        firestoreStatus: classified.firestoreStatus,
        error: classified.message,
        serviceAccountConfigured: true,
        serviceAccountSource: services.source,
        serviceAccountEmail: services.clientEmail,
      };
    }
  }
}

const defaultAdminProductStore = new FirestoreAdminSdkProductStore();
let activeAdminProductStore: AdminProductStore = defaultAdminProductStore;

export function setAdminProductStoreForTests(store: AdminProductStore | null): void {
  activeAdminProductStore = store || defaultAdminProductStore;
}

export function getActiveAdminProductStore(): AdminProductStore {
  return activeAdminProductStore;
}

function buildAdminSdkFailurePayload(params: {
  stage: ProductFirestoreErrorDetails['stage'];
  actionVerb: 'reading' | 'saving' | 'updating' | 'approving' | 'publishing' | 'deleting' | 'verifying';
  status: number;
  code: string;
  firestoreStatus?: string;
  rawMessage: string;
  projectId: string;
  databaseId: string;
  docPath: string;
  caller: VerifiedFirebaseUser;
  serviceAccountConfigured: boolean;
  serviceAccountSource?: string;
  serviceAccountEmail?: string;
}): {
  status: number;
  code: string;
  error: string;
  errorDetails: ProductFirestoreErrorDetails;
} {
  const adminRole =
    params.caller.adminRole || (params.caller.isMainAdmin ? 'main_admin' : 'secondary_admin');

  let hint = '';
  if (params.code === 'FIREBASE_ADMIN_NOT_CONFIGURED') {
    hint = `Set FIREBASE_SERVICE_ACCOUNT_JSON in Vercel/server environment variables for project "${params.projectId}" and redeploy. No client Firestore fallback is permitted.`;
  } else if (params.code === 'FIREBASE_ADMIN_INVALID_CONFIG') {
    hint = `Verify FIREBASE_SERVICE_ACCOUNT_JSON contains complete valid JSON with client_email and PEM private_key.`;
  } else if (params.code === 'FIREBASE_ADMIN_PROJECT_MISMATCH') {
    hint = `Replace FIREBASE_SERVICE_ACCOUNT_JSON with a service account belonging to Firebase project "${params.projectId}".`;
  } else if (params.code === 'FIREBASE_ADMIN_IAM_PERMISSION_DENIED') {
    const saEmailLabel = params.serviceAccountEmail || 'the configured Firebase service account';
    hint = `Grant Google Cloud IAM role "Cloud Datastore User" (roles/datastore.user) or "Firebase Admin SDK Administrator Service Agent" to ${saEmailLabel} on project "${params.projectId}" (database "${params.databaseId}").`;
  } else if (params.code === 'FIRESTORE_DATABASE_NOT_FOUND') {
    hint = `Verify Firestore database "${params.databaseId}" exists in Firebase project "${params.projectId}".`;
  } else {
    hint = `Verify Firebase Admin SDK configuration (${params.projectId} / ${params.databaseId}) and retry saving.`;
  }

  let errorMessage = params.rawMessage;
  if (params.code === 'FIREBASE_ADMIN_IAM_PERMISSION_DENIED') {
    errorMessage = `Firebase Admin SDK IAM permission denied while ${params.actionVerb} product (${params.docPath} in DB "${params.databaseId}", project "${params.projectId}"): ${params.rawMessage}. ${hint}`;
  } else if (
    params.code === 'FIREBASE_ADMIN_NOT_CONFIGURED' ||
    params.code === 'FIREBASE_ADMIN_INVALID_CONFIG' ||
    params.code === 'FIREBASE_ADMIN_PROJECT_MISMATCH' ||
    params.code === 'FIRESTORE_DATABASE_NOT_FOUND'
  ) {
    errorMessage = `${params.rawMessage} ${hint}`.trim();
  } else if (params.stage !== 'preread' && !errorMessage.includes(hint)) {
    errorMessage = `Firestore Admin write failed while ${params.actionVerb} product (HTTP ${params.status}: ${params.rawMessage}). ${hint}`;
  }

  return {
    status: params.status,
    code: params.code,
    error: errorMessage,
    errorDetails: {
      stage: params.stage,
      httpStatus: params.status,
      ...(params.firestoreStatus ? { firestoreStatus: params.firestoreStatus } : {}),
      firestoreMessage: params.rawMessage,
      projectId: params.projectId,
      databaseId: params.databaseId,
      docPath: params.docPath,
      actorEmail: params.caller.email,
      actorUid: params.caller.uid,
      emailVerified: params.caller.emailVerified,
      adminRole,
      adminSdkMode: 'firebase-admin-sdk',
      serviceAccountConfigured: params.serviceAccountConfigured,
      ...(params.serviceAccountSource ? { serviceAccountSource: params.serviceAccountSource } : {}),
      fallbackEligible: false,
      hint,
    },
  };
}

function generateFirestoreDocId(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = crypto.randomBytes(20);
  let id = '';
  for (let i = 0; i < 20; i++) {
    id += chars[bytes[i] % chars.length];
  }
  return id;
}

async function authenticateAndLog(
  req: Request,
  res: Response,
  action: string,
  productId?: string
): Promise<VerifiedFirebaseUser | null> {
  console.info(
    '[PRODUCT_SAVE] START',
    JSON.stringify({ action, productId: productId || 'NEW', hasAuthHeader: Boolean(req.headers.authorization) })
  );

  const authResult = await authenticateProductAdmin(req);
  if ('status' in authResult) {
    console.info(
      '[PRODUCT_SAVE] AUTH_CHECK',
      JSON.stringify({
        ok: false,
        status: authResult.status,
        code: authResult.code,
      })
    );
    res.status(authResult.status).json({
      success: false,
      error: authResult.details,
      code: authResult.code,
    });
    return null;
  }

  const caller = authResult.caller;
  console.info(
    '[PRODUCT_SAVE] AUTH_CHECK',
    JSON.stringify({
      ok: true,
      uid: caller.uid,
      adminRole: caller.adminRole || (caller.isMainAdmin ? 'main_admin' : 'secondary_admin'),
    })
  );
  console.info(
    '[PRODUCT_SAVE] RBAC_CHECK',
    JSON.stringify({
      ok: true,
      uid: caller.uid,
      isMainAdmin: caller.isMainAdmin === true || isMainAdminEmail(caller.email),
    })
  );
  return caller;
}

export async function handleGetAdminProduct(req: Request, res: Response): Promise<void> {
  const productId = String(req.params.id || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(productId)) {
    res.status(400).json({ success: false, error: 'Invalid product ID.', code: 'INVALID_PRODUCT_ID' });
    return;
  }

  const caller = await authenticateAndLog(req, res, 'get', productId);
  if (!caller) return;

  const target = getFirestoreTargetConfig();
  if (!target.valid) {
    res.status(500).json({
      success: false,
      error: target.configError || 'Firebase configuration invalid on the server.',
      code: target.projectId ? 'FIREBASE_CONFIG_INVALID' : 'FIREBASE_CONFIG_MISSING',
    });
    return;
  }

  try {
    const result = await activeAdminProductStore.getProduct({ productId, target });
    if (result.ok === false) {
      if (result.status === 404 && result.code === 'PRODUCT_NOT_FOUND') {
        res.status(404).json({ success: false, error: 'Product not found.', code: 'PRODUCT_NOT_FOUND' });
        return;
      }
      const failure = buildAdminSdkFailurePayload({
        stage: result.stage,
        actionVerb: 'reading',
        status: result.status,
        code: result.code,
        firestoreStatus: result.firestoreStatus,
        rawMessage: result.error,
        projectId: target.projectId,
        databaseId: target.databaseId,
        docPath: `products/${productId}`,
        caller,
        serviceAccountConfigured: result.serviceAccountConfigured,
        serviceAccountSource: result.serviceAccountSource,
        serviceAccountEmail: result.serviceAccountEmail,
      });
      res.status(failure.status).json({
        success: false,
        error: failure.error,
        code: failure.code,
        errorDetails: failure.errorDetails,
      });
      return;
    }
    res.json({ success: true, id: productId, product: result.product });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[PRODUCT_SAVE_ERROR]', JSON.stringify({ action: 'get', productId, error: msg }));
    res.status(500).json({ success: false, error: 'Unable to load product right now.', code: 'FIRESTORE_READ_ERROR' });
  }
}

export async function handleCreateAdminProduct(req: Request, res: Response): Promise<void> {
  const caller = await authenticateAndLog(req, res, 'create');
  if (!caller) return;

  if (!caller.isMainAdmin && caller.adminPermissions?.addProducts === false) {
    res.status(403).json({
      success: false,
      code: 'ADMIN_PERMISSION_DENIED',
      error: 'Your Admin account does not have permission to add new products.',
    });
    return;
  }

  pruneIdempotencyCache();
  const rawIdempotencyKey = String(
    req.headers['x-idempotency-key'] || (req.body as { idempotencyKey?: string })?.idempotencyKey || ''
  ).trim();
  const scopedIdempotencyKey = rawIdempotencyKey ? `${caller.uid}:create:NEW:${rawIdempotencyKey}` : '';

  if (scopedIdempotencyKey && idempotencyCache.has(scopedIdempotencyKey)) {
    const cached = idempotencyCache.get(scopedIdempotencyKey)!;
    res.status(cached.status).json(cached.body);
    return;
  }

  const target = getFirestoreTargetConfig();
  if (!target.valid) {
    res.status(500).json({
      success: false,
      error: target.configError || 'Firebase projectId is not configured on the server.',
      code: target.projectId ? 'FIREBASE_CONFIG_INVALID' : 'FIREBASE_CONFIG_MISSING',
    });
    return;
  }

  try {
    const rawBody = isPlainObject(req.body) ? req.body : {};
    const productRaw = isPlainObject(rawBody.product) ? rawBody.product : rawBody;
    const cleanPayload = sanitizeProductPayload(productRaw, 'create');

    cleanPayload.createdBy = caller.uid;
    if (cleanPayload.salesCount === undefined) cleanPayload.salesCount = 0;
    if (cleanPayload.viewsCount === undefined) cleanPayload.viewsCount = 0;
    if (cleanPayload.published === true || cleanPayload.approvalStatus === 'approved') {
      cleanPayload.approvalStatus = 'approved';
      cleanPayload.approvedBy = caller.uid;
      if (!cleanPayload.approvedAt) {
        cleanPayload.approvedAt = new Date().toISOString();
      }
    }

    const validation = validateProductPayload(cleanPayload, true);
    console.info(
      '[PRODUCT_SAVE] PAYLOAD_VALIDATION',
      JSON.stringify({
        action: 'create',
        valid: validation.valid,
        failedField: validation.failedField || null,
        code: validation.code || null,
        keysCount: Object.keys(cleanPayload).length,
      })
    );

    if (!validation.valid) {
      res.status(400).json({
        success: false,
        error: validation.message,
        code: validation.code || 'INVALID_PRODUCT_PAYLOAD',
        failedField: validation.failedField,
      });
      return;
    }

    const newProductId = generateFirestoreDocId();
    console.info(
      '[PRODUCT_SAVE] FIRESTORE_ADMIN_WRITE',
      JSON.stringify({
        action: 'create',
        projectId: target.projectId,
        databaseId: target.databaseId,
        docPath: `products/${newProductId}`,
        fieldCount: Object.keys(cleanPayload).length,
      })
    );

    const writeResult = await activeAdminProductStore.createProduct({
      productId: newProductId,
      cleanPayload,
      target,
    });

    if (writeResult.ok === false) {
      const failure = buildAdminSdkFailurePayload({
        stage: writeResult.stage,
        actionVerb: 'saving',
        status: writeResult.status,
        code: writeResult.code,
        firestoreStatus: writeResult.firestoreStatus,
        rawMessage: writeResult.error,
        projectId: target.projectId,
        databaseId: target.databaseId,
        docPath: `products/${newProductId}`,
        caller,
        serviceAccountConfigured: writeResult.serviceAccountConfigured,
        serviceAccountSource: writeResult.serviceAccountSource,
        serviceAccountEmail: writeResult.serviceAccountEmail,
      });

      const writeDiagnostics: SafeWriteDiagnostics = {
        timestamp: new Date().toISOString(),
        action: 'create',
        productId: newProductId,
        projectId: target.projectId,
        databaseId: target.databaseId,
        docPath: `products/${newProductId}`,
        adminSdkMode: 'firebase-admin-sdk',
        fieldCount: Object.keys(cleanPayload).length,
        fieldSummary: summarizePlainFields(cleanPayload),
        errorCode: failure.code,
        firestoreStatus: writeResult.firestoreStatus,
        errorMessage: writeResult.error,
        tokenClaims: toSafeTokenDiagnostics(caller),
      };
      recordWriteDiagnostic(writeDiagnostics);
      console.error(
        '[PRODUCT_SAVE_ERROR]',
        JSON.stringify({
          action: 'create',
          productId: newProductId,
          status: failure.status,
          code: failure.code,
          errorDetails: failure.errorDetails,
          writeDiagnostics,
        })
      );
      res.status(failure.status).json({
        success: false,
        error: failure.error,
        code: failure.code,
        errorDetails: failure.errorDetails,
      });
      return;
    }

    const responseBody = {
      success: true,
      id: newProductId,
      product: writeResult.product,
    };

    if (scopedIdempotencyKey) {
      idempotencyCache.set(scopedIdempotencyKey, { createdAt: Date.now(), status: 201, body: responseBody });
    }

    console.info(
      '[PRODUCT_SAVE] SUCCESS',
      JSON.stringify({ action: 'create', productId: newProductId, code: writeResult.product.code })
    );
    void recordServerAdminAudit({
      idToken: caller.idToken,
      action: 'product_create',
      caller,
      targetPath: `products/${newProductId}`,
      summary: `Created product ${String(writeResult.product.code || newProductId)} (PKR ${String(writeResult.product.retailPrice ?? 0)}, stock ${String(writeResult.product.stockQuantity ?? 0)}).`,
      result: 'success',
    });
    const anomalyCreate = detectUnusualProductMutation({ nextProduct: writeResult.product });
    if (anomalyCreate.suspicious) {
      void defaultSecurityMonitoring.raiseAlert({
        triggerType: 'unusual_price_or_stock_change',
        severity: 'high',
        actorUid: caller.uid,
        actorEmail: caller.email,
        targetPath: `products/${newProductId}`,
        summary: `Unusual price/stock detected on created product ${String(writeResult.product.code || newProductId)}: ${anomalyCreate.reasons.join(' ')}`,
        idToken: caller.idToken,
      });
    }
    res.status(201).json(responseBody);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[PRODUCT_SAVE_ERROR]', JSON.stringify({ action: 'create', error: msg }));
    res.status(500).json({ success: false, error: 'Unable to create product right now.', code: 'PRODUCT_CREATE_FAILED' });
  }
}

async function performProductUpdate(
  req: Request,
  res: Response,
  action: 'update' | 'approve' | 'publish',
  buildOverrides?: (caller: VerifiedFirebaseUser) => Record<string, unknown>
): Promise<void> {
  const productId = String(req.params.id || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(productId)) {
    res.status(400).json({ success: false, error: 'Invalid product ID.', code: 'INVALID_PRODUCT_ID' });
    return;
  }

  const caller = await authenticateAndLog(req, res, action, productId);
  if (!caller) return;

  pruneIdempotencyCache();
  const rawIdempotencyKey = String(
    req.headers['x-idempotency-key'] || (req.body as { idempotencyKey?: string })?.idempotencyKey || ''
  ).trim();
  const scopedIdempotencyKey = rawIdempotencyKey
    ? `${caller.uid}:${action}:${productId}:${rawIdempotencyKey}`
    : '';
  if (scopedIdempotencyKey && idempotencyCache.has(scopedIdempotencyKey)) {
    const cached = idempotencyCache.get(scopedIdempotencyKey)!;
    res.status(cached.status).json(cached.body);
    return;
  }

  const target = getFirestoreTargetConfig();
  if (!target.valid) {
    res.status(500).json({
      success: false,
      error: target.configError || 'Firebase projectId is not configured on the server.',
      code: target.projectId ? 'FIREBASE_CONFIG_INVALID' : 'FIREBASE_CONFIG_MISSING',
    });
    return;
  }

  try {
  const rawBody = isPlainObject(req.body) ? req.body : {};
  const productRaw = isPlainObject(rawBody.product) ? rawBody.product : rawBody;
  const patchOverrides = buildOverrides ? buildOverrides(caller) : undefined;
  const cleanPatch = sanitizeProductPayload(productRaw, 'update');
  delete cleanPatch.createdBy;
  if (patchOverrides) {
    Object.assign(cleanPatch, patchOverrides);
  }

  if (!caller.isMainAdmin) {
    const PRICE_STOCK_KEYS = new Set([
      'retailPrice',
      'salePrice',
      'wholesalePrice',
      'resellerPrice',
      'stockQuantity',
      'stockStatus',
      'inStock',
    ]);
    const touchesPriceOrStock = Object.keys(cleanPatch).some((k) => PRICE_STOCK_KEYS.has(k));
    const touchesOtherFields = Object.keys(cleanPatch).some((k) => !PRICE_STOCK_KEYS.has(k));
    if (touchesPriceOrStock && caller.adminPermissions?.editPricesAndStock === false) {
      res.status(403).json({
        success: false,
        code: 'ADMIN_PERMISSION_DENIED',
        error: 'Your Admin account does not have permission to edit prices or stock.',
      });
      return;
    }
    if (touchesOtherFields && caller.adminPermissions?.editProducts === false) {
      res.status(403).json({
        success: false,
        code: 'ADMIN_PERMISSION_DENIED',
        error: 'Your Admin account does not have permission to edit product details.',
      });
      return;
    }
  }

    console.info(
      '[PRODUCT_SAVE] FIRESTORE_ADMIN_WRITE',
      JSON.stringify({
        action,
        projectId: target.projectId,
        databaseId: target.databaseId,
        docPath: `products/${productId}`,
        patchFieldCount: Object.keys(cleanPatch).length,
      })
    );

    const writeResult = await activeAdminProductStore.updateProduct({
      productId,
      callerUid: caller.uid,
      patch: cleanPatch,
      target,
    });

    if (writeResult.ok === false) {
      if (writeResult.status === 404 && writeResult.code === 'PRODUCT_NOT_FOUND') {
        res.status(404).json({
          success: false,
          error: 'Product not found.',
          code: 'PRODUCT_NOT_FOUND',
        });
        return;
      }
      if (writeResult.status === 400) {
        res.status(400).json({
          success: false,
          error: writeResult.error,
          code: writeResult.code || 'INVALID_PRODUCT_PAYLOAD',
          ...(writeResult.failedField ? { failedField: writeResult.failedField } : {}),
        });
        return;
      }

      const actionVerb =
        action === 'publish' ? 'publishing' : action === 'approve' ? 'approving' : 'updating';
      const failure = buildAdminSdkFailurePayload({
        stage: writeResult.stage,
        actionVerb,
        status: writeResult.status,
        code: writeResult.code,
        firestoreStatus: writeResult.firestoreStatus,
        rawMessage: writeResult.error,
        projectId: target.projectId,
        databaseId: target.databaseId,
        docPath: `products/${productId}`,
        caller,
        serviceAccountConfigured: writeResult.serviceAccountConfigured,
        serviceAccountSource: writeResult.serviceAccountSource,
        serviceAccountEmail: writeResult.serviceAccountEmail,
      });

      const writeDiagnostics: SafeWriteDiagnostics = {
        timestamp: new Date().toISOString(),
        action,
        productId,
        projectId: target.projectId,
        databaseId: target.databaseId,
        docPath: `products/${productId}`,
        adminSdkMode: 'firebase-admin-sdk',
        fieldCount: Object.keys(cleanPatch).length,
        fieldSummary: summarizePlainFields(cleanPatch),
        errorCode: failure.code,
        firestoreStatus: writeResult.firestoreStatus,
        errorMessage: writeResult.error,
        tokenClaims: toSafeTokenDiagnostics(caller),
      };
      recordWriteDiagnostic(writeDiagnostics);
      console.error(
        '[PRODUCT_SAVE_ERROR]',
        JSON.stringify({
          action,
          productId,
          status: failure.status,
          code: failure.code,
          errorDetails: failure.errorDetails,
          writeDiagnostics,
        })
      );
      res.status(failure.status).json({
        success: false,
        error: failure.error,
        code: failure.code,
        errorDetails: failure.errorDetails,
      });
      return;
    }

    const responseBody = {
      success: true,
      id: productId,
      product: writeResult.product,
    };

    if (scopedIdempotencyKey) {
      idempotencyCache.set(scopedIdempotencyKey, { createdAt: Date.now(), status: 200, body: responseBody });
    }

    console.info(
      '[PRODUCT_SAVE] SUCCESS',
      JSON.stringify({
        action,
        productId,
        published: writeResult.product.published,
        approvalStatus: writeResult.product.approvalStatus,
      })
    );
    void recordServerAdminAudit({
      idToken: caller.idToken,
      action: `product_${action}`,
      caller,
      targetPath: `products/${productId}`,
      summary: `Product ${String(writeResult.product.code || productId)} ${action}d (PKR ${String(writeResult.product.retailPrice ?? 0)}, stock ${String(writeResult.product.stockQuantity ?? 0)}, published=${String(writeResult.product.published)}).`,
      result: 'success',
    });
    const anomalyUpdate = detectUnusualProductMutation({
      existingProduct: writeResult.previousProduct,
      nextProduct: writeResult.product,
    });
    if (anomalyUpdate.suspicious) {
      void defaultSecurityMonitoring.raiseAlert({
        triggerType: 'unusual_price_or_stock_change',
        severity: 'high',
        actorUid: caller.uid,
        actorEmail: caller.email,
        targetPath: `products/${productId}`,
        summary: `Unusual price/stock change on product ${String(writeResult.product.code || productId)}: ${anomalyUpdate.reasons.join(' ')}`,
        idToken: caller.idToken,
      });
    }
    res.json(responseBody);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[PRODUCT_SAVE_ERROR]', JSON.stringify({ action, productId, error: msg }));
    res.status(500).json({ success: false, error: 'Unable to update product right now.', code: 'PRODUCT_UPDATE_FAILED' });
  }
}

export async function handleUpdateAdminProduct(req: Request, res: Response): Promise<void> {
  await performProductUpdate(req, res, 'update');
}

export async function handleApproveAdminProduct(req: Request, res: Response): Promise<void> {
  await performProductUpdate(req, res, 'approve', (caller) => ({
    approvalStatus: 'approved',
    approvedBy: caller.uid,
    approvedAt: new Date().toISOString(),
  }));
}

export async function handlePublishAdminProduct(req: Request, res: Response): Promise<void> {
  const publishFlag =
    typeof (req.body as { published?: unknown })?.published === 'boolean'
      ? Boolean((req.body as { published: boolean }).published)
      : true;
  await performProductUpdate(req, res, 'publish', (caller) => ({
    published: publishFlag,
    ...(publishFlag
      ? {
          approvalStatus: 'approved',
          approvedBy: caller.uid,
          approvedAt: new Date().toISOString(),
        }
      : {}),
  }));
}

export async function handleDeleteAdminProduct(req: Request, res: Response): Promise<void> {
  const productId = String(req.params.id || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(productId)) {
    res.status(400).json({ success: false, error: 'Invalid product ID.', code: 'INVALID_PRODUCT_ID' });
    return;
  }

  const caller = await authenticateAndLog(req, res, 'delete', productId);
  if (!caller) return;

  if (caller.isMainAdmin !== true || !isMainAdminEmail(caller.email)) {
    void recordServerAdminAudit({
      idToken: caller.idToken,
      action: 'product_delete_denied',
      caller,
      targetPath: `products/${productId}`,
      summary: `Blocked product deletion for ${productId}: Secondary Admins cannot delete products.`,
      result: 'denied',
    });
    res.status(403).json({
      success: false,
      code: 'MAIN_ADMIN_ONLY',
      error: 'Only the Main Admin can delete products.',
    });
    return;
  }

  const reauthCheck = verifyRecentAdminReauth(caller, ADMIN_REAUTH_MAX_AGE_SEC);
  if (reauthCheck.ok === false) {
    void recordServerAdminAudit({
      idToken: caller.idToken,
      action: 'product_delete_denied',
      caller,
      targetPath: `products/${productId}`,
      summary: `Blocked product deletion for ${productId}: recent password reauthentication required.`,
      result: 'denied',
    });
    res.status(reauthCheck.status).json({
      success: false,
      error: reauthCheck.error,
      code: reauthCheck.code,
    });
    return;
  }

  const target = getFirestoreTargetConfig();
  if (!target.valid) {
    res.status(500).json({
      success: false,
      error: target.configError || 'Firebase projectId is not configured.',
      code: target.projectId ? 'FIREBASE_CONFIG_INVALID' : 'FIREBASE_CONFIG_MISSING',
    });
    return;
  }

  try {
    const deleteResult = await activeAdminProductStore.deleteProduct({ productId, target });
    if (deleteResult.ok === false) {
      if (deleteResult.status === 404 && deleteResult.code === 'PRODUCT_NOT_FOUND') {
        res.status(404).json({
          success: false,
          error: 'Product document not found.',
          code: 'PRODUCT_NOT_FOUND',
        });
        return;
      }
      const failure = buildAdminSdkFailurePayload({
        stage: deleteResult.stage,
        actionVerb: 'deleting',
        status: deleteResult.status,
        code: deleteResult.code,
        firestoreStatus: deleteResult.firestoreStatus,
        rawMessage: deleteResult.error,
        projectId: target.projectId,
        databaseId: target.databaseId,
        docPath: `products/${productId}`,
        caller,
        serviceAccountConfigured: deleteResult.serviceAccountConfigured,
        serviceAccountSource: deleteResult.serviceAccountSource,
        serviceAccountEmail: deleteResult.serviceAccountEmail,
      });
      console.error(
        '[PRODUCT_SAVE_ERROR]',
        JSON.stringify({
          action: 'delete',
          productId,
          status: failure.status,
          code: failure.code,
          errorDetails: failure.errorDetails,
        })
      );
      res.status(failure.status).json({
        success: false,
        error: failure.error,
        code: failure.code,
        errorDetails: failure.errorDetails,
      });
      return;
    }

    console.info('[PRODUCT_SAVE] SUCCESS', JSON.stringify({ action: 'delete', productId, by: caller.email }));
    void recordServerAdminAudit({
      idToken: caller.idToken,
      action: 'product_delete',
      caller,
      targetPath: `products/${productId}`,
      summary: `Deleted product ${productId} after fresh password reauthentication.`,
      result: 'success',
    });
    res.json({ success: true, id: productId });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[PRODUCT_SAVE_ERROR]', JSON.stringify({ action: 'delete', productId, error: msg }));
    res.status(500).json({ success: false, error: 'Unable to delete product right now.', code: 'PRODUCT_DELETE_FAILED' });
  }
}

export async function handleGetAdminProductDiagnostics(req: Request, res: Response): Promise<void> {
  const caller = await authenticateAndLog(req, res, 'diagnostics');
  if (!caller) return;
  const target = getFirestoreTargetConfig();
  const saParse = parseAdminServiceAccountFromEnv(target.projectId);
  const serviceAccountSummary =
    saParse.configured === false
      ? {
          serviceAccountStatus: saParse.code,
          serviceAccountError: saParse.error,
        }
      : {
          serviceAccountStatus: 'configured',
          serviceAccountSource: saParse.account.source,
          serviceAccountClientEmail: saParse.account.clientEmail,
          serviceAccountProjectId: saParse.account.projectId,
        };

  res.json({
    success: true,
    adminSdkMode: 'firebase-admin-sdk',
    target: {
      valid: target.valid,
      projectId: target.projectId,
      databaseId: target.databaseId,
      dbPath: target.dbPath,
      productCollectionPath: target.dbPath ? `${target.dbPath}/documents/products` : '',
      serviceAccountConfigured: hasConfiguredServerServiceAccount(),
      ...serviceAccountSummary,
      ...(target.configError ? { configError: target.configError } : {}),
    },
    tokenClaims: toSafeTokenDiagnostics(caller),
    recentFailures: recentWriteDiagnostics,
  });
}
