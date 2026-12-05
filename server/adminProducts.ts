import crypto from 'crypto';
import type { Request, Response } from 'express';
import {
  authenticateProductAdmin,
  firebaseConfig,
  fromFirestoreValue,
  toFirestoreValue,
  toSafeTokenDiagnostics,
  verifyRecentAdminReauth,
  type VerifiedFirebaseUser,
} from './aiProductAssistant.js';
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

function parseFirestoreRestError(rawText: string, status: number): string {
  try {
    const parsed = JSON.parse(rawText) as
      | { error?: { message?: string; status?: string } }
      | Array<{ error?: { message?: string; status?: string } }>;
    const errObj = Array.isArray(parsed) ? parsed[0]?.error : parsed?.error;
    if (errObj?.message) {
      return `${errObj.status ? `[${errObj.status}] ` : ''}${errObj.message}`;
    }
  } catch {
    // Fall back to raw text snippet below
  }
  return rawText.slice(0, 320) || `HTTP ${status}`;
}

function parseFirestoreDetailedError(
  rawText: string,
  status: number
): { httpStatus: number; status?: string; message: string } {
  try {
    const parsed = JSON.parse(rawText) as
      | { error?: { code?: number; message?: string; status?: string } }
      | Array<{ error?: { code?: number; message?: string; status?: string } }>;
    const errObj = Array.isArray(parsed) ? parsed[0]?.error : parsed?.error;
    if (errObj?.message) {
      return {
        httpStatus: status,
        status: errObj.status,
        message: errObj.message,
      };
    }
  } catch {
    // Fall back to raw text snippet
  }
  return { httpStatus: status, message: rawText.slice(0, 320) || `HTTP ${status}` };
}

function summarizeFirestoreFields(fields: Record<string, unknown>): Record<string, string> {
  const summary: Record<string, string> = {};
  for (const [key, rawVal] of Object.entries(fields)) {
    const v = (rawVal && typeof rawVal === 'object' ? rawVal : {}) as Record<string, unknown>;
    if ('stringValue' in v) {
      summary[key] = `string(${String(v.stringValue ?? '').length})`;
    } else if ('integerValue' in v) {
      summary[key] = 'integer';
    } else if ('doubleValue' in v) {
      summary[key] = 'double';
    } else if ('booleanValue' in v) {
      summary[key] = `bool(${String(v.booleanValue)})`;
    } else if ('timestampValue' in v) {
      summary[key] = 'timestamp';
    } else if ('arrayValue' in v) {
      const vals = (v.arrayValue as { values?: unknown[] } | undefined)?.values;
      summary[key] = `list(${Array.isArray(vals) ? vals.length : 0})`;
    } else if ('mapValue' in v) {
      const mf = (v.mapValue as { fields?: Record<string, unknown> } | undefined)?.fields;
      summary[key] = `map(${mf ? Object.keys(mf).length : 0})`;
    } else if ('nullValue' in v) {
      summary[key] = 'null';
    } else {
      summary[key] = 'unknown';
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
  restEndpoint: string;
  docPath: string;
  fieldCount: number;
  fieldSummary: Record<string, string>;
  updateTransforms: Array<{ fieldPath: string; setToServerValue: string }>;
  updateMaskFieldPaths?: string[];
  backfillingCreatedAt?: boolean;
  firestoreError: { httpStatus: number; status?: string; message: string };
  tokenClaims: ReturnType<typeof toSafeTokenDiagnostics>;
}

const recentWriteDiagnostics: SafeWriteDiagnostics[] = [];

function recordWriteDiagnostic(entry: SafeWriteDiagnostics): void {
  recentWriteDiagnostics.unshift(entry);
  if (recentWriteDiagnostics.length > 10) {
    recentWriteDiagnostics.length = 10;
  }
}

function getFirestoreBaseUrl(): { baseUrl: string; dbPath: string; projectId: string; dbId: string } {
  const projectId = firebaseConfig.projectId;
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const dbPath = `projects/${projectId}/databases/${dbId}`;
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(dbId)}`;
  return { baseUrl, dbPath, projectId, dbId };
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

async function fetchProductDocFromFirestore(
  productId: string,
  idToken: string
): Promise<{ ok: boolean; status: number; doc: Record<string, unknown> | null; rawFields?: Record<string, unknown>; error?: string }> {
  if (!firebaseConfig.projectId) {
    return { ok: false, status: 500, doc: null, error: 'Firebase projectId is not configured.' };
  }
  const { baseUrl } = getFirestoreBaseUrl();
  const url = `${baseUrl}/documents/products/${encodeURIComponent(productId)}`;
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (resp.status === 404) {
    return { ok: false, status: 404, doc: null, error: 'Product document not found.' };
  }
  const text = await resp.text();
  if (!resp.ok) {
    return {
      ok: false,
      status: resp.status,
      doc: null,
      error: parseFirestoreRestError(text, resp.status),
    };
  }
  const parsed = JSON.parse(text) as { name?: string; fields?: Record<string, unknown> };
  return {
    ok: true,
    status: 200,
    doc: parseFirestoreDoc(parsed),
    rawFields: parsed.fields || {},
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

  try {
    const result = await fetchProductDocFromFirestore(productId, caller.idToken);
    if (!result.ok || !result.doc) {
      res.status(result.status).json({
        success: false,
        error: result.status === 404 ? 'Product not found.' : 'Unable to retrieve product details.',
        code:
          result.status === 404
            ? 'PRODUCT_NOT_FOUND'
            : result.status === 403
            ? 'PERMISSION_DENIED'
            : 'FIRESTORE_READ_FAILED',
      });
      return;
    }
    res.json({ success: true, id: productId, product: result.doc });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[PRODUCT_SAVE_ERROR]', JSON.stringify({ action: 'get', productId, error: msg }));
    res.status(500).json({ success: false, error: 'Unable to load product right now.', code: 'FIRESTORE_READ_ERROR' });
  }
}

export async function handleCreateAdminProduct(req: Request, res: Response): Promise<void> {
  const caller = await authenticateAndLog(req, res, 'create');
  if (!caller) return;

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

  if (!firebaseConfig.projectId) {
    res.status(500).json({
      success: false,
      error: 'Firebase projectId is not configured on the server.',
      code: 'FIREBASE_CONFIG_MISSING',
    });
    return;
  }

  try {
    const rawBody = isPlainObject(req.body) ? req.body : {};
    const productRaw = isPlainObject(rawBody.product) ? rawBody.product : rawBody;
    const cleanPayload = sanitizeProductPayload(productRaw, 'create');

    // Enforce server-authoritative owner & initial counters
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
    const { baseUrl, dbPath, projectId, dbId } = getFirestoreBaseUrl();
    const docName = `${dbPath}/documents/products/${newProductId}`;
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(cleanPayload)) {
      fields[k] = toFirestoreValue(v);
    }

    console.info(
      '[PRODUCT_SAVE] FIRESTORE_WRITE',
      JSON.stringify({
        action: 'create',
        projectId,
        databaseId: dbId,
        docPath: `products/${newProductId}`,
        fieldCount: Object.keys(fields).length,
      })
    );

    const updateTransforms = [
      { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
      { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
    ];
    const commitEndpoint = `${baseUrl}/documents:commit`;
    const commitResp = await fetch(commitEndpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${caller.idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        writes: [
          {
            update: { name: docName, fields },
            currentDocument: { exists: false },
            updateTransforms,
          },
        ],
      }),
    });

    const commitText = await commitResp.text();
    if (!commitResp.ok) {
      const detail = parseFirestoreRestError(commitText, commitResp.status);
      const diagnostics = toSafeTokenDiagnostics(caller);
      const writeDiagnostics: SafeWriteDiagnostics = {
        timestamp: new Date().toISOString(),
        action: 'create',
        productId: newProductId,
        projectId,
        databaseId: dbId,
        restEndpoint: commitEndpoint,
        docPath: `products/${newProductId}`,
        fieldCount: Object.keys(fields).length,
        fieldSummary: summarizeFirestoreFields(fields),
        updateTransforms,
        firestoreError: parseFirestoreDetailedError(commitText, commitResp.status),
        tokenClaims: diagnostics,
      };
      recordWriteDiagnostic(writeDiagnostics);
      console.error(
        '[PRODUCT_SAVE_ERROR]',
        JSON.stringify({
          action: 'create',
          productId: newProductId,
          status: commitResp.status,
          detail,
          writeDiagnostics,
        })
      );
      res.status(commitResp.status >= 400 ? commitResp.status : 500).json({
        success: false,
        error:
          commitResp.status === 403
            ? 'Permission denied while saving product.'
            : 'Failed to save product. Please verify all fields and try again.',
        code: commitResp.status === 403 ? 'PERMISSION_DENIED' : 'FIRESTORE_WRITE_REJECTED',
      });
      return;
    }

    // Read-after-write verification
    const verify = await fetchProductDocFromFirestore(newProductId, caller.idToken);
    if (!verify.ok || !verify.doc) {
      console.error(
        '[PRODUCT_SAVE_ERROR]',
        JSON.stringify({ action: 'create_verify', productId: newProductId, detail: verify.error })
      );
      res.status(500).json({
        success: false,
        error: 'Product write did not verify on read-back.',
        code: 'READ_AFTER_WRITE_FAILED',
      });
      return;
    }

    const responseBody = {
      success: true,
      id: newProductId,
      product: verify.doc,
    };

    if (scopedIdempotencyKey) {
      idempotencyCache.set(scopedIdempotencyKey, { createdAt: Date.now(), status: 201, body: responseBody });
    }

    console.info(
      '[PRODUCT_SAVE] SUCCESS',
      JSON.stringify({ action: 'create', productId: newProductId, code: verify.doc.code })
    );
    void recordServerAdminAudit({
      idToken: caller.idToken,
      action: 'product_create',
      caller,
      targetPath: `products/${newProductId}`,
      summary: `Created product ${String(verify.doc.code || newProductId)} (PKR ${String(verify.doc.retailPrice ?? 0)}, stock ${String(verify.doc.stockQuantity ?? 0)}).`,
      result: 'success',
    });
    const anomalyCreate = detectUnusualProductMutation({ nextProduct: verify.doc });
    if (anomalyCreate.suspicious) {
      void defaultSecurityMonitoring.raiseAlert({
        triggerType: 'unusual_price_or_stock_change',
        severity: 'high',
        actorUid: caller.uid,
        actorEmail: caller.email,
        targetPath: `products/${newProductId}`,
        summary: `Unusual price/stock detected on created product ${String(verify.doc.code || newProductId)}: ${anomalyCreate.reasons.join(' ')}`,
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

  if (!firebaseConfig.projectId) {
    res.status(500).json({
      success: false,
      error: 'Firebase projectId is not configured on the server.',
      code: 'FIREBASE_CONFIG_MISSING',
    });
    return;
  }

  try {
    const existingRead = await fetchProductDocFromFirestore(productId, caller.idToken);
    if (!existingRead.ok || !existingRead.doc) {
      const diagnostics = toSafeTokenDiagnostics(caller);
      console.error(
        '[PRODUCT_SAVE_ERROR]',
        JSON.stringify({ action, productId, status: existingRead.status, detail: existingRead.error, diagnostics })
      );
      res.status(existingRead.status).json({
        success: false,
        error: existingRead.status === 404 ? 'Product not found.' : 'Unable to verify existing product record.',
        code:
          existingRead.status === 404
            ? 'PRODUCT_NOT_FOUND'
            : existingRead.status === 403
            ? 'PERMISSION_DENIED'
            : 'FIRESTORE_PREREAD_FAILED',
      });
      return;
    }

    const rawBody = isPlainObject(req.body) ? req.body : {};
    const productRaw = isPlainObject(rawBody.product) ? rawBody.product : rawBody;
    const patchOverrides = buildOverrides ? buildOverrides(caller) : undefined;
    const cleanPatch = sanitizeProductPayload(productRaw, 'update');
    // Preserve original createdBy on existing documents; never let a partial patch spoof creator
    delete cleanPatch.createdBy;
    if (patchOverrides) {
      Object.assign(cleanPatch, patchOverrides);
    }

    const existingDoc = existingRead.doc;
    const hasValidCreatedAtTimestamp = Boolean(
      existingRead.rawFields?.createdAt &&
        isPlainObject(existingRead.rawFields.createdAt) &&
        typeof (existingRead.rawFields.createdAt as Record<string, unknown>).timestampValue === 'string'
    );

    const mergedCandidate: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(existingDoc)) {
      if (k !== 'id' && k !== 'createdAt' && k !== 'updatedAt' && PRODUCT_ALLOWED_FIELDS.has(k) && v !== null) {
        mergedCandidate[k] = v;
      }
    }
    Object.assign(mergedCandidate, cleanPatch);

    // Repair legacy docs that lacked a boolean published or createdBy value without altering published=true
    if (mergedCandidate.published === undefined) {
      mergedCandidate.published = false;
    }
    if (!mergedCandidate.createdBy) {
      mergedCandidate.createdBy = caller.uid;
    }

    const existingHasCategory =
      'productCategory' in existingDoc &&
      existingDoc.productCategory !== undefined &&
      existingDoc.productCategory !== null &&
      existingDoc.productCategory !== '';

    const validation = validateProductPayload(mergedCandidate, true, existingHasCategory);
    console.info(
      '[PRODUCT_SAVE] PAYLOAD_VALIDATION',
      JSON.stringify({
        action,
        productId,
        valid: validation.valid,
        failedField: validation.failedField || null,
        code: validation.code || null,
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

    // Build complete valid field map so legacy disallowed keys or null values get cleaned atomically
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(mergedCandidate)) {
      if (k === 'createdAt' || k === 'updatedAt') continue;
      fields[k] = toFirestoreValue(v);
    }

    const updateMaskPaths = Object.keys(fields);
    const updateTransforms: Array<{ fieldPath: string; setToServerValue: string }> = [
      { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
    ];
    // Preserve immutable existing createdAt by omitting it from fields & updateMask when already a valid timestamp;
    // only backfill createdAt via server REQUEST_TIME on legacy documents lacking a timestamp createdAt.
    if (!hasValidCreatedAtTimestamp) {
      updateTransforms.push({ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' });
    }

    // Explicitly strip any legacy disallowed fields or null-valued fields from the Firestore doc via updateMask
    for (const existingKey of Object.keys(existingDoc)) {
      if (
        existingKey !== 'id' &&
        existingKey !== 'createdAt' &&
        existingKey !== 'updatedAt' &&
        (!PRODUCT_ALLOWED_FIELDS.has(existingKey) || existingDoc[existingKey] === null)
      ) {
        if (!(existingKey in fields)) {
          updateMaskPaths.push(existingKey);
        }
      }
    }

    const { baseUrl, dbPath, projectId, dbId } = getFirestoreBaseUrl();
    const docName = `${dbPath}/documents/products/${productId}`;

    console.info(
      '[PRODUCT_SAVE] FIRESTORE_WRITE',
      JSON.stringify({
        action,
        projectId,
        databaseId: dbId,
        docPath: `products/${productId}`,
        updateFieldCount: updateMaskPaths.length,
        backfillingCreatedAt: !hasValidCreatedAtTimestamp,
      })
    );

    const uniqueMaskPaths = Array.from(new Set(updateMaskPaths));
    const commitEndpoint = `${baseUrl}/documents:commit`;
    const commitResp = await fetch(commitEndpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${caller.idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        writes: [
          {
            update: { name: docName, fields },
            currentDocument: { exists: true },
            updateMask: { fieldPaths: uniqueMaskPaths },
            updateTransforms,
          },
        ],
      }),
    });

    const commitText = await commitResp.text();
    if (!commitResp.ok) {
      const detail = parseFirestoreRestError(commitText, commitResp.status);
      const diagnostics = toSafeTokenDiagnostics(caller);
      const writeDiagnostics: SafeWriteDiagnostics = {
        timestamp: new Date().toISOString(),
        action,
        productId,
        projectId,
        databaseId: dbId,
        restEndpoint: commitEndpoint,
        docPath: `products/${productId}`,
        fieldCount: Object.keys(fields).length,
        fieldSummary: summarizeFirestoreFields(fields),
        updateTransforms,
        updateMaskFieldPaths: uniqueMaskPaths,
        backfillingCreatedAt: !hasValidCreatedAtTimestamp,
        firestoreError: parseFirestoreDetailedError(commitText, commitResp.status),
        tokenClaims: diagnostics,
      };
      recordWriteDiagnostic(writeDiagnostics);
      console.error(
        '[PRODUCT_SAVE_ERROR]',
        JSON.stringify({ action, productId, status: commitResp.status, detail, writeDiagnostics })
      );
      res.status(commitResp.status >= 400 ? commitResp.status : 500).json({
        success: false,
        error:
          commitResp.status === 403
            ? 'Permission denied while updating product.'
            : 'Failed to update product. Please verify all fields and try again.',
        code: commitResp.status === 403 ? 'PERMISSION_DENIED' : 'FIRESTORE_WRITE_REJECTED',
      });
      return;
    }

    const verify = await fetchProductDocFromFirestore(productId, caller.idToken);
    if (!verify.ok || !verify.doc) {
      console.error(
        '[PRODUCT_SAVE_ERROR]',
        JSON.stringify({ action: `${action}_verify`, productId, detail: verify.error })
      );
      res.status(500).json({
        success: false,
        error: 'Product update did not verify on read-back.',
        code: 'READ_AFTER_WRITE_FAILED',
      });
      return;
    }

    const responseBody = {
      success: true,
      id: productId,
      product: verify.doc,
    };

    if (scopedIdempotencyKey) {
      idempotencyCache.set(scopedIdempotencyKey, { createdAt: Date.now(), status: 200, body: responseBody });
    }

    console.info(
      '[PRODUCT_SAVE] SUCCESS',
      JSON.stringify({ action, productId, published: verify.doc.published, approvalStatus: verify.doc.approvalStatus })
    );
    void recordServerAdminAudit({
      idToken: caller.idToken,
      action: `product_${action}`,
      caller,
      targetPath: `products/${productId}`,
      summary: `Product ${String(verify.doc.code || productId)} ${action}d (PKR ${String(verify.doc.retailPrice ?? 0)}, stock ${String(verify.doc.stockQuantity ?? 0)}, published=${String(verify.doc.published)}).`,
      result: 'success',
    });
    const anomalyUpdate = detectUnusualProductMutation({
      existingProduct: existingDoc,
      nextProduct: verify.doc,
    });
    if (anomalyUpdate.suspicious) {
      void defaultSecurityMonitoring.raiseAlert({
        triggerType: 'unusual_price_or_stock_change',
        severity: 'high',
        actorUid: caller.uid,
        actorEmail: caller.email,
        targetPath: `products/${productId}`,
        summary: `Unusual price/stock change on product ${String(verify.doc.code || productId)}: ${anomalyUpdate.reasons.join(' ')}`,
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

  if (!firebaseConfig.projectId) {
    res.status(500).json({
      success: false,
      error: 'Firebase projectId is not configured.',
      code: 'FIREBASE_CONFIG_MISSING',
    });
    return;
  }

  try {
    const { baseUrl } = getFirestoreBaseUrl();
    const url = `${baseUrl}/documents/products/${encodeURIComponent(productId)}`;
    const delResp = await fetch(url, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${caller.idToken}`,
      },
    });

    if (delResp.status === 404) {
      res.status(404).json({
        success: false,
        error: 'Product document not found.',
        code: 'PRODUCT_NOT_FOUND',
      });
      return;
    }

    if (!delResp.ok) {
      const rawText = await delResp.text();
      const detail = parseFirestoreRestError(rawText, delResp.status);
      console.error('[PRODUCT_SAVE_ERROR]', JSON.stringify({ action: 'delete', productId, status: delResp.status, detail }));
      res.status(delResp.status >= 400 ? delResp.status : 500).json({
        success: false,
        error:
          delResp.status === 403
            ? 'Permission denied while deleting product.'
            : 'Unable to delete product right now.',
        code: delResp.status === 403 ? 'PERMISSION_DENIED' : 'FIRESTORE_DELETE_REJECTED',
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
  const { baseUrl, dbPath, projectId, dbId } = getFirestoreBaseUrl();
  res.json({
    success: true,
    target: {
      projectId,
      databaseId: dbId,
      dbPath,
      restBaseUrl: baseUrl,
      productCollectionPath: `${dbPath}/documents/products`,
    },
    tokenClaims: toSafeTokenDiagnostics(caller),
    recentFailures: recentWriteDiagnostics,
  });
}
