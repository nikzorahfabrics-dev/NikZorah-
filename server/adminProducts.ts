import crypto from 'crypto';
import type { Request, Response } from 'express';
import {
  authenticateProductAdmin,
  fromFirestoreValue,
  getFirestoreTargetConfig,
  getOptionalServerFirestoreAccessToken,
  hasConfiguredServerServiceAccount,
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
  serviceAccountConfigured: boolean;
  serviceAccountError?: string;
  fallbackEligible: boolean;
  hint: string;
}

function getFirestoreBaseUrl(): {
  valid: boolean;
  configError?: string;
  baseUrl: string;
  dbPath: string;
  projectId: string;
  dbId: string;
} {
  const target = getFirestoreTargetConfig();
  return {
    valid: target.valid,
    configError: target.configError,
    baseUrl: target.restBaseUrl,
    dbPath: target.dbPath,
    projectId: target.projectId,
    dbId: target.databaseId,
  };
}

function buildAdminFirestoreFailurePayload(params: {
  stage: ProductFirestoreErrorDetails['stage'];
  actionVerb: 'reading' | 'saving' | 'updating' | 'approving' | 'publishing' | 'deleting' | 'verifying';
  httpStatus: number;
  rawResponseText: string;
  projectId: string;
  databaseId: string;
  docPath: string;
  caller: VerifiedFirebaseUser;
  serviceAccountConfigured: boolean;
  serviceAccountError?: string;
}): {
  status: number;
  code: string;
  error: string;
  errorDetails: ProductFirestoreErrorDetails;
  firestoreError: { httpStatus: number; status?: string; message: string };
} {
  const detailed = parseFirestoreDetailedError(params.rawResponseText, params.httpStatus);
  const adminRole =
    params.caller.adminRole || (params.caller.isMainAdmin ? 'main_admin' : 'secondary_admin');
  const httpStatus = params.httpStatus >= 400 ? params.httpStatus : 500;
  const fallbackEligible = httpStatus === 403 || httpStatus >= 500;

  let hint = '';
  if (httpStatus === 403) {
    if (params.serviceAccountError) {
      hint = `Server service-account fallback also failed (${params.serviceAccountError}).`;
    } else if (adminRole === 'secondary_admin') {
      hint = `Ensure Secondary Admin "${params.caller.email}" is added to adminConfig/registry or deploy updated firestore.rules and configure FIREBASE_SERVICE_ACCOUNT_JSON.`;
    } else {
      hint = `Ensure updated firestore.rules are deployed to database "${params.databaseId}" (project "${params.projectId}") and App Check / token issuer match, or configure FIREBASE_SERVICE_ACCOUNT_JSON on the server.`;
    }
  } else {
    hint = `Check Firestore target (${params.projectId} / ${params.databaseId}) and retry saving.`;
  }

  const code =
    httpStatus === 403
      ? 'PERMISSION_DENIED'
      : params.stage === 'preread'
      ? 'FIRESTORE_PREREAD_FAILED'
      : params.stage === 'get'
      ? 'FIRESTORE_READ_FAILED'
      : params.stage === 'delete'
      ? 'FIRESTORE_DELETE_REJECTED'
      : 'FIRESTORE_WRITE_REJECTED';

  const statusTag = detailed.status ? ` ${detailed.status}` : '';
  const summaryMessage =
    httpStatus === 403
      ? `Permission denied while ${params.actionVerb} product (Firestore HTTP ${httpStatus}${statusTag} on ${params.docPath} in DB "${params.databaseId}" for ${params.caller.email}: ${detailed.message}). ${hint}`
      : `Firestore failed while ${params.actionVerb} product (HTTP ${httpStatus}${statusTag}: ${detailed.message}). ${hint}`;

  return {
    status: httpStatus,
    code,
    error: summaryMessage,
    firestoreError: detailed,
    errorDetails: {
      stage: params.stage,
      httpStatus,
      ...(detailed.status ? { firestoreStatus: detailed.status } : {}),
      firestoreMessage: detailed.message,
      projectId: params.projectId,
      databaseId: params.databaseId,
      docPath: params.docPath,
      actorEmail: params.caller.email,
      actorUid: params.caller.uid,
      emailVerified: params.caller.emailVerified,
      adminRole,
      serviceAccountConfigured: params.serviceAccountConfigured,
      ...(params.serviceAccountError ? { serviceAccountError: params.serviceAccountError } : {}),
      fallbackEligible,
      hint,
    },
  };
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
  authToken: string,
  options?: { allowServiceAccountFallback?: boolean }
): Promise<{
  ok: boolean;
  status: number;
  doc: Record<string, unknown> | null;
  rawFields?: Record<string, unknown>;
  rawText?: string;
  error?: string;
  authTokenUsed: string;
  usedServiceAccount: boolean;
  serviceAccountConfigured: boolean;
  serviceAccountError?: string;
}> {
  const target = getFirestoreBaseUrl();
  if (!target.valid) {
    return {
      ok: false,
      status: 500,
      doc: null,
      error: target.configError || 'Firebase projectId is not configured.',
      authTokenUsed: authToken,
      usedServiceAccount: false,
      serviceAccountConfigured: hasConfiguredServerServiceAccount(),
    };
  }
  const url = `${target.baseUrl}/documents/products/${encodeURIComponent(productId)}`;
  let resp = await fetch(url, {
    headers: { Authorization: `Bearer ${authToken}` },
  });
  let tokenUsed = authToken;
  let usedServiceAccount = false;
  let serviceAccountConfigured = hasConfiguredServerServiceAccount();
  let serviceAccountError: string | undefined;

  if (resp.status === 403 && options?.allowServiceAccountFallback) {
    const sa = await getOptionalServerFirestoreAccessToken();
    serviceAccountConfigured = sa.configured;
    serviceAccountError = sa.error;
    if (sa.token) {
      tokenUsed = sa.token;
      usedServiceAccount = true;
      resp = await fetch(url, {
        headers: { Authorization: `Bearer ${sa.token}` },
      });
    }
  }

  if (resp.status === 404) {
    return {
      ok: false,
      status: 404,
      doc: null,
      error: 'Product document not found.',
      authTokenUsed: tokenUsed,
      usedServiceAccount,
      serviceAccountConfigured,
      serviceAccountError,
    };
  }
  const text = await resp.text();
  if (!resp.ok) {
    return {
      ok: false,
      status: resp.status,
      doc: null,
      rawText: text,
      error: parseFirestoreRestError(text, resp.status),
      authTokenUsed: tokenUsed,
      usedServiceAccount,
      serviceAccountConfigured,
      serviceAccountError,
    };
  }
  const parsed = JSON.parse(text) as { name?: string; fields?: Record<string, unknown> };
  return {
    ok: true,
    status: 200,
    doc: parseFirestoreDoc(parsed),
    rawFields: parsed.fields || {},
    authTokenUsed: tokenUsed,
    usedServiceAccount,
    serviceAccountConfigured,
    serviceAccountError,
  };
}

async function commitFirestoreWriteWithAdminFallback(params: {
  commitEndpoint: string;
  bodyJson: string;
  callerToken: string;
}): Promise<{
  ok: boolean;
  status: number;
  rawText: string;
  authTokenUsed: string;
  usedServiceAccount: boolean;
  serviceAccountConfigured: boolean;
  serviceAccountError?: string;
}> {
  let resp = await fetch(params.commitEndpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.callerToken}`,
      'Content-Type': 'application/json',
    },
    body: params.bodyJson,
  });
  let rawText = await resp.text();
  let tokenUsed = params.callerToken;
  let usedServiceAccount = false;
  let serviceAccountConfigured = hasConfiguredServerServiceAccount();
  let serviceAccountError: string | undefined;

  if (resp.status === 403) {
    const sa = await getOptionalServerFirestoreAccessToken();
    serviceAccountConfigured = sa.configured;
    serviceAccountError = sa.error;
    if (sa.token) {
      tokenUsed = sa.token;
      usedServiceAccount = true;
      resp = await fetch(params.commitEndpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${sa.token}`,
          'Content-Type': 'application/json',
        },
        body: params.bodyJson,
      });
      rawText = await resp.text();
    }
  }

  return {
    ok: resp.ok,
    status: resp.status,
    rawText,
    authTokenUsed: tokenUsed,
    usedServiceAccount,
    serviceAccountConfigured,
    serviceAccountError,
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

  const target = getFirestoreBaseUrl();
  if (!target.valid) {
    res.status(500).json({
      success: false,
      error: target.configError || 'Firebase configuration invalid on the server.',
      code: 'FIREBASE_CONFIG_INVALID',
    });
    return;
  }

  try {
    const result = await fetchProductDocFromFirestore(productId, caller.idToken, {
      allowServiceAccountFallback: true,
    });
    if (!result.ok || !result.doc) {
      if (result.status === 404) {
        res.status(404).json({ success: false, error: 'Product not found.', code: 'PRODUCT_NOT_FOUND' });
        return;
      }
      const failure = buildAdminFirestoreFailurePayload({
        stage: 'get',
        actionVerb: 'reading',
        httpStatus: result.status,
        rawResponseText: result.rawText || result.error || '',
        projectId: target.projectId,
        databaseId: target.dbId,
        docPath: `products/${productId}`,
        caller,
        serviceAccountConfigured: result.serviceAccountConfigured,
        serviceAccountError: result.serviceAccountError,
      });
      res.status(failure.status).json({
        success: false,
        error: failure.error,
        code: failure.code,
        errorDetails: failure.errorDetails,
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

  const target = getFirestoreBaseUrl();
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
    const { baseUrl, dbPath, projectId, dbId } = target;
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
    const commitBodyJson = JSON.stringify({
      writes: [
        {
          update: { name: docName, fields },
          currentDocument: { exists: false },
          updateTransforms,
        },
      ],
    });

    const commitOutcome = await commitFirestoreWriteWithAdminFallback({
      commitEndpoint,
      bodyJson: commitBodyJson,
      callerToken: caller.idToken,
    });

    if (!commitOutcome.ok) {
      const diagnostics = toSafeTokenDiagnostics(caller);
      const failure = buildAdminFirestoreFailurePayload({
        stage: 'commit',
        actionVerb: 'saving',
        httpStatus: commitOutcome.status,
        rawResponseText: commitOutcome.rawText,
        projectId,
        databaseId: dbId,
        docPath: `products/${newProductId}`,
        caller,
        serviceAccountConfigured: commitOutcome.serviceAccountConfigured,
        serviceAccountError: commitOutcome.serviceAccountError,
      });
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
        firestoreError: failure.firestoreError,
        tokenClaims: diagnostics,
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

    if (commitOutcome.usedServiceAccount) {
      console.info(
        '[PRODUCT_SAVE] SERVICE_ACCOUNT_FALLBACK_USED',
        JSON.stringify({ action: 'create', productId: newProductId, actorEmail: caller.email })
      );
    }

    // Read-after-write verification using whichever verified auth token succeeded
    const verify = await fetchProductDocFromFirestore(newProductId, commitOutcome.authTokenUsed, {
      allowServiceAccountFallback: true,
    });
    if (!verify.ok || !verify.doc) {
      console.error(
        '[PRODUCT_SAVE_ERROR]',
        JSON.stringify({ action: 'create_verify', productId: newProductId, detail: verify.error })
      );
      res.status(500).json({
        success: false,
        error: `Product write succeeded but read-back verification failed: ${verify.error || 'Unknown read error.'}`,
        code: 'READ_AFTER_WRITE_FAILED',
        errorDetails: {
          stage: 'read_back',
          httpStatus: verify.status || 500,
          firestoreMessage: verify.error || 'Product write did not verify on read-back.',
          projectId,
          databaseId: dbId,
          docPath: `products/${newProductId}`,
          actorEmail: caller.email,
          actorUid: caller.uid,
          emailVerified: caller.emailVerified,
          adminRole: caller.adminRole || (caller.isMainAdmin ? 'main_admin' : 'secondary_admin'),
          serviceAccountConfigured: verify.serviceAccountConfigured,
          fallbackEligible: false,
          hint: 'Product document may have been written; check Firestore console or retry refresh.',
        },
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

  const target = getFirestoreBaseUrl();
  if (!target.valid) {
    res.status(500).json({
      success: false,
      error: target.configError || 'Firebase projectId is not configured on the server.',
      code: target.projectId ? 'FIREBASE_CONFIG_INVALID' : 'FIREBASE_CONFIG_MISSING',
    });
    return;
  }

  try {
    const existingRead = await fetchProductDocFromFirestore(productId, caller.idToken, {
      allowServiceAccountFallback: true,
    });
    if (!existingRead.ok || !existingRead.doc) {
      if (existingRead.status === 404) {
        res.status(404).json({
          success: false,
          error: 'Product not found.',
          code: 'PRODUCT_NOT_FOUND',
        });
        return;
      }
      const actionVerb =
        action === 'publish' ? 'publishing' : action === 'approve' ? 'approving' : 'updating';
      const failure = buildAdminFirestoreFailurePayload({
        stage: 'preread',
        actionVerb,
        httpStatus: existingRead.status,
        rawResponseText: existingRead.rawText || existingRead.error || '',
        projectId: target.projectId,
        databaseId: target.dbId,
        docPath: `products/${productId}`,
        caller,
        serviceAccountConfigured: existingRead.serviceAccountConfigured,
        serviceAccountError: existingRead.serviceAccountError,
      });
      const diagnostics = toSafeTokenDiagnostics(caller);
      console.error(
        '[PRODUCT_SAVE_ERROR]',
        JSON.stringify({
          action,
          productId,
          status: failure.status,
          code: failure.code,
          errorDetails: failure.errorDetails,
          diagnostics,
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

    const { baseUrl, dbPath, projectId, dbId } = target;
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
    const commitBodyJson = JSON.stringify({
      writes: [
        {
          update: { name: docName, fields },
          currentDocument: { exists: true },
          updateMask: { fieldPaths: uniqueMaskPaths },
          updateTransforms,
        },
      ],
    });

    const commitOutcome = await commitFirestoreWriteWithAdminFallback({
      commitEndpoint,
      bodyJson: commitBodyJson,
      callerToken: existingRead.authTokenUsed,
    });

    if (!commitOutcome.ok) {
      const diagnostics = toSafeTokenDiagnostics(caller);
      const actionVerb =
        action === 'publish' ? 'publishing' : action === 'approve' ? 'approving' : 'updating';
      const failure = buildAdminFirestoreFailurePayload({
        stage: 'commit',
        actionVerb,
        httpStatus: commitOutcome.status,
        rawResponseText: commitOutcome.rawText,
        projectId,
        databaseId: dbId,
        docPath: `products/${productId}`,
        caller,
        serviceAccountConfigured: commitOutcome.serviceAccountConfigured,
        serviceAccountError: commitOutcome.serviceAccountError,
      });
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
        firestoreError: failure.firestoreError,
        tokenClaims: diagnostics,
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

    if (commitOutcome.usedServiceAccount) {
      console.info(
        '[PRODUCT_SAVE] SERVICE_ACCOUNT_FALLBACK_USED',
        JSON.stringify({ action, productId, actorEmail: caller.email })
      );
    }

    const verify = await fetchProductDocFromFirestore(productId, commitOutcome.authTokenUsed, {
      allowServiceAccountFallback: true,
    });
    if (!verify.ok || !verify.doc) {
      console.error(
        '[PRODUCT_SAVE_ERROR]',
        JSON.stringify({ action: `${action}_verify`, productId, detail: verify.error })
      );
      res.status(500).json({
        success: false,
        error: `Product update succeeded but read-back verification failed: ${verify.error || 'Unknown read error.'}`,
        code: 'READ_AFTER_WRITE_FAILED',
        errorDetails: {
          stage: 'read_back',
          httpStatus: verify.status || 500,
          firestoreMessage: verify.error || 'Product update did not verify on read-back.',
          projectId,
          databaseId: dbId,
          docPath: `products/${productId}`,
          actorEmail: caller.email,
          actorUid: caller.uid,
          emailVerified: caller.emailVerified,
          adminRole: caller.adminRole || (caller.isMainAdmin ? 'main_admin' : 'secondary_admin'),
          serviceAccountConfigured: verify.serviceAccountConfigured,
          fallbackEligible: false,
          hint: 'Product document may have been updated; refresh catalog to verify.',
        },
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

  const target = getFirestoreBaseUrl();
  if (!target.valid) {
    res.status(500).json({
      success: false,
      error: target.configError || 'Firebase projectId is not configured.',
      code: target.projectId ? 'FIREBASE_CONFIG_INVALID' : 'FIREBASE_CONFIG_MISSING',
    });
    return;
  }

  try {
    const url = `${target.baseUrl}/documents/products/${encodeURIComponent(productId)}`;
    let delResp = await fetch(url, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${caller.idToken}`,
      },
    });
    let serviceAccountConfigured = hasConfiguredServerServiceAccount();
    let serviceAccountError: string | undefined;

    if (delResp.status === 403) {
      const sa = await getOptionalServerFirestoreAccessToken();
      serviceAccountConfigured = sa.configured;
      serviceAccountError = sa.error;
      if (sa.token) {
        delResp = await fetch(url, {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${sa.token}`,
          },
        });
      }
    }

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
      const failure = buildAdminFirestoreFailurePayload({
        stage: 'delete',
        actionVerb: 'deleting',
        httpStatus: delResp.status,
        rawResponseText: rawText,
        projectId: target.projectId,
        databaseId: target.dbId,
        docPath: `products/${productId}`,
        caller,
        serviceAccountConfigured,
        serviceAccountError,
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
  const target = getFirestoreBaseUrl();
  res.json({
    success: true,
    target: {
      valid: target.valid,
      projectId: target.projectId,
      databaseId: target.dbId,
      dbPath: target.dbPath,
      restBaseUrl: target.baseUrl,
      productCollectionPath: target.dbPath ? `${target.dbPath}/documents/products` : '',
      serviceAccountConfigured: hasConfiguredServerServiceAccount(),
      ...(target.configError ? { configError: target.configError } : {}),
    },
    tokenClaims: toSafeTokenDiagnostics(caller),
    recentFailures: recentWriteDiagnostics,
  });
}
