import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  extractFirebaseErrorCode,
  formatFirestoreErrorMessage,
  getOptionalAppCheckHeader,
  handleFirestoreError,
  OperationType,
} from './firebase';
import { DEFAULT_CATEGORIES } from '../i18n/translations';
import type { CategoryDoc, ProductDoc, SubcategoryDoc } from '../types/nikzorah';
import { RETAIL_ONLY_MODE } from '../../shared/businessPolicy';
import {
  PRODUCT_ALLOWED_FIELDS,
  sanitizeProductPayload,
  validateProductPayload,
  type ProductValidationOutcome,
} from '../../shared/productSchema';

export const PRODUCTS_COLLECTION = 'products';
export const CATEGORIES_COLLECTION = 'categories';
export const SUBCATEGORIES_COLLECTION = 'subcategories';

export interface CatalogSchemaStatus {
  categoriesReady: boolean;
  subcategoriesReady: boolean;
  productsReady: boolean;
  hasCategories: boolean;
  hasSubcategories: boolean;
  hasProducts: boolean;
}

/**
 * Programmatically initializes and verifies the core Firestore collections
 * ('products', 'categories', 'subcategories') using the configured Firestore database.
 * Structural categories and subcategories are seeded when the authorized store owner
 * or product staff signs in; zero fake/dummy products are ever created.
 */
export async function initializeCatalogCollections(options?: {
  force?: boolean;
  allowSeedWrites?: boolean;
}): Promise<CatalogSchemaStatus> {
  const force = Boolean(options?.force);
  const allowSeedWrites = Boolean(options?.allowSeedWrites);

  const [catSnap, subSnap, prodSnap] = await Promise.all([
    getDocs(query(collection(db, CATEGORIES_COLLECTION), limit(1))),
    getDocs(query(collection(db, SUBCATEGORIES_COLLECTION), limit(1))),
    getDocs(query(collection(db, PRODUCTS_COLLECTION), limit(1))),
  ]);

  let hasCategories = !catSnap.empty;
  let hasSubcategories = !subSnap.empty;
  const hasProducts = !prodSnap.empty;

  if (allowSeedWrites && (force || !hasCategories)) {
    try {
      for (const cat of DEFAULT_CATEGORIES) {
        await setDoc(doc(db, CATEGORIES_COLLECTION, cat.slug), {
          slug: cat.slug,
          nameEn: cat.nameEn,
          nameUr: cat.nameUr || '',
          descriptionEn: cat.descriptionEn || '',
          descriptionUr: cat.descriptionUr || '',
          imageUrl: cat.imageUrl || '',
          bannerUrl: cat.bannerUrl || '',
          sortOrder: cat.sortOrder,
          active: cat.active,
          visibleOnHome: cat.visibleOnHome ?? true,
          showWhenEmpty: cat.showWhenEmpty ?? true,
          filterProfile: cat.filterProfile || 'general',
          seoTitle: cat.seoTitle || '',
          seoDescription: cat.seoDescription || '',
          subcategories: cat.subcategories || [],
          updatedAt: serverTimestamp(),
        });
      }
      hasCategories = true;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, CATEGORIES_COLLECTION);
    }
  }

  if (allowSeedWrites && (force || !hasSubcategories)) {
    try {
      for (const cat of DEFAULT_CATEGORIES) {
        for (const sub of cat.subcategories || []) {
          const subDocId = `${cat.slug}__${sub.slug}`;
          await setDoc(doc(db, SUBCATEGORIES_COLLECTION, subDocId), {
            slug: sub.slug,
            categorySlug: cat.slug,
            nameEn: sub.nameEn,
            nameUr: sub.nameUr || '',
            sortOrder: sub.sortOrder || 1,
            active: sub.active,
            updatedAt: serverTimestamp(),
          });
        }
      }
      hasSubcategories = true;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, SUBCATEGORIES_COLLECTION);
    }
  }

  return {
    categoriesReady: true,
    subcategoriesReady: true,
    productsReady: true,
    hasCategories,
    hasSubcategories,
    hasProducts,
  };
}

export function subscribeStorefrontCatalog(handlers: {
  onCategories: (items: CategoryDoc[]) => void;
  onSubcategories: (items: SubcategoryDoc[]) => void;
  onProducts: (items: ProductDoc[]) => void;
  onProductsDone: () => void;
}): Unsubscribe {
  const unsubCats = onSnapshot(
    query(collection(db, CATEGORIES_COLLECTION), where('active', '==', true)),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<CategoryDoc, 'id'>) }))
        .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
      handlers.onCategories(list);
    },
    () => {}
  );

  const unsubSubs = onSnapshot(
    query(collection(db, SUBCATEGORIES_COLLECTION), where('active', '==', true)),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<SubcategoryDoc, 'id'>) }))
        .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
      handlers.onSubcategories(list);
    },
    () => {}
  );

  const unsubProds = onSnapshot(
    query(collection(db, PRODUCTS_COLLECTION), where('published', '==', true)),
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProductDoc, 'id'>) }));
      handlers.onProducts(list);
      handlers.onProductsDone();
    },
    () => handlers.onProductsDone()
  );

  return () => {
    unsubCats();
    unsubSubs();
    unsubProds();
  };
}

export async function saveCategoryWithSubcategories(
  cleanSlug: string,
  categoryPayload: Omit<CategoryDoc, 'id' | 'updatedAt'>
): Promise<void> {
  const boundedSubs = (categoryPayload.subcategories || []).slice(0, 30);
  try {
    await setDoc(doc(db, CATEGORIES_COLLECTION, cleanSlug), {
      ...categoryPayload,
      slug: cleanSlug,
      subcategories: boundedSubs,
      updatedAt: serverTimestamp(),
    });

    for (let i = 0; i < boundedSubs.length; i++) {
      const sub = boundedSubs[i];
      await setDoc(doc(db, SUBCATEGORIES_COLLECTION, `${cleanSlug}__${sub.slug}`), {
        slug: sub.slug,
        categorySlug: cleanSlug,
        nameEn: sub.nameEn,
        nameUr: sub.nameUr || '',
        sortOrder: sub.sortOrder || i + 1,
        active: Boolean(sub.active && categoryPayload.active),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `${CATEGORIES_COLLECTION}/${cleanSlug}`);
  }
}

export function sanitizeFirestoreValue(value: unknown): unknown {
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') {
    return undefined;
  }
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  if (Array.isArray(value)) {
    const cleaned: unknown[] = [];
    for (const item of value) {
      const nextItem = sanitizeFirestoreValue(item);
      if (nextItem !== undefined) {
        cleaned.push(nextItem);
      }
    }
    return cleaned;
  }
  if (value && typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto === Object.prototype || proto === null) {
      if ('_methodName' in value) {
        return value;
      }
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        const cleanedVal = sanitizeFirestoreValue(v);
        if (cleanedVal !== undefined) {
          out[k] = cleanedVal;
        }
      }
      return out;
    }
  }
  return value;
}

export function sanitizeFirestorePayload(
  payload: Record<string, unknown>,
  options?: { mode?: 'create' | 'update' }
): Record<string, unknown> {
  return sanitizeProductPayload(payload, {
    mode: options?.mode || 'update',
    stripTimestamps: true,
    preserveFieldValueSentinels: true,
  });
}

export type ProductRuleValidationResult = ProductValidationOutcome;

export interface SaveInventoryDiagnostics {
  uid?: string | null;
  email?: string | null;
  emailVerified?: boolean;
  isSuperAdmin?: boolean;
  staffRole?: string | null;
  hasProductManagerPermission?: boolean;
}

export function validateProductPayloadForRules(
  data: Record<string, unknown>,
  options?: { requireAllRequiredFields?: boolean; requireProductCategory?: boolean }
): ProductRuleValidationResult {
  return validateProductPayload(data, options);
}

interface BackendProductErrorResponse {
  success?: boolean;
  id?: string;
  error?: string;
  code?: string;
  failedField?: string;
  errorDetails?: {
    stage?: string;
    httpStatus?: number;
    firestoreStatus?: string;
    firestoreMessage?: string;
    projectId?: string;
    databaseId?: string;
    docPath?: string;
    actorEmail?: string;
    actorUid?: string;
    emailVerified?: boolean;
    adminRole?: string;
    serviceAccountConfigured?: boolean;
    fallbackEligible?: boolean;
    hint?: string;
  };
}

function isEligibleForDirectSdkFallback(params: {
  emailVerified: boolean;
  httpStatus: number;
  code?: string;
  fallbackEligible?: boolean;
  networkOrParseError?: boolean;
}): boolean {
  if (!params.emailVerified) return false;
  if (params.networkOrParseError) return true;

  const normalizedCode = (params.code || '').toUpperCase();
  if (
    params.httpStatus === 400 ||
    params.httpStatus === 401 ||
    (params.httpStatus === 404 && normalizedCode === 'PRODUCT_NOT_FOUND')
  ) {
    return false;
  }

  if (
    normalizedCode === 'AUTH_REQUIRED' ||
    normalizedCode === 'AUTH_INVALID_OR_EXPIRED' ||
    normalizedCode === 'EMAIL_NOT_VERIFIED' ||
    normalizedCode === 'ADMIN_EMAIL_REQUIRED' ||
    normalizedCode === 'REAUTH_REQUIRED' ||
    normalizedCode === 'INVALID_PRODUCT_PAYLOAD' ||
    normalizedCode === 'INVALID_PRODUCT_ID' ||
    normalizedCode === 'MISSING_REQUIRED_FIELD' ||
    normalizedCode === 'PRODUCT_NOT_FOUND'
  ) {
    return false;
  }

  // API endpoint unavailable or upstream gateway error
  if (params.httpStatus === 404 || params.httpStatus === 405 || params.httpStatus >= 502) {
    return true;
  }

  // Only attempt Direct SDK fallback when the verified backend confirmed caller passed Admin auth + validation
  return Boolean(params.fallbackEligible);
}

function isFirestoreTimestampValue(value: unknown): boolean {
  if (value instanceof Timestamp) return true;
  if (value && typeof value === 'object') {
    const rec = value as { toMillis?: unknown; seconds?: unknown };
    return typeof rec.toMillis === 'function' || typeof rec.seconds === 'number';
  }
  return false;
}

async function createProductViaDirectSdk(
  currentUser: { uid: string },
  cleanPayload: Record<string, unknown>
): Promise<string> {
  const sdkCandidate: Record<string, unknown> = { ...cleanPayload };
  delete sdkCandidate.createdAt;
  delete sdkCandidate.updatedAt;
  sdkCandidate.createdBy = currentUser.uid;
  if (sdkCandidate.salesCount === undefined) sdkCandidate.salesCount = 0;
  if (sdkCandidate.viewsCount === undefined) sdkCandidate.viewsCount = 0;
  if (sdkCandidate.published === true || sdkCandidate.approvalStatus === 'approved') {
    sdkCandidate.approvalStatus = 'approved';
    sdkCandidate.approvedBy = currentUser.uid;
    if (!sdkCandidate.approvedAt) {
      sdkCandidate.approvedAt = new Date().toISOString();
    }
  }

  const validation = validateProductPayloadForRules(sdkCandidate, {
    requireAllRequiredFields: true,
    requireProductCategory: true,
  });
  if (!validation.valid) {
    throw new Error(validation.message || '[invalid-product-payload] Product validation failed.');
  }

  const docRef = await addDoc(collection(db, PRODUCTS_COLLECTION), {
    ...sdkCandidate,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  const verifySnap = await getDoc(docRef);
  if (!verifySnap.exists()) {
    throw new Error('[READ_AFTER_WRITE_FAILED] Product write via Firestore SDK did not verify on read-back.');
  }
  return docRef.id;
}

async function updateProductViaDirectSdk(
  currentUser: { uid: string },
  productId: string,
  cleanPatch: Record<string, unknown>
): Promise<string> {
  const docRef = doc(db, PRODUCTS_COLLECTION, productId);
  const existingSnap = await getDoc(docRef);
  if (!existingSnap.exists()) {
    throw new Error('[PRODUCT_NOT_FOUND] Product not found.');
  }

  const existingData = (existingSnap.data() || {}) as Record<string, unknown>;
  const patchCopy: Record<string, unknown> = { ...cleanPatch };
  delete patchCopy.createdBy;
  delete patchCopy.createdAt;
  delete patchCopy.updatedAt;

  const mergedCandidate: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(existingData)) {
    if (k !== 'id' && k !== 'createdAt' && k !== 'updatedAt' && PRODUCT_ALLOWED_FIELDS.has(k) && v !== null) {
      mergedCandidate[k] = v;
    }
  }
  Object.assign(mergedCandidate, patchCopy);

  if (mergedCandidate.published === undefined) {
    mergedCandidate.published = false;
  }
  if (!mergedCandidate.createdBy) {
    mergedCandidate.createdBy = currentUser.uid;
  }

  const existingHasCategory =
    'productCategory' in existingData &&
    existingData.productCategory !== undefined &&
    existingData.productCategory !== null &&
    existingData.productCategory !== '';

  const validation = validateProductPayloadForRules(mergedCandidate, {
    requireAllRequiredFields: true,
    requireProductCategory: existingHasCategory,
  });
  if (!validation.valid) {
    throw new Error(validation.message || '[invalid-product-payload] Product validation failed.');
  }

  const sdkUpdate: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(mergedCandidate)) {
    if (k === 'createdAt' || k === 'updatedAt') continue;
    sdkUpdate[k] = v;
  }
  for (const existingKey of Object.keys(existingData)) {
    if (
      existingKey !== 'id' &&
      existingKey !== 'createdAt' &&
      existingKey !== 'updatedAt' &&
      (!PRODUCT_ALLOWED_FIELDS.has(existingKey) || existingData[existingKey] === null)
    ) {
      sdkUpdate[existingKey] = deleteField();
    }
  }
  if (!isFirestoreTimestampValue(existingData.createdAt)) {
    sdkUpdate.createdAt = serverTimestamp();
  }
  sdkUpdate.updatedAt = serverTimestamp();

  await updateDoc(docRef, sdkUpdate);
  const verifySnap = await getDoc(docRef);
  if (!verifySnap.exists()) {
    throw new Error('[READ_AFTER_WRITE_FAILED] Product update via Firestore SDK did not verify on read-back.');
  }
  return productId;
}

function buildCombinedProductError(
  backendCode: string,
  backendMessage: string,
  sdkErr: unknown
): Error {
  const sdkCode = extractFirebaseErrorCode(sdkErr) || 'unknown';
  const sdkMsg = sdkErr instanceof Error ? sdkErr.message : String(sdkErr);
  const combined = new Error(
    `[${backendCode}] ${backendMessage} | Direct Firestore SDK fallback (${sdkCode}): ${sdkMsg}`
  );
  (combined as Error & { code?: string }).code = backendCode;
  return combined;
}

export async function approveAdminProduct(productId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('[unauthenticated] Please sign in as Admin before approving products.');
  }
  const token = await user.getIdToken(true);
  const appCheckHeader = await getOptionalAppCheckHeader();

  let resp: Response;
  try {
    resp = await fetch(`/api/admin/products/${encodeURIComponent(productId)}/approve`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        ...appCheckHeader,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({}),
    });
  } catch (networkErr) {
    if (user.emailVerified) {
      try {
        await updateProductViaDirectSdk(user, productId, {
          approvalStatus: 'approved',
          approvedBy: user.uid,
          approvedAt: new Date().toISOString(),
        });
        return;
      } catch (sdkErr) {
        throw buildCombinedProductError(
          'API_NETWORK_ERROR',
          networkErr instanceof Error ? networkErr.message : String(networkErr),
          sdkErr
        );
      }
    }
    throw networkErr;
  }

  const data = (await resp.json().catch(() => ({}))) as BackendProductErrorResponse;
  if (!resp.ok || !data.success) {
    const code = data.code || `HTTP_${resp.status}`;
    const msg = `${data.error || 'Failed to approve product.'}${
      data.failedField ? ` (${data.failedField})` : ''
    }`;
    if (
      isEligibleForDirectSdkFallback({
        emailVerified: user.emailVerified,
        httpStatus: resp.status,
        code: data.code,
        fallbackEligible: data.errorDetails?.fallbackEligible,
      })
    ) {
      try {
        await updateProductViaDirectSdk(user, productId, {
          approvalStatus: 'approved',
          approvedBy: user.uid,
          approvedAt: new Date().toISOString(),
        });
        return;
      } catch (sdkErr) {
        throw buildCombinedProductError(code, msg, sdkErr);
      }
    }
    throw new Error(`[${code}] ${msg}`);
  }
}

export async function publishAdminProduct(productId: string, published: boolean): Promise<void> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('[unauthenticated] Please sign in as Admin before changing publish state.');
  }
  const token = await user.getIdToken(true);
  const appCheckHeader = await getOptionalAppCheckHeader();
  const publishPatch: Record<string, unknown> = {
    published,
    ...(published
      ? {
          approvalStatus: 'approved',
          approvedBy: user.uid,
          approvedAt: new Date().toISOString(),
        }
      : {}),
  };

  let resp: Response;
  try {
    resp = await fetch(`/api/admin/products/${encodeURIComponent(productId)}/publish`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        ...appCheckHeader,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ published }),
    });
  } catch (networkErr) {
    if (user.emailVerified) {
      try {
        await updateProductViaDirectSdk(user, productId, publishPatch);
        return;
      } catch (sdkErr) {
        throw buildCombinedProductError(
          'API_NETWORK_ERROR',
          networkErr instanceof Error ? networkErr.message : String(networkErr),
          sdkErr
        );
      }
    }
    throw networkErr;
  }

  const data = (await resp.json().catch(() => ({}))) as BackendProductErrorResponse;
  if (!resp.ok || !data.success) {
    const code = data.code || `HTTP_${resp.status}`;
    const msg = `${data.error || 'Failed to update publish status.'}${
      data.failedField ? ` (${data.failedField})` : ''
    }`;
    if (
      isEligibleForDirectSdkFallback({
        emailVerified: user.emailVerified,
        httpStatus: resp.status,
        code: data.code,
        fallbackEligible: data.errorDetails?.fallbackEligible,
      })
    ) {
      try {
        await updateProductViaDirectSdk(user, productId, publishPatch);
        return;
      } catch (sdkErr) {
        throw buildCombinedProductError(code, msg, sdkErr);
      }
    }
    throw new Error(`[${code}] ${msg}`);
  }
}

export async function saveInventoryProduct(
  productId: string | null,
  payload: Record<string, unknown>,
  costPrice?: number,
  tierPrices?: { wholesalePrice?: number; resellerPrice?: number },
  options?: {
    onProductDocSaved?: (savedId: string) => void;
    diagnosticContext?: SaveInventoryDiagnostics;
  }
): Promise<string> {
  const mode = productId ? 'update' : 'create';
  const cleanPayload = sanitizeFirestorePayload(payload, { mode });
  let savedId = productId;
  const op = productId ? OperationType.UPDATE : OperationType.CREATE;
  const docPath = productId ? `${PRODUCTS_COLLECTION}/${productId}` : PRODUCTS_COLLECTION;
  const diag = options?.diagnosticContext;

  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('[unauthenticated] Authentication session missing. Please sign in again before saving.');
  }

  // Strip any wholesale/reseller keys in retail-only mode before validation/submission
  if (RETAIL_ONLY_MODE) {
    delete cleanPayload.wholesalePrice;
    delete cleanPayload.resellerPrice;
  }

  try {
    const validation = validateProductPayloadForRules(cleanPayload, {
      requireAllRequiredFields: !productId,
    });
    if (!validation.valid) {
      throw new Error(validation.message || '[invalid-product-payload] Product validation failed.');
    }

    const idToken = await currentUser.getIdToken(true);
    const appCheckHeader = await getOptionalAppCheckHeader();
    const idempotencyKey = `prod_${productId || 'new'}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const endpoint = productId
      ? `/api/admin/products/${encodeURIComponent(productId)}`
      : '/api/admin/products';

    const runDirectSdkSave = async (): Promise<string> => {
      if (productId) {
        return updateProductViaDirectSdk(currentUser, productId, cleanPayload);
      }
      return createProductViaDirectSdk(currentUser, cleanPayload);
    };

    let resp: Response;
    try {
      resp = await fetch(endpoint, {
        method: productId ? 'PUT' : 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          ...appCheckHeader,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'x-idempotency-key': idempotencyKey,
        },
        body: JSON.stringify({ product: cleanPayload, idempotencyKey }),
      });
    } catch (networkErr) {
      if (currentUser.emailVerified) {
        try {
          savedId = await runDirectSdkSave();
          options?.onProductDocSaved?.(savedId);
          return savedId;
        } catch (sdkErr) {
          throw buildCombinedProductError(
            'API_NETWORK_ERROR',
            networkErr instanceof Error ? networkErr.message : String(networkErr),
            sdkErr
          );
        }
      }
      throw networkErr;
    }

    const rawText = await resp.text();
    let parsed: BackendProductErrorResponse = {};
    try {
      parsed = JSON.parse(rawText) as BackendProductErrorResponse;
    } catch {
      const msg = `Unexpected non-JSON response from product save endpoint (HTTP ${resp.status}).`;
      if (
        isEligibleForDirectSdkFallback({
          emailVerified: currentUser.emailVerified,
          httpStatus: resp.status,
          networkOrParseError: resp.status === 404 || resp.status === 405 || resp.status >= 502,
        })
      ) {
        try {
          savedId = await runDirectSdkSave();
          options?.onProductDocSaved?.(savedId);
          return savedId;
        } catch (sdkErr) {
          throw buildCombinedProductError(`HTTP_${resp.status}`, msg, sdkErr);
        }
      }
      throw new Error(`[HTTP_${resp.status}] ${msg}`);
    }

    if (!resp.ok || !parsed.success || !parsed.id) {
      const code = parsed.code || `HTTP_${resp.status}`;
      const fieldHint = parsed.failedField ? ` (Field: ${parsed.failedField})` : '';
      const details = parsed.error || `Failed to save product (HTTP ${resp.status}).`;
      const fullMessage = `${details}${fieldHint}`;

      if (
        isEligibleForDirectSdkFallback({
          emailVerified: currentUser.emailVerified,
          httpStatus: resp.status,
          code: parsed.code,
          fallbackEligible: parsed.errorDetails?.fallbackEligible,
        })
      ) {
        try {
          savedId = await runDirectSdkSave();
          options?.onProductDocSaved?.(savedId);
          return savedId;
        } catch (sdkErr) {
          const combinedErr = buildCombinedProductError(code, fullMessage, sdkErr);
          (combinedErr as Error & { errorDetails?: unknown }).errorDetails = parsed.errorDetails;
          throw combinedErr;
        }
      }

      const err = new Error(`[${code}] ${fullMessage}`);
      (err as Error & { errorDetails?: unknown }).errorDetails = parsed.errorDetails;
      throw err;
    }

    savedId = parsed.id;
    options?.onProductDocSaved?.(savedId);
  } catch (err) {
    const firebaseCode = extractFirebaseErrorCode(err);
    const firebaseMessage = err instanceof Error ? err.message : String(err);
    const errorDetails = (err as { errorDetails?: unknown } | null)?.errorDetails;
    console.error('[ProductSaveError]', {
      stage: 'product_save_failed',
      firebaseCode,
      firebaseMessage,
      operation: op,
      path: docPath,
      uid: diag?.uid ?? currentUser.uid ?? null,
      email: diag?.email ?? currentUser.email ?? null,
      emailVerified: diag?.emailVerified ?? currentUser.emailVerified ?? null,
      isSuperAdmin: diag?.isSuperAdmin ?? null,
      staffRole: diag?.staffRole ?? null,
      hasProductManagerPermission: diag?.hasProductManagerPermission ?? null,
      errorDetails: errorDetails ?? null,
    });
    if (
      firebaseMessage.startsWith('[') ||
      firebaseMessage.startsWith('Failed to')
    ) {
      throw err;
    }
    handleFirestoreError(err, op, docPath);
  }

  if (RETAIL_ONLY_MODE) {
    return savedId as string;
  }

  const wholesalePrice =
    typeof tierPrices?.wholesalePrice === 'number' &&
    Number.isFinite(tierPrices.wholesalePrice) &&
    tierPrices.wholesalePrice > 0
      ? tierPrices.wholesalePrice
      : 0;
  const resellerPrice =
    typeof tierPrices?.resellerPrice === 'number' &&
    Number.isFinite(tierPrices.resellerPrice) &&
    tierPrices.resellerPrice > 0
      ? tierPrices.resellerPrice
      : 0;
  const validCost =
    typeof costPrice === 'number' && Number.isFinite(costPrice) && costPrice > 0 ? costPrice : 0;

  try {
    if (savedId && (wholesalePrice > 0 || validCost > 0)) {
      await setDoc(doc(db, PRODUCTS_COLLECTION, savedId, 'tierPricing', 'wholesale'), {
        productId: savedId,
        tier: 'wholesale',
        price: wholesalePrice,
        ...(validCost > 0 ? { costPrice: validCost } : {}),
        updatedAt: serverTimestamp(),
      });
    }

    if (savedId && resellerPrice > 0) {
      await setDoc(doc(db, PRODUCTS_COLLECTION, savedId, 'tierPricing', 'reseller'), {
        productId: savedId,
        tier: 'reseller',
        price: resellerPrice,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (tierErr) {
    console.error('[ProductSaveError]', {
      stage: 'tier_pricing_write_failed',
      savedId,
      firebaseCode: extractFirebaseErrorCode(tierErr),
      firebaseMessage: tierErr instanceof Error ? tierErr.message : String(tierErr),
    });
    throw new Error(
      `Product saved (ID: ${savedId}), but tier pricing failed to save: ${formatFirestoreErrorMessage(
        tierErr
      )}`
    );
  }

  return savedId as string;
}

export async function updateProductInventoryStock(
  productId: string,
  nextStock: number,
  lowStockThreshold?: number
): Promise<void> {
  const patch: Record<string, unknown> = {
    stockQuantity: Math.max(0, Math.floor(nextStock)),
  };
  if (typeof lowStockThreshold === 'number' && Number.isFinite(lowStockThreshold)) {
    patch.lowStockThreshold = Math.max(0, Math.floor(lowStockThreshold));
  }
  await saveInventoryProduct(productId, patch);
}

export async function removeCatalogCategory(categoryIdOrSlug: string): Promise<void> {
  try {
    await deleteDoc(doc(db, CATEGORIES_COLLECTION, categoryIdOrSlug));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${CATEGORIES_COLLECTION}/${categoryIdOrSlug}`);
  }
}

export async function removeInventoryProduct(productId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('[unauthenticated] Please sign in as Admin before deleting products.');
  }
  const token = await user.getIdToken(true);
  const appCheckHeader = await getOptionalAppCheckHeader();

  let resp: Response;
  try {
    resp = await fetch(`/api/admin/products/${encodeURIComponent(productId)}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
        ...appCheckHeader,
        Accept: 'application/json',
      },
    });
  } catch (networkErr) {
    if (user.emailVerified) {
      try {
        await deleteDoc(doc(db, PRODUCTS_COLLECTION, productId));
        return;
      } catch (sdkErr) {
        throw buildCombinedProductError(
          'API_NETWORK_ERROR',
          networkErr instanceof Error ? networkErr.message : String(networkErr),
          sdkErr
        );
      }
    }
    throw networkErr;
  }

  const data = (await resp.json().catch(() => ({}))) as BackendProductErrorResponse;
  if (!resp.ok || !data.success) {
    const code = data.code || `HTTP_${resp.status}`;
    const msg = data.error || 'Failed to delete product.';
    if (
      isEligibleForDirectSdkFallback({
        emailVerified: user.emailVerified,
        httpStatus: resp.status,
        code: data.code,
        fallbackEligible: data.errorDetails?.fallbackEligible,
      })
    ) {
      try {
        await deleteDoc(doc(db, PRODUCTS_COLLECTION, productId));
        return;
      } catch (sdkErr) {
        throw buildCombinedProductError(code, msg, sdkErr);
      }
    }
    throw new Error(`[${code}] ${msg}`);
  }
}
