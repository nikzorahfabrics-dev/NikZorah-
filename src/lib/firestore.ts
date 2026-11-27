import {
  addDoc,
  collection,
  deleteDoc,
  doc,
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
import { db, handleFirestoreError, OperationType } from './firebase';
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

export async function saveInventoryProduct(
  productId: string | null,
  payload: Record<string, unknown>,
  costPrice?: number,
  tierPrices?: { wholesalePrice?: number; resellerPrice?: number }
): Promise<string> {
  const cleanPayload = Object.fromEntries(
    Object.entries(payload).filter(([, value]) => value !== undefined)
  );
  try {
    let savedId = productId;
    if (productId) {
      await updateDoc(doc(db, PRODUCTS_COLLECTION, productId), {
        ...cleanPayload,
        updatedAt: serverTimestamp(),
      });
    } else {
      const refDoc = await addDoc(collection(db, PRODUCTS_COLLECTION), {
        ...cleanPayload,
        salesCount: 0,
        viewsCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      savedId = refDoc.id;
    }

    const wholesalePrice =
      typeof tierPrices?.wholesalePrice === 'number' && tierPrices.wholesalePrice > 0
        ? tierPrices.wholesalePrice
        : 0;
    const resellerPrice =
      typeof tierPrices?.resellerPrice === 'number' && tierPrices.resellerPrice > 0
        ? tierPrices.resellerPrice
        : 0;
    const validCost = typeof costPrice === 'number' && costPrice > 0 ? costPrice : 0;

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

    return savedId as string;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, PRODUCTS_COLLECTION);
  }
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
