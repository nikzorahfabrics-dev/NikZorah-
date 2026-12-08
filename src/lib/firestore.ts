import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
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
    adminSdkMode?: string;
    serviceAccountConfigured?: boolean;
    serviceAccountSource?: string;
    fallbackEligible?: boolean;
    hint?: string;
  };
}

function buildBackendProductError(
  code: string,
  message: string,
  errorDetails?: BackendProductErrorResponse['errorDetails']
): Error {
  const err = new Error(`[${code}] ${message}`);
  (err as Error & { code?: string; errorDetails?: unknown }).code = code;
  if (errorDetails !== undefined) {
    (err as Error & { errorDetails?: unknown }).errorDetails = errorDetails;
  }
  return err;
}

function extractBackendErrorMessage(errVal: unknown, fallback: string): string {
  if (typeof errVal === 'string' && errVal.trim()) return errVal.trim();
  if (errVal && typeof errVal === 'object') {
    const rec = errVal as { details?: unknown; message?: unknown; code?: unknown };
    if (typeof rec.details === 'string' && rec.details.trim()) return rec.details.trim();
    if (typeof rec.message === 'string' && rec.message.trim()) return rec.message.trim();
    try {
      return JSON.stringify(errVal);
    } catch {
      return fallback;
    }
  }
  return fallback;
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
    throw buildBackendProductError(
      'API_NETWORK_ERROR',
      `Unable to reach the server to approve product: ${
        networkErr instanceof Error ? networkErr.message : String(networkErr)
      }`
    );
  }

  const data = (await resp.json().catch(() => ({}))) as BackendProductErrorResponse;
  if (!resp.ok || !data.success) {
    const code = data.code || `HTTP_${resp.status}`;
    const rawErr = extractBackendErrorMessage(data.error, 'Failed to approve product.');
    const msg = `${rawErr}${data.failedField ? ` (${data.failedField})` : ''}`;
    throw buildBackendProductError(code, msg, data.errorDetails);
  }
}

export async function publishAdminProduct(productId: string, published: boolean): Promise<void> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('[unauthenticated] Please sign in as Admin before changing publish state.');
  }
  const token = await user.getIdToken(true);
  const appCheckHeader = await getOptionalAppCheckHeader();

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
    throw buildBackendProductError(
      'API_NETWORK_ERROR',
      `Unable to reach the server to update publish status: ${
        networkErr instanceof Error ? networkErr.message : String(networkErr)
      }`
    );
  }

  const data = (await resp.json().catch(() => ({}))) as BackendProductErrorResponse;
  if (!resp.ok || !data.success) {
    const code = data.code || `HTTP_${resp.status}`;
    const rawErr = extractBackendErrorMessage(data.error, 'Failed to update publish status.');
    const msg = `${rawErr}${data.failedField ? ` (${data.failedField})` : ''}`;
    throw buildBackendProductError(code, msg, data.errorDetails);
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
      throw buildBackendProductError(
        'API_NETWORK_ERROR',
        `Unable to reach the server while saving product: ${
          networkErr instanceof Error ? networkErr.message : String(networkErr)
        }`
      );
    }

    const rawText = await resp.text();
    let parsed: BackendProductErrorResponse = {};
    try {
      parsed = JSON.parse(rawText) as BackendProductErrorResponse;
    } catch {
      throw buildBackendProductError(
        `HTTP_${resp.status}`,
        `Unexpected non-JSON response from product save endpoint (HTTP ${resp.status}).`
      );
    }

    if (!resp.ok || !parsed.success || !parsed.id) {
      const code = parsed.code || `HTTP_${resp.status}`;
      const fieldHint = parsed.failedField ? ` (Field: ${parsed.failedField})` : '';
      const rawDetails = extractBackendErrorMessage(parsed.error, `Failed to save product (HTTP ${resp.status}).`);
      throw buildBackendProductError(code, `${rawDetails}${fieldHint}`, parsed.errorDetails);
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
    throw buildBackendProductError(
      'API_NETWORK_ERROR',
      `Unable to reach the server to delete product: ${
        networkErr instanceof Error ? networkErr.message : String(networkErr)
      }`
    );
  }

  const data = (await resp.json().catch(() => ({}))) as BackendProductErrorResponse;
  if (!resp.ok || !data.success) {
    const code = data.code || `HTTP_${resp.status}`;
    const msg = data.error || 'Failed to delete product.';
    throw buildBackendProductError(code, msg, data.errorDetails);
  }
}
