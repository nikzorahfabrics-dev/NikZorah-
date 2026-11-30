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
import { db, formatFirestoreErrorMessage, handleFirestoreError, OperationType } from './firebase';
import { DEFAULT_CATEGORIES } from '../i18n/translations';
import type { CategoryDoc, ProductDoc, SubcategoryDoc } from '../types/nikzorah';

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
  return isPlainObject(sanitized) ? sanitized : {};
}

export async function saveInventoryProduct(
  productId: string | null,
  payload: Record<string, unknown>,
  costPrice?: number,
  tierPrices?: { wholesalePrice?: number; resellerPrice?: number },
  options?: { onProductDocSaved?: (savedId: string) => void }
): Promise<string> {
  const cleanPayload = sanitizeFirestorePayload(payload);
  let savedId = productId;

  try {
    if (productId) {
      const docRef = doc(db, PRODUCTS_COLLECTION, productId);
      const legacyCleanup: Record<string, unknown> = {};
      let needsCreatedAtBackfill = false;

      try {
        const existingSnap = await getDoc(docRef);
        if (existingSnap.exists()) {
          const existingData = existingSnap.data() as Record<string, unknown>;
          if (!existingData.createdAt) {
            needsCreatedAtBackfill = true;
          }
          for (const existingKey of Object.keys(existingData)) {
            if (!PRODUCT_ALLOWED_FIELDS.has(existingKey)) {
              legacyCleanup[existingKey] = deleteField();
            }
          }
        }
      } catch {
        // Proceed with standard update if pre-read is unavailable
      }

      await updateDoc(docRef, {
        ...cleanPayload,
        ...legacyCleanup,
        ...(needsCreatedAtBackfill ? { createdAt: serverTimestamp() } : {}),
        updatedAt: serverTimestamp(),
      });
      options?.onProductDocSaved?.(productId);
    } else {
      const refDoc = await addDoc(collection(db, PRODUCTS_COLLECTION), {
        ...cleanPayload,
        salesCount: 0,
        viewsCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      savedId = refDoc.id;
      options?.onProductDocSaved?.(savedId);
    }
  } catch (err) {
    handleFirestoreError(
      err,
      productId ? OperationType.UPDATE : OperationType.CREATE,
      productId ? `${PRODUCTS_COLLECTION}/${productId}` : PRODUCTS_COLLECTION
    );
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
    throw new Error(
      `Product saved (ID: ${savedId}), but wholesale/reseller trade pricing failed to save: ${formatFirestoreErrorMessage(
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
  try {
    await deleteDoc(doc(db, PRODUCTS_COLLECTION, productId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${PRODUCTS_COLLECTION}/${productId}`);
  }
}
