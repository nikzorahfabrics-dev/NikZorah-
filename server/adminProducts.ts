import crypto from 'crypto';
import type { Request, Response } from 'express';
import {
  authenticateProductAdmin,
  firebaseConfig,
  fromFirestoreValue,
  toFirestoreValue,
  type VerifiedFirebaseUser,
} from './aiProductAssistant.js';
import { isAuthorizedAdminEmail } from '../shared/businessPolicy.js';

const PRODUCT_ALLOWED_FIELDS = new Set([
  'code', 'nameEn', 'nameUr', 'title', 'brand', 'collectionName', 'productType', 'tags', 'features',
  'shortDescriptionEn', 'shortDescriptionUr', 'short_description', 'descriptionEn', 'descriptionUr', 'full_description',
  'marketingDescriptionEn', 'marketingDescriptionUr', 'marketing_description',
  'categorySlug', 'subcategorySlug', 'collectionSlug',
  'fabric', 'shirtFabric', 'dupattaFabric', 'trouserFabric', 'fabricQuality', 'fabricDetails', 'fabricMeasurements',
  'embroidery', 'neckDesign', 'embroideryDetails', 'sleevesDetails', 'frontDesign', 'backDesign', 'dupattaDesign', 'trouserDesign',
  'printDetails', 'pieceType', 'season', 'printType',
  'shirtDetails', 'trouserDetails', 'dupattaDetails', 'length', 'components', 'careInstructions',
  'watchBrand', 'watchModel', 'watchGender', 'watchType', 'movementType', 'displayType',
  'strapMaterial', 'dialColor', 'caseMaterial', 'waterResistance', 'warranty',
  'retailPrice', 'originalPrice', 'salePrice', 'flashSaleStart', 'flashSaleEnd',
  'stockQuantity', 'lowStockThreshold', 'isPreOrder', 'expectedAvailability',
  'images', 'organizedImages', 'mediaMetadata', 'videoUrl', 'productVideos',
  'view360Frames', 'colors', 'variants',
  'originalSupplierDetails', 'aiVisualAnalysis', 'aiGeneratedDescriptions',
  'approvalStatus', 'approvedBy', 'approvedAt', 'createdBy',
  'salesCount', 'viewsCount', 'featured', 'isNewArrival',
  'published', 'seoTitle', 'seoDescription', 'seo', 'createdAt', 'updatedAt',
]);

const STRING_LIMITS: Array<[string, number]> = [
  ['code', 40],
  ['nameUr', 160],
  ['brand', 120],
  ['collectionName', 120],
  ['productType', 120],
  ['shortDescriptionEn', 600],
  ['shortDescriptionUr', 600],
  ['descriptionEn', 3500],
  ['descriptionUr', 3500],
  ['marketingDescriptionEn', 2500],
  ['marketingDescriptionUr', 2500],
  ['categorySlug', 80],
  ['subcategorySlug', 80],
  ['collectionSlug', 80],
  ['expectedAvailability', 160],
  ['flashSaleStart', 40],
  ['flashSaleEnd', 40],
  ['videoUrl', 512],
  ['originalSupplierDetails', 5000],
  ['approvedBy', 128],
  ['approvedAt', 40],
  ['createdBy', 128],
  ['seoTitle', 120],
  ['seoDescription', 320],
];

const NUM_FIELDS = [
  'retailPrice',
  'originalPrice',
  'salePrice',
  'stockQuantity',
  'lowStockThreshold',
  'salesCount',
  'viewsCount',
];
const BOOL_FIELDS = ['published', 'isPreOrder', 'featured', 'isNewArrival'];
const MAP_FIELDS = [
  'title',
  'short_description',
  'full_description',
  'marketing_description',
  'aiVisualAnalysis',
  'aiGeneratedDescriptions',
  'seo',
];

const LIST_RULES: Array<[string, number, 'string' | 'map']> = [
  ['tags', 24, 'string'],
  ['features', 24, 'string'],
  ['images', 12, 'string'],
  ['organizedImages', 12, 'map'],
  ['mediaMetadata', 16, 'map'],
  ['productVideos', 4, 'string'],
  ['view360Frames', 36, 'string'],
  ['colors', 16, 'string'],
  ['variants', 24, 'string'],
];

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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function sanitizeJsonValue(value: unknown): unknown {
  if (value === undefined || value === null || typeof value === 'function' || typeof value === 'symbol') {
    return undefined;
  }
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (const item of value) {
      const cleaned = sanitizeJsonValue(item);
      if (cleaned !== undefined) out.push(cleaned);
    }
    return out;
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      const cleaned = sanitizeJsonValue(v);
      if (cleaned !== undefined) out[k] = cleaned;
    }
    return out;
  }
  return undefined;
}

export function sanitizeProductPayload(raw: Record<string, unknown>): Record<string, unknown> {
  const cleaned = sanitizeJsonValue(raw);
  const obj = isPlainObject(cleaned) ? cleaned : {};

  // Normalize friendly input aliases (title -> nameEn/title map, description -> descriptionEn)
  if (typeof obj.title === 'string' && obj.title.trim()) {
    const trimmedTitle = obj.title.trim();
    if (!obj.nameEn) obj.nameEn = trimmedTitle;
    obj.title = {
      en: trimmedTitle,
      ur: typeof obj.nameUr === 'string' ? obj.nameUr.trim() : '',
    };
  }
  if (typeof obj.description === 'string' && obj.description.trim()) {
    if (!obj.descriptionEn) obj.descriptionEn = obj.description.trim();
    delete obj.description;
  }
  if (typeof obj.shortDescription === 'string' && obj.shortDescription.trim()) {
    if (!obj.shortDescriptionEn) obj.shortDescriptionEn = obj.shortDescription.trim();
    delete obj.shortDescription;
  }
  if (typeof obj.price === 'number' && Number.isFinite(obj.price) && obj.retailPrice === undefined) {
    obj.retailPrice = obj.price;
    delete obj.price;
  }
  if (typeof obj.stock === 'number' && Number.isFinite(obj.stock) && obj.stockQuantity === undefined) {
    obj.stockQuantity = obj.stock;
    delete obj.stock;
  }
  if (typeof obj.imageUrl === 'string' && obj.imageUrl.trim()) {
    if (!obj.images || !Array.isArray(obj.images) || obj.images.length === 0) {
      obj.images = [obj.imageUrl.trim()];
    }
    delete obj.imageUrl;
  }
  // Do not automatically override published to false if omitted in a partial update patch

  // Strip any legacy wholesale/reseller pricing fields and timestamps injected by client
  delete obj.wholesalePrice;
  delete obj.resellerPrice;
  delete obj.createdAt;
  delete obj.updatedAt;
  return obj;
}

export interface ValidationOutcome {
  valid: boolean;
  code?: string;
  failedField?: string;
  message?: string;
}

export function validateProductPayload(
  data: Record<string, unknown>,
  requireAllRequiredFields: boolean
): ValidationOutcome {
  for (const key of Object.keys(data)) {
    if (!PRODUCT_ALLOWED_FIELDS.has(key)) {
      return {
        valid: false,
        code: 'INVALID_PRODUCT_FIELD',
        failedField: key,
        message: `[invalid-product-payload] Field "${key}" is not allowed in Firestore product documents.`,
      };
    }
  }

  if (requireAllRequiredFields) {
    const required = ['nameEn', 'published'];
    for (const reqKey of required) {
      if (!(reqKey in data) || data[reqKey] === undefined || data[reqKey] === null) {
        return {
          valid: false,
          code: 'MISSING_REQUIRED_FIELD',
          failedField: reqKey,
          message: `[missing-required-field] Required field "${reqKey}" is missing.`,
        };
      }
    }
  }

  if ('nameEn' in data) {
    if (typeof data.nameEn !== 'string' || data.nameEn.trim().length < 2 || data.nameEn.trim().length > 160) {
      return {
        valid: false,
        code: 'INVALID_PRODUCT_FIELD',
        failedField: 'nameEn',
        message: '[invalid-product-payload] Product Title must be between 2 and 160 characters.',
      };
    }
  }

  for (const [field, maxLen] of STRING_LIMITS) {
    if (field in data) {
      const val = data[field];
      if (typeof val !== 'string' || val.length > maxLen) {
        return {
          valid: false,
          code: 'INVALID_PRODUCT_FIELD',
          failedField: field,
          message: `[invalid-product-payload] Field "${field}" must be a string <= ${maxLen} characters.`,
        };
      }
    }
  }

  for (const field of NUM_FIELDS) {
    if (field in data) {
      const val = data[field];
      if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
        return {
          valid: false,
          code: 'INVALID_PRODUCT_FIELD',
          failedField: field,
          message: `[invalid-product-payload] Field "${field}" must be a non-negative number.`,
        };
      }
    }
  }

  for (const field of BOOL_FIELDS) {
    if (field in data && typeof data[field] !== 'boolean') {
      return {
        valid: false,
        code: 'INVALID_PRODUCT_FIELD',
        failedField: field,
        message: `[invalid-product-payload] Field "${field}" must be a boolean.`,
      };
    }
  }

  if ('approvalStatus' in data && data.approvalStatus !== 'draft' && data.approvalStatus !== 'approved') {
    return {
      valid: false,
      code: 'INVALID_PRODUCT_FIELD',
      failedField: 'approvalStatus',
      message: '[invalid-product-payload] Field "approvalStatus" must be "draft" or "approved".',
    };
  }

  for (const field of MAP_FIELDS) {
    if (field in data && !isPlainObject(data[field])) {
      return {
        valid: false,
        code: 'INVALID_PRODUCT_FIELD',
        failedField: field,
        message: `[invalid-product-payload] Field "${field}" must be an object map.`,
      };
    }
  }

  for (const [field, maxSize, itemKind] of LIST_RULES) {
    if (field in data) {
      const val = data[field];
      if (!Array.isArray(val) || val.length > maxSize) {
        return {
          valid: false,
          code: 'INVALID_PRODUCT_FIELD',
          failedField: field,
          message: `[invalid-product-payload] Field "${field}" must be a list of at most ${maxSize} items.`,
        };
      }
      if (val.length > 0) {
        const firstOk = itemKind === 'string' ? typeof val[0] === 'string' : isPlainObject(val[0]);
        if (!firstOk) {
          return {
            valid: false,
            code: 'INVALID_PRODUCT_FIELD',
            failedField: field,
            message: `[invalid-product-payload] Items in "${field}" must match ${itemKind}.`,
          };
        }
      }
    }
  }

  return { valid: true };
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

function getFirestoreBaseUrl(): { baseUrl: string; dbPath: string } {
  const projectId = firebaseConfig.projectId;
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const dbPath = `projects/${projectId}/databases/${dbId}`;
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(dbId)}`;
  return { baseUrl, dbPath };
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
    return { ok: false, status: resp.status, doc: null, error: text.slice(0, 400) };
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
      JSON.stringify({ ok: false, status: authResult.status, code: authResult.code })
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
    JSON.stringify({ ok: true, uid: caller.uid, email: caller.email, emailVerified: caller.emailVerified })
  );
  console.info(
    '[PRODUCT_SAVE] RBAC_CHECK',
    JSON.stringify({
      ok: true,
      uid: caller.uid,
      isBootstrappedAdmin: isAuthorizedAdminEmail(caller.email),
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
        error: result.error || 'Product not found.',
        code: result.status === 404 ? 'PRODUCT_NOT_FOUND' : 'FIRESTORE_READ_FAILED',
      });
      return;
    }
    res.json({ success: true, id: productId, product: result.doc });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[PRODUCT_SAVE_ERROR]', JSON.stringify({ action: 'get', productId, error: msg }));
    res.status(500).json({ success: false, error: msg, code: 'FIRESTORE_READ_ERROR' });
  }
}

export async function handleCreateAdminProduct(req: Request, res: Response): Promise<void> {
  pruneIdempotencyCache();
  const idempotencyKey =
    String(req.headers['x-idempotency-key'] || (req.body as { idempotencyKey?: string })?.idempotencyKey || '').trim();

  if (idempotencyKey && idempotencyCache.has(idempotencyKey)) {
    const cached = idempotencyCache.get(idempotencyKey)!;
    res.status(cached.status).json(cached.body);
    return;
  }

  const caller = await authenticateAndLog(req, res, 'create');
  if (!caller) return;

  try {
    const rawBody = isPlainObject(req.body) ? req.body : {};
    const productRaw = isPlainObject(rawBody.product) ? rawBody.product : rawBody;
    const cleanPayload = sanitizeProductPayload(productRaw);
    if (cleanPayload.published === undefined) {
      cleanPayload.published = false;
    }

    if (!cleanPayload.createdBy) {
      cleanPayload.createdBy = caller.uid;
    }
    if (cleanPayload.salesCount === undefined) cleanPayload.salesCount = 0;
    if (cleanPayload.viewsCount === undefined) cleanPayload.viewsCount = 0;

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
    const { baseUrl, dbPath } = getFirestoreBaseUrl();
    const docName = `${dbPath}/documents/products/${newProductId}`;
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(cleanPayload)) {
      fields[k] = toFirestoreValue(v);
    }

    console.info(
      '[PRODUCT_SAVE] FIRESTORE_WRITE',
      JSON.stringify({ action: 'create', productId: newProductId, fieldCount: Object.keys(fields).length })
    );

    const commitResp = await fetch(`${baseUrl}/documents:commit`, {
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
            updateTransforms: [
              { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
              { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
            ],
          },
        ],
      }),
    });

    const commitText = await commitResp.text();
    if (!commitResp.ok) {
      const detail = parseFirestoreRestError(commitText, commitResp.status);
      console.error(
        '[PRODUCT_SAVE_ERROR]',
        JSON.stringify({ action: 'create', productId: newProductId, status: commitResp.status, detail })
      );
      res.status(commitResp.status >= 400 ? commitResp.status : 500).json({
        success: false,
        error: `Firestore rejected product save (HTTP ${commitResp.status}): ${detail}`,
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

    if (idempotencyKey) {
      idempotencyCache.set(idempotencyKey, { createdAt: Date.now(), status: 201, body: responseBody });
    }

    console.info(
      '[PRODUCT_SAVE] SUCCESS',
      JSON.stringify({ action: 'create', productId: newProductId, code: verify.doc.code })
    );
    res.status(201).json(responseBody);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[PRODUCT_SAVE_ERROR]', JSON.stringify({ action: 'create', error: msg }));
    res.status(500).json({ success: false, error: msg, code: 'PRODUCT_CREATE_FAILED' });
  }
}

async function performProductUpdate(
  req: Request,
  res: Response,
  action: 'update' | 'approve' | 'publish',
  patchOverrides?: Record<string, unknown>
): Promise<void> {
  const productId = String(req.params.id || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(productId)) {
    res.status(400).json({ success: false, error: 'Invalid product ID.', code: 'INVALID_PRODUCT_ID' });
    return;
  }

  pruneIdempotencyCache();
  const idempotencyKey =
    String(req.headers['x-idempotency-key'] || (req.body as { idempotencyKey?: string })?.idempotencyKey || '').trim();
  if (idempotencyKey && idempotencyCache.has(idempotencyKey)) {
    const cached = idempotencyCache.get(idempotencyKey)!;
    res.status(cached.status).json(cached.body);
    return;
  }

  const caller = await authenticateAndLog(req, res, action, productId);
  if (!caller) return;

  try {
    const existingRead = await fetchProductDocFromFirestore(productId, caller.idToken);
    if (!existingRead.ok || !existingRead.doc) {
      console.error(
        '[PRODUCT_SAVE_ERROR]',
        JSON.stringify({ action, productId, status: existingRead.status, detail: existingRead.error })
      );
      res.status(existingRead.status).json({
        success: false,
        error: existingRead.error || 'Product not found.',
        code: existingRead.status === 404 ? 'PRODUCT_NOT_FOUND' : 'FIRESTORE_PREREAD_FAILED',
      });
      return;
    }

    const rawBody = isPlainObject(req.body) ? req.body : {};
    const productRaw = isPlainObject(rawBody.product) ? rawBody.product : rawBody;
    const cleanPatch = {
      ...sanitizeProductPayload(productRaw),
      ...(patchOverrides || {}),
    };

    const existingDoc = existingRead.doc;
    const needsCreatedAtBackfill = !existingRead.rawFields?.createdAt || !('timestampValue' in (existingRead.rawFields.createdAt as Record<string, unknown>));

    const mergedCandidate: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(existingDoc)) {
      if (k !== 'id' && k !== 'createdAt' && k !== 'updatedAt' && PRODUCT_ALLOWED_FIELDS.has(k) && v !== null) {
        mergedCandidate[k] = v;
      }
    }
    Object.assign(mergedCandidate, cleanPatch);

    const validation = validateProductPayload(mergedCandidate, true);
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

    // Build complete valid field map so legacy disallowed keys or null values get replaced cleanly
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(mergedCandidate)) {
      fields[k] = toFirestoreValue(v);
    }

    const updateMaskPaths = Object.keys(mergedCandidate);
    const updateTransforms: Array<{ fieldPath: string; setToServerValue: string }> = [
      { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
    ];
    if (needsCreatedAtBackfill) {
      updateTransforms.push({ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' });
    } else if (existingRead.rawFields?.createdAt) {
      fields.createdAt = existingRead.rawFields.createdAt;
      updateMaskPaths.push('createdAt');
    }

    // Also explicitly strip any legacy disallowed fields from the Firestore doc via updateMask
    for (const existingKey of Object.keys(existingDoc)) {
      if (existingKey !== 'id' && (!PRODUCT_ALLOWED_FIELDS.has(existingKey) || existingDoc[existingKey] === null)) {
        if (!(existingKey in fields)) {
          updateMaskPaths.push(existingKey);
        }
      }
    }

    const { baseUrl, dbPath } = getFirestoreBaseUrl();
    const docName = `${dbPath}/documents/products/${productId}`;

    console.info(
      '[PRODUCT_SAVE] FIRESTORE_WRITE',
      JSON.stringify({ action, productId, updateFieldCount: updateMaskPaths.length })
    );

    const commitResp = await fetch(`${baseUrl}/documents:commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${caller.idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        writes: [
          {
            update: { name: docName, fields },
            updateMask: { fieldPaths: Array.from(new Set(updateMaskPaths)) },
            updateTransforms,
          },
        ],
      }),
    });

    const commitText = await commitResp.text();
    if (!commitResp.ok) {
      const detail = parseFirestoreRestError(commitText, commitResp.status);
      console.error(
        '[PRODUCT_SAVE_ERROR]',
        JSON.stringify({ action, productId, status: commitResp.status, detail })
      );
      res.status(commitResp.status >= 400 ? commitResp.status : 500).json({
        success: false,
        error: `Firestore rejected product update (HTTP ${commitResp.status}): ${detail}`,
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

    if (idempotencyKey) {
      idempotencyCache.set(idempotencyKey, { createdAt: Date.now(), status: 200, body: responseBody });
    }

    console.info(
      '[PRODUCT_SAVE] SUCCESS',
      JSON.stringify({ action, productId, published: verify.doc.published, approvalStatus: verify.doc.approvalStatus })
    );
    res.json(responseBody);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[PRODUCT_SAVE_ERROR]', JSON.stringify({ action, productId, error: msg }));
    res.status(500).json({ success: false, error: msg, code: 'PRODUCT_UPDATE_FAILED' });
  }
}

export async function handleUpdateAdminProduct(req: Request, res: Response): Promise<void> {
  await performProductUpdate(req, res, 'update');
}

export async function handleApproveAdminProduct(req: Request, res: Response): Promise<void> {
  await performProductUpdate(req, res, 'approve', {
    approvalStatus: 'approved',
    approvedAt: new Date().toISOString(),
  });
}

export async function handlePublishAdminProduct(req: Request, res: Response): Promise<void> {
  const publishFlag =
    typeof (req.body as { published?: unknown })?.published === 'boolean'
      ? Boolean((req.body as { published: boolean }).published)
      : true;
  await performProductUpdate(req, res, 'publish', {
    published: publishFlag,
    ...(publishFlag ? { approvalStatus: 'approved', approvedAt: new Date().toISOString() } : {}),
  });
}

export async function handleDeleteAdminProduct(req: Request, res: Response): Promise<void> {
  const productId = String(req.params.id || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(productId)) {
    res.status(400).json({ success: false, error: 'Invalid product ID.', code: 'INVALID_PRODUCT_ID' });
    return;
  }

  const caller = await authenticateAndLog(req, res, 'delete', productId);
  if (!caller) return;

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
      res.status(delResp.status >= 400 ? delResp.status : 500).json({
        success: false,
        error: `Firestore rejected product deletion (HTTP ${delResp.status}): ${detail}`,
        code: delResp.status === 403 ? 'PERMISSION_DENIED' : 'FIRESTORE_DELETE_REJECTED',
      });
      return;
    }

    console.info('[PRODUCT_SAVE] SUCCESS', JSON.stringify({ action: 'delete', productId, by: caller.email }));
    res.json({ success: true, id: productId });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[PRODUCT_SAVE_ERROR]', JSON.stringify({ action: 'delete', productId, error: msg }));
    res.status(500).json({ success: false, error: msg, code: 'PRODUCT_DELETE_FAILED' });
  }
}
