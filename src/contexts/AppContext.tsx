import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  handleFirestoreError,
  OFFICIAL_WHATSAPP,
  OperationType,
} from '../lib/firebase';
import {
  initializeCatalogCollections,
  subscribeStorefrontCatalog,
} from '../lib/firestore';
import {
  DEFAULT_FEATURE_FLAGS,
  DEFAULT_MANUAL_COURIER_OPTIONS,
  resolveFeatureFlags,
  type IntegrationFeatureFlags,
} from '../config/featureFlags';
import { DEFAULT_CATEGORIES, LEGACY_FABRIC_SLUGS, TRANSLATIONS } from '../i18n/translations';
import type {
  BannerDoc,
  CartItem,
  CategoryDoc,
  CollectionDoc,
  KnowledgeBaseDoc,
  Language,
  PolicyDocumentDoc,
  PolicySlug,
  ProductDoc,
  PublicationInfoDoc,
  PublicSettingsDoc,
  ReviewDoc,
  StaffRoleDoc,
  StaffRoleType,
  SubcategoryDoc,
  ThemeMode,
  TierPricingDoc,
  UserAccount,
  UserPrivateProfile,
} from '../types/nikzorah';
import { DEFAULT_POLICIES, DEFAULT_PUBLICATION_INFO } from '../data/finalizedPolicies';

export const DEFAULT_PUBLIC_SETTINGS: PublicSettingsDoc = {
  announcementEn: 'NikZorah · Luxury Pakistani Fabrics & Timeless Watches · Cash on Delivery Nationwide · WhatsApp 03065257564',
  announcementUr: 'نک زورا · پاکستانی فیبرکس اور لگژری گھڑیاں · ملک بھر میں کیش آن ڈلیوری · واٹس ایپ 03065257564',
  heroHeadlineEn: 'Style That Inspires',
  heroHeadlineUr: 'ہر دھاگے اور لمحے میں نفاست و وقار',
  heroDescriptionEn:
    'Discover the latest NikZorah Pakistani fabrics and refined timepieces in PKR with Cash on Delivery nationwide.',
  heroDescriptionUr:
    'نک زورا کے ساتھ خالص پاکستانی فیبرکس، ان سٹچڈ سوٹ اور معیاری گھڑیاں ملک بھر میں کیش آن ڈلیوری کے ساتھ حاصل کریں۔',
  logoUrl: '/assets/aistudio/WhatsApp_Image_2026-11-25_at_9.44.23_PM_37d2ae27.jpeg',
  whatsappNumber: OFFICIAL_WHATSAPP,
  contactEmail: 'nikzorahfabrics@gmail.com',
  aboutUsEn:
    'NikZorah is an official Pakistani fashion and lifestyle store dedicated to fine unstitched fabrics and timeless wristwatches, crafted for effortless everyday elegance.',
  aboutUsUr:
    'نک زورا پاکستان کا ایک معیاری آن لائن فیشن اسٹور ہے جو خالص فیبرکس اور لگژری گھڑیوں کے لیے جانا جاتا ہے۔',
  shippingFeePkr: 250,
  freeShippingThresholdPkr: 10000,
  loyaltyEarnRate: 1,
  manualCourierOptions: DEFAULT_MANUAL_COURIER_OPTIONS,
  featureFlags: DEFAULT_FEATURE_FLAGS,
};

export function productMatchesCategory(product: ProductDoc, categorySlug: string): boolean {
  if (!categorySlug || categorySlug === 'all') return true;
  if (product.categorySlug === categorySlug) return true;
  if (product.subcategorySlug === categorySlug) return true;
  if (categorySlug === 'fabrics' && LEGACY_FABRIC_SLUGS.has(product.categorySlug)) return true;
  return false;
}

interface AppContextValue {
  language: Language;
  setLanguage: (lang: Language) => void;
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  t: (key: string) => string;
  user: User | null;
  authReady: boolean;
  userAccount: UserAccount | null;
  privateProfile: UserPrivateProfile | null;
  staffRole: StaffRoleDoc | null;
  isSuperAdmin: boolean;
  isAnyStaff: boolean;
  hasStaffPermission: (roles: StaffRoleType[]) => boolean;
  isApprovedWholesale: boolean;
  isApprovedReseller: boolean;
  publicSettings: PublicSettingsDoc;
  featureFlags: IntegrationFeatureFlags;
  categories: CategoryDoc[];
  subcategories: SubcategoryDoc[];
  activeCategories: CategoryDoc[];
  featuredCategories: CategoryDoc[];
  collections: CollectionDoc[];
  products: ProductDoc[];
  catalogLoading: boolean;
  initializeCatalogSchema: (force?: boolean) => Promise<void>;
  tierPricing: Record<string, { wholesale?: TierPricingDoc; reseller?: TierPricingDoc }>;
  banners: BannerDoc[];
  reviews: ReviewDoc[];
  knowledgeBase: KnowledgeBaseDoc[];
  cart: CartItem[];
  savedForLater: CartItem[];
  addToCart: (item: CartItem) => void;
  updateCartQty: (productId: string, variant: string | undefined, color: string | undefined, qty: number) => void;
  removeFromCart: (productId: string, variant?: string, color?: string) => void;
  saveForLater: (item: CartItem) => void;
  moveSavedToCart: (item: CartItem) => void;
  removeSavedForLater: (productId: string, variant?: string, color?: string) => void;
  clearCart: () => void;
  wishlistIds: string[];
  toggleWishlist: (productId: string) => Promise<void>;
  recentlyViewedIds: string[];
  trackProductView: (productId: string) => void;
  searchHistory: string[];
  addSearchHistory: (term: string) => void;
  cartDrawerOpen: boolean;
  setCartDrawerOpen: (open: boolean) => void;
  aiOpen: boolean;
  setAiOpen: (open: boolean) => void;
  aiPromptPreset: string | null;
  openAiWithPrompt: (prompt: string) => void;
  logout: () => Promise<void>;
  toast: { message: string; type: 'info' | 'success' | 'error' } | null;
  showToast: (message: string, type?: 'info' | 'success' | 'error') => void;
  getEffectivePrice: (product: ProductDoc) => {
    price: number;
    originalPrice?: number;
    tier: 'retail' | 'wholesale' | 'reseller';
    suggestedSellingPrice?: number;
  };
  policyDocs: Record<PolicySlug, PolicyDocumentDoc>;
  publicationInfo: PublicationInfoDoc;
  cookieConsent: { essential: true; analytics: boolean; decided: boolean; decidedAt?: string };
  cookieBannerOpen: boolean;
  setCookieBannerOpen: (open: boolean) => void;
  updateCookieConsent: (analytics: boolean) => void;
}

const AppContext = createContext<AppContextValue | undefined>(undefined);

function generateReferralCode(uid: string): string {
  return `NZ${uid.slice(0, 6).toUpperCase()}`;
}

function detectInitialLanguage(): Language {
  try {
    const params = new URLSearchParams(window.location.search);
    const urlLang = params.get('lang');
    if (urlLang === 'en' || urlLang === 'ur') {
      localStorage.setItem('nz_lang', urlLang);
      return urlLang;
    }
    const saved = localStorage.getItem('nz_lang');
    if (saved === 'en' || saved === 'ur') {
      return saved;
    }
    if (typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('ur')) {
      return 'ur';
    }
  } catch {
    // Ignore storage/browser access issues
  }
  return 'en';
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLanguageState] = useState<Language>(detectInitialLanguage);
  const [theme, setThemeState] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem('nz_theme');
    return saved === 'dark' ? 'dark' : 'light';
  });

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [userAccount, setUserAccount] = useState<UserAccount | null>(null);
  const [privateProfile, setPrivateProfile] = useState<UserPrivateProfile | null>(null);
  const [staffRole, setStaffRole] = useState<StaffRoleDoc | null>(null);

  const [publicSettings, setPublicSettings] = useState<PublicSettingsDoc>(DEFAULT_PUBLIC_SETTINGS);
  const [categories, setCategories] = useState<CategoryDoc[]>([]);
  const [subcategories, setSubcategories] = useState<SubcategoryDoc[]>([]);
  const [collections, setCollections] = useState<CollectionDoc[]>([]);
  const [products, setProducts] = useState<ProductDoc[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [tierPricing, setTierPricing] = useState<
    Record<string, { wholesale?: TierPricingDoc; reseller?: TierPricingDoc }>
  >({});
  const [banners, setBanners] = useState<BannerDoc[]>([]);
  const [reviews, setReviews] = useState<ReviewDoc[]>([]);
  const [knowledgeBase, setKnowledgeBase] = useState<KnowledgeBaseDoc[]>([]);

  const [cart, setCart] = useState<CartItem[]>(() => {
    try {
      const raw = localStorage.getItem('nz_cart');
      return raw ? (JSON.parse(raw) as CartItem[]) : [];
    } catch {
      return [];
    }
  });
  const [savedForLater, setSavedForLater] = useState<CartItem[]>(() => {
    try {
      const raw = localStorage.getItem('nz_saved_later');
      return raw ? (JSON.parse(raw) as CartItem[]) : [];
    } catch {
      return [];
    }
  });
  const [wishlistIds, setWishlistIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('nz_wishlist');
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [recentlyViewedIds, setRecentlyViewedIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('nz_recent');
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [searchHistory, setSearchHistory] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('nz_search_hist');
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  const [cartDrawerOpen, setCartDrawerOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiPromptPreset, setAiPromptPreset] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; type: 'info' | 'success' | 'error' } | null>(null);

  const [policyDocs, setPolicyDocs] = useState<Record<PolicySlug, PolicyDocumentDoc>>(DEFAULT_POLICIES);
  const [publicationInfo, setPublicationInfo] = useState<PublicationInfoDoc>(DEFAULT_PUBLICATION_INFO);

  const [cookieConsent, setCookieConsent] = useState<{
    essential: true;
    analytics: boolean;
    decided: boolean;
    decidedAt?: string;
  }>(() => {
    try {
      const raw = localStorage.getItem('nz_cookie_consent_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as { analytics?: boolean; decidedAt?: string };
        return {
          essential: true,
          analytics: Boolean(parsed.analytics),
          decided: true,
          decidedAt: parsed.decidedAt,
        };
      }
    } catch {
      // ignore storage errors
    }
    return { essential: true, analytics: false, decided: false };
  });
  const [cookieBannerOpen, setCookieBannerOpen] = useState(() => {
    try {
      return !localStorage.getItem('nz_cookie_consent_v1');
    } catch {
      return true;
    }
  });

  const updateCookieConsent = (analytics: boolean) => {
    const next = {
      essential: true as const,
      analytics,
      decided: true,
      decidedAt: new Date().toISOString(),
    };
    setCookieConsent(next);
    setCookieBannerOpen(false);
    try {
      localStorage.setItem('nz_cookie_consent_v1', JSON.stringify(next));
      (window as any).__nzAnalyticsEnabled = analytics;
    } catch {
      // ignore storage errors
    }
  };

  const showToast = (message: string, type: 'info' | 'success' | 'error' = 'info') => {
    setToast({ message, type });
    window.setTimeout(() => {
      setToast((curr) => (curr?.message === message ? null : curr));
    }, 4000);
  };

  // Sync HTML dir, lang, SEO meta tags, and dark class
  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = language === 'ur' ? 'rtl' : 'ltr';
    localStorage.setItem('nz_lang', language);

    const localizedTitle =
      language === 'ur'
        ? 'نک زورا — لگژری پاکستانی فیبرکس اور معیاری گھڑیاں'
        : 'NikZorah — Luxury Pakistani Fabrics & Timeless Watches';
    const localizedDesc =
      language === 'ur'
        ? 'نک زورا کے ساتھ خالص پاکستانی ان سٹچڈ فیبرکس اور معیاری گھڑیاں ملک بھر میں کیش آن ڈلیوری کے ساتھ حاصل کریں۔'
        : 'Shop official NikZorah Pakistani fabrics, unstitched suits, and curated wristwatches in PKR with Cash on Delivery nationwide across Pakistan.';

    document.title = localizedTitle;
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) metaDesc.setAttribute('content', localizedDesc);
    const ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle) ogTitle.setAttribute('content', localizedTitle);
    const ogDesc = document.querySelector('meta[property="og:description"]');
    if (ogDesc) ogDesc.setAttribute('content', localizedDesc);
  }, [language]);

  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    localStorage.setItem('nz_theme', theme);
  }, [theme]);

  const setLanguage = (lang: Language) => {
    setLanguageState(lang);
    try {
      localStorage.setItem('nz_lang', lang);
    } catch {}
    if (user && user.emailVerified) {
      setDoc(
        doc(db, 'users', user.uid, 'private', 'profile'),
        {
          userId: user.uid,
          language: lang,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      ).catch(() => {});
    }
  };
  const setTheme = (mode: ThemeMode) => setThemeState(mode);
  const toggleTheme = () => setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark'));

  const t = (key: string) => TRANSLATIONS[language][key] || TRANSLATIONS.en[key] || key;

  // Auth listener & User Bootstrap
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (!firebaseUser) {
        setUserAccount(null);
        setPrivateProfile(null);
        setStaffRole(null);
        return;
      }

      if (firebaseUser.emailVerified) {
        const userRef = doc(db, 'users', firebaseUser.uid);
        try {
          const snap = await getDoc(userRef);
          if (!snap.exists()) {
            await setDoc(userRef, {
              uid: firebaseUser.uid,
              displayName: firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'NikZorah Guest',
              photoURL: firebaseUser.photoURL || '',
              accountType: 'customer',
              approvalStatus: 'approved',
              vipTier: 'Standard',
              loyaltyPoints: 0,
              referralCode: generateReferralCode(firebaseUser.uid),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          const privRef = doc(db, 'users', firebaseUser.uid, 'private', 'profile');
          const privSnap = await getDoc(privRef);
          if (!privSnap.exists()) {
            await setDoc(privRef, {
              userId: firebaseUser.uid,
              email: firebaseUser.email || '',
              phone: firebaseUser.phoneNumber || '',
              addresses: [],
              language,
              theme,
              marketingConsent: false,
              notificationsEnabled: false,
              updatedAt: serverTimestamp(),
            });
          }
        } catch (err) {
          console.warn('User profile bootstrap note:', err);
        }
      }
    });
    return () => unsub();
  }, []);

  // Subscribe to user account, private profile, staff role, cart, wishlist when signed in
  useEffect(() => {
    if (!user) return;
    const unsubAcc = onSnapshot(
      doc(db, 'users', user.uid),
      (snap) => {
        if (snap.exists()) setUserAccount(snap.data() as UserAccount);
      },
      (err) => handleFirestoreError(err, OperationType.GET, `users/${user.uid}`)
    );

    const unsubPriv = onSnapshot(
      doc(db, 'users', user.uid, 'private', 'profile'),
      (snap) => {
        if (snap.exists()) setPrivateProfile(snap.data() as UserPrivateProfile);
      },
      (err) => handleFirestoreError(err, OperationType.GET, `users/${user.uid}/private/profile`)
    );

    const unsubRole = onSnapshot(
      doc(db, 'staffRoles', user.uid),
      (snap) => {
        if (snap.exists()) {
          setStaffRole(snap.data() as StaffRoleDoc);
        } else {
          setStaffRole(null);
        }
      },
      () => setStaffRole(null)
    );

    const unsubWish = onSnapshot(
      doc(db, 'wishlists', user.uid),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as { productIds?: string[] };
          if (Array.isArray(data.productIds)) setWishlistIds(data.productIds);
        }
      },
      () => {}
    );

    const unsubCart = onSnapshot(
      doc(db, 'carts', user.uid),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as { items?: CartItem[] };
          if (Array.isArray(data.items) && data.items.length > 0) {
            setCart(data.items);
          }
        }
      },
      () => {}
    );

    return () => {
      unsubAcc();
      unsubPriv();
      unsubRole();
      unsubWish();
      unsubCart();
    };
  }, [user]);

  const isSuperAdmin = useMemo(() => {
    if (!user?.emailVerified) return false;
    if (user.email === BOOTSTRAPPED_ADMIN_EMAIL) return true;
    return Boolean(staffRole?.active && staffRole.role === 'super_admin');
  }, [user, staffRole]);

  const isAnyStaff = useMemo(() => {
    if (isSuperAdmin) return true;
    return Boolean(user?.emailVerified && staffRole?.active);
  }, [isSuperAdmin, user, staffRole]);

  const hasStaffPermission = (roles: StaffRoleType[]) => {
    if (isSuperAdmin) return true;
    return Boolean(user?.emailVerified && staffRole?.active && roles.includes(staffRole.role));
  };

  const initializeCatalogSchema = async (force = false) => {
    const canWrite = Boolean(
      user?.emailVerified &&
        (user.email === BOOTSTRAPPED_ADMIN_EMAIL ||
          (staffRole?.active && (staffRole.role === 'super_admin' || staffRole.role === 'product_manager')))
    );
    await initializeCatalogCollections({ force, allowSeedWrites: canWrite });
  };

  // Verify Firestore schema collections ('products', 'categories', 'subcategories') on startup,
  // and seed structural categories/subcategories once verified owner signs in (with zero fake products).
  useEffect(() => {
    const isVerifiedOwner = Boolean(
      user?.emailVerified && user.email === BOOTSTRAPPED_ADMIN_EMAIL
    );
    initializeCatalogCollections({
      force: false,
      allowSeedWrites: isVerifiedOwner,
    }).catch(() => {});
  }, [user?.uid, user?.emailVerified, user?.email]);

  const isApprovedWholesale = useMemo(
    () => Boolean(user?.emailVerified && userAccount?.accountType === 'wholesale' && userAccount?.approvalStatus === 'approved'),
    [user, userAccount]
  );

  const isApprovedReseller = useMemo(
    () => Boolean(user?.emailVerified && userAccount?.accountType === 'reseller' && userAccount?.approvalStatus === 'approved'),
    [user, userAccount]
  );

  // Public Storefront Subscriptions
  useEffect(() => {
    const unsubSettings = onSnapshot(
      doc(db, 'appSettings', 'public'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Partial<PublicSettingsDoc>;
          setPublicSettings({
            ...DEFAULT_PUBLIC_SETTINGS,
            ...data,
            manualCourierOptions:
              Array.isArray(data.manualCourierOptions) && data.manualCourierOptions.length > 0
                ? data.manualCourierOptions
                : DEFAULT_MANUAL_COURIER_OPTIONS,
            featureFlags: resolveFeatureFlags(data.featureFlags),
          });
        }
      },
      () => {}
    );

    const unsubCatalog = subscribeStorefrontCatalog({
      onCategories: setCategories,
      onSubcategories: setSubcategories,
      onProducts: setProducts,
      onProductsDone: () => setCatalogLoading(false),
    });

    const unsubCols = onSnapshot(
      query(collection(db, 'collections'), where('active', '==', true)),
      (snap) => {
        setCollections(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CollectionDoc, 'id'>) })));
      },
      () => {}
    );

    const unsubBanners = onSnapshot(
      query(collection(db, 'banners'), where('active', '==', true)),
      (snap) => {
        setBanners(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BannerDoc, 'id'>) })));
      },
      () => {}
    );

    const unsubReviews = onSnapshot(
      query(collection(db, 'reviews'), where('approved', '==', true)),
      (snap) => {
        setReviews(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ReviewDoc, 'id'>) })));
      },
      () => {}
    );

    const unsubKb = onSnapshot(
      query(collection(db, 'aiKnowledgeBase'), where('published', '==', true)),
      (snap) => {
        setKnowledgeBase(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<KnowledgeBaseDoc, 'id'>) })));
      },
      () => {}
    );

    const unsubPolicies = onSnapshot(
      collection(db, 'policies'),
      (snap) => {
        const nextDocs: Record<PolicySlug, PolicyDocumentDoc> = { ...DEFAULT_POLICIES };
        let nextPub: PublicationInfoDoc = { ...DEFAULT_PUBLICATION_INFO };
        snap.docs.forEach((d) => {
          const data = d.data() as any;
          if (d.id === 'publication' || data.policyId === 'publication') {
            nextPub = {
              ...DEFAULT_PUBLICATION_INFO,
              ...data,
              policyId: 'publication',
            };
          } else if (d.id in nextDocs) {
            const slug = d.id as PolicySlug;
            nextDocs[slug] = {
              ...DEFAULT_POLICIES[slug],
              ...data,
              id: d.id,
              policyId: slug,
            };
          }
        });
        setPolicyDocs(nextDocs);
        setPublicationInfo(nextPub);
      },
      () => {}
    );

    return () => {
      unsubSettings();
      unsubCatalog();
      unsubCols();
      unsubBanners();
      unsubReviews();
      unsubKb();
      unsubPolicies();
    };
  }, []);

  // Load trade tier pricing in parallel batches ONLY if authorized wholesale/reseller/staff
  useEffect(() => {
    if (products.length === 0) return;
    if (!isApprovedWholesale && !isApprovedReseller && !isAnyStaff) {
      setTierPricing({});
      return;
    }

    let cancelled = false;
    (async () => {
      const nextMap: Record<string, { wholesale?: TierPricingDoc; reseller?: TierPricingDoc }> = {};
      const needWholesale = isApprovedWholesale || isAnyStaff;
      const needReseller = isApprovedReseller || isAnyStaff;
      const chunkSize = 10;

      for (let i = 0; i < products.length; i += chunkSize) {
        if (cancelled) return;
        const batch = products.slice(i, i + chunkSize);
        await Promise.all(
          batch.map(async (p) => {
            const entry: { wholesale?: TierPricingDoc; reseller?: TierPricingDoc } = {};
            const [wsRes, rsRes] = await Promise.all([
              needWholesale
                ? getDoc(doc(db, 'products', p.id, 'tierPricing', 'wholesale')).catch(() => null)
                : Promise.resolve(null),
              needReseller
                ? getDoc(doc(db, 'products', p.id, 'tierPricing', 'reseller')).catch(() => null)
                : Promise.resolve(null),
            ]);
            if (wsRes && wsRes.exists()) entry.wholesale = wsRes.data() as TierPricingDoc;
            if (rsRes && rsRes.exists()) entry.reseller = rsRes.data() as TierPricingDoc;
            if (entry.wholesale || entry.reseller) {
              nextMap[p.id] = entry;
            }
          })
        );
      }

      if (!cancelled) setTierPricing(nextMap);
    })();
    return () => {
      cancelled = true;
    };
  }, [products, isApprovedWholesale, isApprovedReseller, isAnyStaff]);

  const persistCart = (nextCart: CartItem[]) => {
    localStorage.setItem('nz_cart', JSON.stringify(nextCart));
    if (user && user.emailVerified) {
      setDoc(
        doc(db, 'carts', user.uid),
        {
          userId: user.uid,
          items: nextCart,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      ).catch(() => {});
    }
  };

  const addToCart = (item: CartItem) => {
    setCart((prev) => {
      const idx = prev.findIndex(
        (x) => x.productId === item.productId && x.variant === item.variant && x.color === item.color
      );
      const next =
        idx >= 0
          ? prev.map((x, i) => (i === idx ? { ...x, quantity: x.quantity + item.quantity, unitPrice: item.unitPrice } : x))
          : [...prev, item];
      persistCart(next);
      return next;
    });
    setCartDrawerOpen(true);
    showToast(language === 'ur' ? 'پروڈکٹ بیگ میں شامل ہو گئی' : 'Added to your NikZorah bag', 'success');
  };

  const updateCartQty = (productId: string, variant: string | undefined, color: string | undefined, qty: number) => {
    setCart((prev) => {
      const next =
        qty <= 0
          ? prev.filter((x) => !(x.productId === productId && x.variant === variant && x.color === color))
          : prev.map((x) =>
              x.productId === productId && x.variant === variant && x.color === color ? { ...x, quantity: qty } : x
            );
      persistCart(next);
      return next;
    });
  };

  const removeFromCart = (productId: string, variant?: string, color?: string) => {
    setCart((prev) => {
      const next = prev.filter((x) => !(x.productId === productId && x.variant === variant && x.color === color));
      persistCart(next);
      return next;
    });
  };

  const persistSaved = (nextSaved: CartItem[]) => {
    localStorage.setItem('nz_saved_later', JSON.stringify(nextSaved));
  };

  const saveForLater = (item: CartItem) => {
    removeFromCart(item.productId, item.variant, item.color);
    setSavedForLater((prev) => {
      const exists = prev.some(
        (x) => x.productId === item.productId && x.variant === item.variant && x.color === item.color
      );
      const next = exists ? prev : [item, ...prev].slice(0, 30);
      persistSaved(next);
      return next;
    });
    showToast(language === 'ur' ? 'بعد کے لیے محفوظ کر لیا گیا' : 'Saved for later', 'info');
  };

  const removeSavedForLater = (productId: string, variant?: string, color?: string) => {
    setSavedForLater((prev) => {
      const next = prev.filter((x) => !(x.productId === productId && x.variant === variant && x.color === color));
      persistSaved(next);
      return next;
    });
  };

  const moveSavedToCart = (item: CartItem) => {
    removeSavedForLater(item.productId, item.variant, item.color);
    addToCart(item);
  };

  const clearCart = () => {
    setCart([]);
    persistCart([]);
  };

  const toggleWishlist = async (productId: string) => {
    const next = wishlistIds.includes(productId)
      ? wishlistIds.filter((id) => id !== productId)
      : [...wishlistIds, productId];
    setWishlistIds(next);
    localStorage.setItem('nz_wishlist', JSON.stringify(next));
    if (user && user.emailVerified) {
      try {
        await setDoc(doc(db, 'wishlists', user.uid), {
          userId: user.uid,
          productIds: next,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `wishlists/${user.uid}`);
      }
    }
  };

  const trackProductView = (productId: string) => {
    setRecentlyViewedIds((prev) => {
      const next = [productId, ...prev.filter((id) => id !== productId)].slice(0, 12);
      localStorage.setItem('nz_recent', JSON.stringify(next));
      return next;
    });
  };

  const addSearchHistory = (term: string) => {
    const clean = term.trim();
    if (!clean) return;
    setSearchHistory((prev) => {
      const next = [clean, ...prev.filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 8);
      localStorage.setItem('nz_search_hist', JSON.stringify(next));
      return next;
    });
  };

  const openAiWithPrompt = (prompt: string) => {
    setAiPromptPreset(prompt);
    setAiOpen(true);
  };

  const logout = async () => {
    await signOut(auth);
    showToast(language === 'ur' ? 'آپ سائن آؤٹ ہو چکے ہیں' : 'Signed out successfully', 'info');
  };

  const getEffectivePrice = (product: ProductDoc) => {
    const tiers = tierPricing[product.id];
    if (isApprovedWholesale && tiers?.wholesale) {
      return {
        price: tiers.wholesale.price,
        originalPrice: product.retailPrice,
        tier: 'wholesale' as const,
      };
    }
    if (isApprovedReseller && tiers?.reseller) {
      return {
        price: tiers.reseller.price,
        originalPrice: product.retailPrice,
        tier: 'reseller' as const,
        suggestedSellingPrice: tiers.reseller.suggestedSellingPrice,
      };
    }
    const hasSale = typeof product.salePrice === 'number' && product.salePrice > 0 && product.salePrice < product.retailPrice;
    return {
      price: hasSale ? (product.salePrice as number) : product.retailPrice,
      originalPrice: hasSale ? product.retailPrice : product.originalPrice,
      tier: 'retail' as const,
    };
  };

  const activeCategories = useMemo(() => {
    const source = categories.length > 0 ? categories : DEFAULT_CATEGORIES;
    const now = Date.now();
    return source
      .filter((cat) => {
        if (!cat.active) return false;
        if (cat.launchAt) {
          const launchMs = Date.parse(cat.launchAt);
          if (Number.isFinite(launchMs) && launchMs > now) return false;
        }
        if (cat.showWhenEmpty === false) {
          const hasProd = products.some((p) => productMatchesCategory(p, cat.slug));
          if (!hasProd) return false;
        }
        return true;
      })
      .map((cat) => {
        const subDocs = subcategories.filter((s) => s.categorySlug === cat.slug && s.active);
        if (subDocs.length === 0) return cat;
        const merged = new Map<string, { slug: string; nameEn: string; nameUr?: string; active: boolean; sortOrder?: number }>();
        (cat.subcategories || []).forEach((s) => merged.set(s.slug, s));
        subDocs.forEach((s) =>
          merged.set(s.slug, {
            slug: s.slug,
            nameEn: s.nameEn,
            nameUr: s.nameUr,
            active: s.active,
            sortOrder: s.sortOrder,
          })
        );
        return {
          ...cat,
          subcategories: Array.from(merged.values()).sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)),
        };
      })
      .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
  }, [categories, subcategories, products]);

  const featuredCategories = useMemo(() => {
    const pinnedSlugs = publicSettings.pinnedCategorySlugs;
    if (Array.isArray(pinnedSlugs)) {
      if (pinnedSlugs.length === 0) return [];
      const bySlug = new Map(activeCategories.map((c) => [c.slug, c]));
      return pinnedSlugs
        .map((slug) => bySlug.get(slug))
        .filter((c): c is CategoryDoc => Boolean(c));
    }
    return activeCategories.filter((c) => c.visibleOnHome !== false);
  }, [activeCategories, publicSettings.pinnedCategorySlugs]);

  return (
    <AppContext.Provider
      value={{
        language,
        setLanguage,
        theme,
        setTheme,
        toggleTheme,
        t,
        user,
        authReady,
        userAccount,
        privateProfile,
        staffRole,
        isSuperAdmin,
        isAnyStaff,
        hasStaffPermission,
        isApprovedWholesale,
        isApprovedReseller,
        publicSettings,
        featureFlags: resolveFeatureFlags(publicSettings.featureFlags),
        categories,
        subcategories,
        activeCategories,
        featuredCategories,
        collections,
        products,
        catalogLoading,
        initializeCatalogSchema,
        tierPricing,
        banners,
        reviews,
        knowledgeBase,
        cart,
        savedForLater,
        addToCart,
        updateCartQty,
        removeFromCart,
        saveForLater,
        moveSavedToCart,
        removeSavedForLater,
        clearCart,
        wishlistIds,
        toggleWishlist,
        recentlyViewedIds,
        trackProductView,
        searchHistory,
        addSearchHistory,
        cartDrawerOpen,
        setCartDrawerOpen,
        aiOpen,
        setAiOpen,
        aiPromptPreset,
        openAiWithPrompt,
        logout,
        toast,
        showToast,
        getEffectivePrice,
        policyDocs,
        publicationInfo,
        cookieConsent,
        cookieBannerOpen,
        setCookieBannerOpen,
        updateCookieConsent,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
