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
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  extractFirebaseErrorCode,
  formatFirestoreErrorMessage,
  handleFirestoreError,
  OperationType,
} from './firebase';
import { DEFAULT_CATEGORIES } from '../i18n/translations';
import type { CategoryDoc, ProductDoc, SubcategoryDoc } from '../types/nikzorah';
import { RETAIL_ONLY_MODE } from '../../shared/businessPolicy';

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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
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
  if (isPlainObject(value)) {
    // Preserve Firestore FieldValue sentinels if ever passed inside plain objects
    if ('_methodName' in value) {
      return value;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      const cleanedVal = sanitizeFirestoreValue(v);
      if (cleanedVal !== undefined) {
        out[k] = cleanedVal;
      }
    }
    return out;
  }
  // Date, Firestore Timestamp, FieldValue instances
  return value;
}

export function sanitizeFirestorePayload(payload: Record<string, unknown>): Record<string, unknown> {
  const sanitized = sanitizeFirestoreValue(payload);
  const obj = isPlainObject(sanitized) ? { ...sanitized } : {};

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
  if (obj.published === undefined) {
    obj.published = false;
  }

  return obj;
}

export interface ProductRuleValidationResult {
  valid: boolean;
  code?: 'missing-required-field' | 'invalid-product-payload';
  failedField?: string;
  failedRule?: string;
  message?: string;
}

export interface SaveInventoryDiagnostics {
  uid?: string | null;
  email?: string | null;
  emailVerified?: boolean;
  isSuperAdmin?: boolean;
  staffRole?: string | null;
  hasProductManagerPermission?: boolean;
}

function isFirestoreTimestampLike(val: unknown): boolean {
  return Boolean(
    val &&
      typeof val === 'object' &&
      ('toMillis' in val || '_methodName' in val || ('seconds' in val && 'nanoseconds' in val))
  );
}

export function validateProductPayloadForRules(
  data: Record<string, unknown>,
  options?: { requireAllRequiredFields?: boolean }
): ProductRuleValidationResult {
  const requireAll = options?.requireAllRequiredFields !== false;

  for (const key of Object.keys(data)) {
    if (!PRODUCT_ALLOWED_FIELDS.has(key)) {
      return {
        valid: false,
        code: 'invalid-product-payload',
        failedField: key,
        failedRule: 'isValidProduct.keys.hasOnly',
        message: `[invalid-product-payload] Unexpected field "${key}" is not allowed by Firestore product schema rules.`,
      };
    }
  }

  if (requireAll) {
    const required = ['nameEn', 'published'];
    for (const reqKey of required) {
      if (!(reqKey in data) || data[reqKey] === undefined || data[reqKey] === null) {
        return {
          valid: false,
          code: 'missing-required-field',
          failedField: reqKey,
          failedRule: 'isValidProduct.keys.hasAll',
          message: `[missing-required-field] Required field "${reqKey}" is missing.`,
        };
      }
    }
  }

  if ('code' in data) {
    if (typeof data.code !== 'string' || data.code.length > 40) {
      return {
        valid: false,
        code: 'invalid-product-payload',
        failedField: 'code',
        failedRule: 'optStr(code, 40)',
        message: '[invalid-product-payload] SKU / Code must be a string up to 40 characters.',
      };
    }
  }

  if ('nameEn' in data) {
    if (typeof data.nameEn !== 'string' || data.nameEn.trim().length < 2 || data.nameEn.length > 160) {
      return {
        valid: false,
        code: 'invalid-product-payload',
        failedField: 'nameEn',
        failedRule: 'nameEn is string && size 2..160',
        message: '[invalid-product-payload] Product Title must be between 2 and 160 characters.',
      };
    }
  }

  if ('categorySlug' in data) {
    if (typeof data.categorySlug !== 'string' || data.categorySlug.length > 80) {
      return {
        valid: false,
        code: 'invalid-product-payload',
        failedField: 'categorySlug',
        failedRule: 'optStr(categorySlug, 80)',
        message: '[invalid-product-payload] Category slug must be a string up to 80 characters.',
      };
    }
  }

  const strLimits: Array<[string, number]> = [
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
    ['subcategorySlug', 80],
    ['collectionSlug', 80],
    ['expectedAvailability', 160],
    ['videoUrl', 512],
    ['originalSupplierDetails', 5000],
    ['approvedBy', 128],
    ['approvedAt', 40],
    ['createdBy', 128],
    ['seoTitle', 120],
    ['seoDescription', 320],
  ];
  for (const [field, maxLen] of strLimits) {
    if (field in data) {
      const val = data[field];
      if (typeof val !== 'string' || val.length > maxLen) {
        return {
          valid: false,
          code: 'invalid-product-payload',
          failedField: field,
          failedRule: `${field} is string && size <= ${maxLen}`,
          message: `[invalid-product-payload] Field "${field}" must be a string <= ${maxLen} characters.`,
        };
      }
    }
  }

  const numFields = [
    'retailPrice',
    'originalPrice',
    'salePrice',
    'stockQuantity',
    'lowStockThreshold',
    'salesCount',
    'viewsCount',
  ];
  for (const field of numFields) {
    if (field in data) {
      const val = data[field];
      if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
        return {
          valid: false,
          code: 'invalid-product-payload',
          failedField: field,
          failedRule: `${field} is number >= 0`,
          message: `[invalid-product-payload] Field "${field}" must be a non-negative number.`,
        };
      }
    }
  }

  const boolFields = ['published', 'isPreOrder', 'featured', 'isNewArrival'];
  for (const field of boolFields) {
    if (field in data && typeof data[field] !== 'boolean') {
      return {
        valid: false,
        code: 'invalid-product-payload',
        failedField: field,
        failedRule: `${field} is bool`,
        message: `[invalid-product-payload] Field "${field}" must be a boolean.`,
      };
    }
  }

  if (
    'approvalStatus' in data &&
    data.approvalStatus !== 'draft' &&
    data.approvalStatus !== 'approved'
  ) {
    return {
      valid: false,
      code: 'invalid-product-payload',
      failedField: 'approvalStatus',
      failedRule: "approvalStatus in ['draft', 'approved']",
      message: '[invalid-product-payload] Field "approvalStatus" must be "draft" or "approved".',
    };
  }

  const mapFields = [
    'title',
    'short_description',
    'full_description',
    'marketing_description',
    'aiVisualAnalysis',
    'aiGeneratedDescriptions',
    'seo',
  ];
  for (const field of mapFields) {
    if (field in data && !isPlainObject(data[field])) {
      return {
        valid: false,
        code: 'invalid-product-payload',
        failedField: field,
        failedRule: `${field} is map`,
        message: `[invalid-product-payload] Field "${field}" must be an object map.`,
      };
    }
  }

  const listRules: Array<[string, number, 'string' | 'map']> = [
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
  for (const [field, maxSize, itemKind] of listRules) {
    if (field in data) {
      const val = data[field];
      if (!Array.isArray(val) || val.length > maxSize) {
        return {
          valid: false,
          code: 'invalid-product-payload',
          failedField: field,
          failedRule: `${field} is list && size <= ${maxSize}`,
          message: `[invalid-product-payload] Field "${field}" must be an array with at most ${maxSize} items.`,
        };
      }
      if (val.length > 0) {
        const firstOk =
          itemKind === 'string' ? typeof val[0] === 'string' : isPlainObject(val[0]);
        if (!firstOk) {
          return {
            valid: false,
            code: 'invalid-product-payload',
            failedField: field,
            failedRule: `${field}[0] is ${itemKind}`,
            message: `[invalid-product-payload] First item of "${field}" must be a ${itemKind}.`,
          };
        }
      }
    }
  }

  return { valid: true };
}

export async function approveAdminProduct(productId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('[unauthenticated] Please sign in as Admin before approving products.');
  }
  const token = await user.getIdToken(true);
  const resp = await fetch(`/api/admin/products/${encodeURIComponent(productId)}/approve`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({}),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    success?: boolean;
    error?: string;
    code?: string;
    failedField?: string;
  };
  if (!resp.ok || !data.success) {
    throw new Error(
      `[${data.code || `HTTP_${resp.status}`}] ${data.error || 'Failed to approve product.'}${
        data.failedField ? ` (${data.failedField})` : ''
      }`
    );
  }
}

export async function publishAdminProduct(productId: string, published: boolean): Promise<void> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('[unauthenticated] Please sign in as Admin before changing publish state.');
  }
  const token = await user.getIdToken(true);
  const resp = await fetch(`/api/admin/products/${encodeURIComponent(productId)}/publish`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ published }),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    success?: boolean;
    error?: string;
    code?: string;
    failedField?: string;
  };
  if (!resp.ok || !data.success) {
    throw new Error(
      `[${data.code || `HTTP_${resp.status}`}] ${data.error || 'Failed to update publish status.'}${
        data.failedField ? ` (${data.failedField})` : ''
      }`
    );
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
  const cleanPayload = sanitizeFirestorePayload(payload);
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

    let serverSaveSuccess = false;
    try {
      const idToken = await currentUser.getIdToken(true);
      const idempotencyKey = `prod_${productId || 'new'}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const endpoint = productId
        ? `/api/admin/products/${encodeURIComponent(productId)}`
        : '/api/admin/products';

      const resp = await fetch(endpoint, {
        method: productId ? 'PUT' : 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'x-idempotency-key': idempotencyKey,
        },
        body: JSON.stringify({ product: cleanPayload, idempotencyKey }),
      });

      if (resp.ok) {
        const rawText = await resp.text();
        const parsed = JSON.parse(rawText) as { success?: boolean; id?: string };
        if (parsed.success && parsed.id) {
          savedId = parsed.id;
          serverSaveSuccess = true;
          options?.onProductDocSaved?.(savedId);
        }
      } else {
        const errText = await resp.text().catch(() => '');
        console.warn(`[ProductSave] Server API returned HTTP ${resp.status}, falling back to direct Firestore Client SDK:`, errText);
      }
    } catch (apiErr) {
      console.warn('[ProductSave] Server API endpoint unreachable, falling back to direct Firestore Client SDK:', apiErr);
    }

    if (!serverSaveSuccess) {
      // Direct Firestore Client SDK fallback (enforced by firestore.rules for verified Primary Admin)
      if (productId) {
        const docRef = doc(db, PRODUCTS_COLLECTION, productId);
        await updateDoc(docRef, {
          ...cleanPayload,
          updatedAt: serverTimestamp(),
        });
        savedId = productId;
      } else {
        const colRef = collection(db, PRODUCTS_COLLECTION);
        const newDocRef = doc(colRef);
        savedId = newDocRef.id;
        await setDoc(newDocRef, {
          ...cleanPayload,
          createdBy: currentUser.uid,
          salesCount: 0,
          viewsCount: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      options?.onProductDocSaved?.(savedId);
    }
  } catch (err) {
    const firebaseCode = extractFirebaseErrorCode(err);
    const firebaseMessage = err instanceof Error ? err.message : String(err);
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
  lowStockThreshold: number
): Promise<void> {
  try {
    await updateDoc(doc(db, PRODUCTS_COLLECTION, productId), {
      stockQuantity: Math.max(0, nextStock),
      lowStockThreshold: Math.max(0, lowStockThreshold),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${PRODUCTS_COLLECTION}/${productId}`);
  }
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
  const resp = await fetch(`/api/admin/products/${encodeURIComponent(productId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });
  const data = (await resp.json().catch(() => ({}))) as {
    success?: boolean;
    error?: string;
    code?: string;
  };
  if (!resp.ok || !data.success) {
    throw new Error(`[${data.code || `HTTP_${resp.status}`}] ${data.error || 'Failed to delete product.'}`);
  }
}
