import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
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
  db,
  handleFirestoreError,
  OFFICIAL_WHATSAPP,
  OperationType,
} from '../lib/firebase';
import {
  isMainAdminEmail,
  PUBLIC_SUPPORT_EMAIL,
  RETAIL_ONLY_MODE,
  sanitizePublicSupportEmail,
  STANDARD_DELIVERY_CHARGE_PKR,
} from '../../shared/businessPolicy';
import { sendAdminAuditEvent } from '../lib/adminSecurityClient';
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
import { DEFAULT_CATEGORIES, LEGACY_FABRIC_SLUGS } from '../i18n/translations';
import {
  cartItemMatches,
  sanitizeCartItem,
  sanitizeCartList,
} from '../lib/cartUtils';
import { useLanguage } from './LanguageContext';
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
  logoUrl: '/assets/aistudio/WhatsApp_Image_2026-11-25_at_9.44.23_PM_37d2ae27-160.webp',
  whatsappNumber: OFFICIAL_WHATSAPP,
  contactEmail: PUBLIC_SUPPORT_EMAIL,
  aboutUsEn:
    'NikZorah is an official Pakistani fashion and lifestyle store dedicated to fine unstitched fabrics and timeless wristwatches, crafted for effortless everyday elegance.',
  aboutUsUr:
    'نک زورا پاکستان کا ایک معیاری آن لائن فیشن اسٹور ہے جو خالص فیبرکس اور لگژری گھڑیوں کے لیے جانا جاتا ہے۔',
  shippingFeePkr: STANDARD_DELIVERY_CHARGE_PKR,
  freeShippingThresholdPkr: 0,
  loyaltyEarnRate: 1,
  manualCourierOptions: DEFAULT_MANUAL_COURIER_OPTIONS,
  featureFlags: DEFAULT_FEATURE_FLAGS,
};

export function productMatchesCategory(product: ProductDoc, categorySlug: string): boolean {
  if (!categorySlug || categorySlug === 'all') return true;

  const explicitCategory =
    product.productCategory === 'fabrics' || product.productCategory === 'watches'
      ? product.productCategory
      : null;

  if (explicitCategory) {
    if (categorySlug === 'fabrics' || categorySlug === 'watches') {
      return explicitCategory === categorySlug;
    }
    if (LEGACY_FABRIC_SLUGS.has(categorySlug)) {
      return (
        explicitCategory === 'fabrics' &&
        (product.categorySlug === categorySlug || product.subcategorySlug === categorySlug)
      );
    }
    return product.categorySlug === categorySlug || product.subcategorySlug === categorySlug;
  }

  if (product.categorySlug === categorySlug) return true;
  if (product.subcategorySlug === categorySlug) return true;
  if (
    categorySlug === 'fabrics' &&
    product.categorySlug &&
    LEGACY_FABRIC_SLUGS.has(product.categorySlug)
  ) {
    return true;
  }
  return false;
}

export interface CustomerVerifiedSessionState {
  checked: boolean;
  verified: boolean;
  channel?: 'email' | 'phone';
  verifiedAtMs?: number;
  expiresAtMs?: number;
  locked?: boolean;
  lockedUntilMs?: number;
  remainingSeconds?: number;
  deleted?: boolean;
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
  refreshAuthUser: () => Promise<boolean>;
  customerVerifiedSession: CustomerVerifiedSessionState;
  refreshCustomerVerificationSession: () => Promise<boolean>;
  userAccount: UserAccount | null;
  privateProfile: UserPrivateProfile | null;
  staffRole: StaffRoleDoc | null;
  isMainAdmin: boolean;
  isSuperAdmin: boolean;
  serverAdminVerified: boolean;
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

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { language, setLanguage: setStoredLanguage, t } = useLanguage();
  const [theme, setThemeState] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem('nz_theme');
    return saved === 'dark' ? 'dark' : 'light';
  });

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authRevision, setAuthRevision] = useState(0);
  const [userAccount, setUserAccount] = useState<UserAccount | null>(null);
  const [privateProfile, setPrivateProfile] = useState<UserPrivateProfile | null>(null);
  const [staffRole, setStaffRole] = useState<StaffRoleDoc | null>(null);
  const [serverAdminStatus, setServerAdminStatus] = useState<{
    uid: string;
    authorized: boolean;
    isMainAdmin: boolean;
  } | null>(null);
  const [customerVerifiedSession, setCustomerVerifiedSession] =
    useState<CustomerVerifiedSessionState>({
      checked: false,
      verified: false,
    });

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
      return raw ? sanitizeCartList(JSON.parse(raw)) : [];
    } catch {
      return [];
    }
  });
  const [savedForLater, setSavedForLater] = useState<CartItem[]>(() => {
    try {
      const raw = localStorage.getItem('nz_saved_later');
      return raw ? sanitizeCartList(JSON.parse(raw)) : [];
    } catch {
      return [];
    }
  });
  const [wishlistIds, setWishlistIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('nz_wishlist');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });
  const [recentlyViewedIds, setRecentlyViewedIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('nz_recent');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });
  const [searchHistory, setSearchHistory] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('nz_search_hist');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });

  const cartRef = useRef<CartItem[]>(cart);
  cartRef.current = cart;
  const savedForLaterRef = useRef<CartItem[]>(savedForLater);
  savedForLaterRef.current = savedForLater;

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

  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    localStorage.setItem('nz_theme', theme);
  }, [theme]);

  const setLanguage = (lang: Language) => {
    setStoredLanguage(lang);
    if (user) {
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

  const refreshCustomerVerificationSession = useCallback(async (): Promise<boolean> => {
    const current = auth.currentUser;
    if (!current) {
      setCustomerVerifiedSession({ checked: true, verified: false });
      return false;
    }
    try {
      const token = await current.getIdToken();
      const resp = await fetch('/api/customer/auth/session', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const data = (await resp.json().catch(() => ({}))) as {
        verified?: boolean;
        channel?: 'email' | 'phone';
        verifiedAtMs?: number;
        expiresAtMs?: number;
        locked?: boolean;
        lockedUntilMs?: number;
        remainingSeconds?: number;
        code?: string;
      };
      if (resp.status === 403 && data.code === 'ACCOUNT_DELETED') {
        await signOut(auth).catch(() => {});
        setUser(null);
        setCustomerVerifiedSession({ checked: true, verified: false, deleted: true });
        showToast(
          language === 'ur'
            ? 'یہ اکاؤنٹ مستقل طور پر حذف اور غیر فعال کر دیا گیا ہے۔'
            : 'This account has been permanently deactivated.',
          'error'
        );
        return false;
      }

      let resolvedData = data;
      let resolvedVerified = resp.ok && data.verified === true;

      // For authenticated Email+Password / Google customers who do not yet have a session cookie
      // (e.g., fresh signup, reload, or existing account), establish the 7-day session without
      // requiring email verification, unless locked out or deleted.
      if (
        !resolvedVerified &&
        !data.locked &&
        data.code !== 'ACCOUNT_DELETED' &&
        !isMainAdminEmail(current.email)
      ) {
        const estResp = await fetch('/api/customer/auth/session/establish', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          credentials: 'same-origin',
        }).catch(() => null);

        if (estResp) {
          const estData = (await estResp.json().catch(() => ({}))) as typeof data;
          if (estResp.status === 403 && estData.code === 'ACCOUNT_DELETED') {
            await signOut(auth).catch(() => {});
            setUser(null);
            setCustomerVerifiedSession({ checked: true, verified: false, deleted: true });
            showToast(
              language === 'ur'
                ? 'یہ اکاؤنٹ مستقل طور پر حذف اور غیر فعال کر دیا گیا ہے۔'
                : 'This account has been permanently deactivated.',
              'error'
            );
            return false;
          }
          if (estResp.ok && estData.verified === true) {
            resolvedData = estData;
            resolvedVerified = true;
          } else if (estResp.status === 423 || estData.locked) {
            resolvedData = { ...estData, locked: true };
            resolvedVerified = false;
          }
        }
      }

      const nextState: CustomerVerifiedSessionState = {
        checked: true,
        verified: resolvedVerified,
        channel: resolvedData.channel,
        verifiedAtMs: resolvedData.verifiedAtMs,
        expiresAtMs: resolvedData.expiresAtMs,
        locked: Boolean(resolvedData.locked),
        lockedUntilMs: resolvedData.lockedUntilMs,
        remainingSeconds: resolvedData.remainingSeconds,
      };
      setCustomerVerifiedSession(nextState);
      return nextState.verified;
    } catch {
      setCustomerVerifiedSession({ checked: true, verified: false });
      return false;
    }
  }, [language]);

  const refreshAuthUser = async (): Promise<boolean> => {
    const current = auth.currentUser;
    if (!current) return false;
    try {
      await current.reload();
      await current.getIdToken(true);
      setUser(auth.currentUser);
      setAuthRevision((r) => r + 1);
      return Boolean(auth.currentUser?.emailVerified || auth.currentUser?.phoneNumber);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (
        code.includes('user-token-expired') ||
        code.includes('id-token-revoked') ||
        code.includes('user-disabled') ||
        code.includes('user-not-found')
      ) {
        await signOut(auth).catch(() => {});
        setUser(null);
        setAuthRevision((r) => r + 1);
        setCustomerVerifiedSession({ checked: true, verified: false });
      }
      return false;
    }
  };

  // Auth listener & User Bootstrap
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!firebaseUser) {
        setUser(null);
        setAuthReady(true);
        setAuthRevision((r) => r + 1);
        setUserAccount(null);
        setPrivateProfile(null);
        setStaffRole(null);
        setServerAdminStatus(null);
        setCustomerVerifiedSession({ checked: true, verified: false });
        return;
      }

      let activeUser: User | null = firebaseUser;
      try {
        if (isMainAdminEmail(firebaseUser.email)) {
          await firebaseUser.reload();
          await firebaseUser.getIdToken(true);
          activeUser = auth.currentUser || firebaseUser;
        }
      } catch (err) {
        const code = (err as { code?: string })?.code || '';
        if (
          code.includes('user-token-expired') ||
          code.includes('id-token-revoked') ||
          code.includes('user-disabled') ||
          code.includes('user-not-found')
        ) {
          await signOut(auth).catch(() => {});
          setUser(null);
          setAuthReady(true);
          setAuthRevision((r) => r + 1);
          setUserAccount(null);
          setPrivateProfile(null);
          setStaffRole(null);
          setServerAdminStatus(null);
          setCustomerVerifiedSession({ checked: true, verified: false });
          return;
        }
      }

      setUser(activeUser);
      setAuthReady(true);
      setAuthRevision((r) => r + 1);

      if (activeUser) {
        const userRef = doc(db, 'users', activeUser.uid);
        try {
          const snap = await getDoc(userRef);
          if (snap.exists() && snap.data()?.accountStatus === 'deleted') {
            await signOut(auth).catch(() => {});
            setUser(null);
            setUserAccount(null);
            setPrivateProfile(null);
            setCustomerVerifiedSession({ checked: true, verified: false, deleted: true });
            return;
          }
          if (!snap.exists()) {
            await setDoc(userRef, {
              uid: activeUser.uid,
              displayName:
                activeUser.displayName ||
                activeUser.email?.split('@')[0] ||
                activeUser.phoneNumber ||
                'NikZorah Guest',
              photoURL: activeUser.photoURL || '',
              accountType: 'customer',
              approvalStatus: 'approved',
              vipTier: 'Standard',
              loyaltyPoints: 0,
              referralCode: generateReferralCode(activeUser.uid),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          const privRef = doc(db, 'users', activeUser.uid, 'private', 'profile');
          const privSnap = await getDoc(privRef);
          if (!privSnap.exists()) {
            await setDoc(privRef, {
              userId: activeUser.uid,
              email: activeUser.email || '',
              phone: activeUser.phoneNumber || '',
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
          const data = snap.data() as { items?: unknown };
          const cleaned = sanitizeCartList(data.items);
          if (cleaned.length > 0) {
            cartRef.current = cleaned;
            setCart(cleaned);
          }
        }
      },
      () => {}
    );

    return () => {
      unsubAcc();
      unsubPriv();
      unsubWish();
      unsubCart();
    };
  }, [user]);

  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      setCustomerVerifiedSession({ checked: true, verified: false });
      return;
    }
    void refreshCustomerVerificationSession();
  }, [authReady, user?.uid, authRevision, refreshCustomerVerificationSession]);

  useEffect(() => {
    if (!authReady || !user || !user.emailVerified) {
      setServerAdminStatus(null);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();

    (async () => {
      try {
        const token = await user.getIdToken();
        if (cancelled) return;
        const resp = await fetch('/api/admin/auth/verify', {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
          },
          cache: 'no-store',
          signal: controller.signal,
        });
        const data = (await resp.json().catch(() => ({}))) as {
          authorized?: boolean;
          isMainAdmin?: boolean;
          code?: string;
        };
        if (!resp.ok) {
          if (!cancelled) {
            setServerAdminStatus({
              uid: user.uid,
              authorized: false,
              isMainAdmin: false,
            });
          }
          return;
        }
        if (!cancelled) {
          setServerAdminStatus({
            uid: user.uid,
            authorized: data.authorized === true,
            isMainAdmin: data.isMainAdmin === true,
          });
        }
      } catch {
        if (!cancelled) {
          setServerAdminStatus((prev) =>
            prev && prev.uid === user.uid
              ? prev
              : {
                  uid: user.uid,
                  authorized: isMainAdminEmail(user.email),
                  isMainAdmin: isMainAdminEmail(user.email),
                }
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [authReady, user, authRevision]);

  const serverAdminVerified = Boolean(
    user?.emailVerified &&
      serverAdminStatus &&
      serverAdminStatus.uid === user.uid &&
      serverAdminStatus.authorized
  );

  const isMainAdmin = useMemo(() => {
    if (!user?.emailVerified) return false;
    if (isMainAdminEmail(user.email)) return true;
    return Boolean(serverAdminVerified && serverAdminStatus?.isMainAdmin);
  }, [user, authRevision, serverAdminVerified, serverAdminStatus]);

  const isSuperAdmin = useMemo(() => {
    if (!user?.emailVerified) return false;
    if (isMainAdminEmail(user.email)) return true;
    return serverAdminVerified;
  }, [user, authRevision, serverAdminVerified]);

  const isAnyStaff = useMemo(() => {
    return isSuperAdmin;
  }, [isSuperAdmin]);

  const hasStaffPermission = (_roles: StaffRoleType[]) => {
    return isSuperAdmin;
  };

  const initializeCatalogSchema = async (force = false) => {
    const canWrite = Boolean(user?.emailVerified && isSuperAdmin);
    await initializeCatalogCollections({ force, allowSeedWrites: canWrite });
  };

  // Seed structural categories/subcategories only when a verified admin signs in
  // (guest visitors already load categories, subcategories, and products via subscribeStorefrontCatalog).
  useEffect(() => {
    if (!user?.emailVerified || !isSuperAdmin) return;
    initializeCatalogCollections({
      force: false,
      allowSeedWrites: true,
    }).catch(() => {});
  }, [user?.uid, user?.emailVerified, isSuperAdmin]);

  const isApprovedWholesale = useMemo(
    () =>
      !RETAIL_ONLY_MODE &&
      Boolean(user?.emailVerified && userAccount?.accountType === 'wholesale' && userAccount?.approvalStatus === 'approved'),
    [user, userAccount]
  );

  const isApprovedReseller = useMemo(
    () =>
      !RETAIL_ONLY_MODE &&
      Boolean(user?.emailVerified && userAccount?.accountType === 'reseller' && userAccount?.approvalStatus === 'approved'),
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
            contactEmail: sanitizePublicSupportEmail(data.contactEmail),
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

  // Load trade tier pricing ONLY if Retail-Only mode is disabled and user is authorized wholesale/reseller/staff
  useEffect(() => {
    if (RETAIL_ONLY_MODE || products.length === 0) {
      setTierPricing({});
      return;
    }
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
    const cleanCart = sanitizeCartList(nextCart);
    try {
      localStorage.setItem('nz_cart', JSON.stringify(cleanCart));
    } catch {
      // Ignore storage quota or restricted storage environments
    }
    if (user) {
      void (async () => {
        try {
          await setDoc(
            doc(db, 'carts', user.uid),
            {
              userId: user.uid,
              items: cleanCart,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          );
        } catch {
          // Non-fatal: cart remains preserved locally and in React state
        }
      })();
    }
  };

  const addToCart = (item: CartItem) => {
    const cleanItem = sanitizeCartItem(item);
    if (!cleanItem) {
      showToast(language === 'ur' ? 'یہ پروڈکٹ کارٹ میں شامل نہیں ہو سکی۔' : 'Unable to add this item to cart.', 'error');
      return;
    }

    const prev = cartRef.current;
    const idx = prev.findIndex((x) =>
      cartItemMatches(x, cleanItem.productId, cleanItem.variant, cleanItem.color)
    );
    const next =
      idx >= 0
        ? prev.map((x, i) =>
            i === idx
              ? {
                  ...x,
                  quantity: x.quantity + cleanItem.quantity,
                  unitPrice: cleanItem.unitPrice,
                  ...(cleanItem.imageUrl ? { imageUrl: cleanItem.imageUrl } : {}),
                }
              : x
          )
        : [...prev, cleanItem];

    cartRef.current = next;
    setCart(next);
    persistCart(next);
    setCartDrawerOpen(true);
    showToast(language === 'ur' ? 'پروڈکٹ بیگ میں شامل ہو گئی' : 'Added to your NikZorah bag', 'success');
  };

  const updateCartQty = (productId: string, variant: string | undefined, color: string | undefined, qty: number) => {
    const safeQty = Number.isFinite(qty) ? Math.floor(qty) : 0;
    const prev = cartRef.current;
    const next =
      safeQty <= 0
        ? prev.filter((x) => !cartItemMatches(x, productId, variant, color))
        : prev.map((x) =>
            cartItemMatches(x, productId, variant, color) ? { ...x, quantity: safeQty } : x
          );
    cartRef.current = next;
    setCart(next);
    persistCart(next);
  };

  const removeFromCart = (productId: string, variant?: string, color?: string) => {
    const next = cartRef.current.filter((x) => !cartItemMatches(x, productId, variant, color));
    cartRef.current = next;
    setCart(next);
    persistCart(next);
  };

  const persistSaved = (nextSaved: CartItem[]) => {
    try {
      localStorage.setItem('nz_saved_later', JSON.stringify(sanitizeCartList(nextSaved)));
    } catch {
      // Ignore storage quota errors
    }
  };

  const saveForLater = (item: CartItem) => {
    const cleanItem = sanitizeCartItem(item);
    if (!cleanItem) return;
    removeFromCart(cleanItem.productId, cleanItem.variant, cleanItem.color);
    const prev = savedForLaterRef.current;
    const exists = prev.some((x) =>
      cartItemMatches(x, cleanItem.productId, cleanItem.variant, cleanItem.color)
    );
    const next = exists ? prev : [cleanItem, ...prev].slice(0, 30);
    savedForLaterRef.current = next;
    setSavedForLater(next);
    persistSaved(next);
    showToast(language === 'ur' ? 'بعد کے لیے محفوظ کر لیا گیا' : 'Saved for later', 'info');
  };

  const removeSavedForLater = (productId: string, variant?: string, color?: string) => {
    const next = savedForLaterRef.current.filter(
      (x) => !cartItemMatches(x, productId, variant, color)
    );
    savedForLaterRef.current = next;
    setSavedForLater(next);
    persistSaved(next);
  };

  const moveSavedToCart = (item: CartItem) => {
    removeSavedForLater(item.productId, item.variant, item.color);
    addToCart(item);
  };

  const clearCart = () => {
    cartRef.current = [];
    setCart([]);
    persistCart([]);
  };

  const toggleWishlist = async (productId: string) => {
    const next = wishlistIds.includes(productId)
      ? wishlistIds.filter((id) => id !== productId)
      : [...wishlistIds, productId];
    setWishlistIds(next);
    localStorage.setItem('nz_wishlist', JSON.stringify(next));
    if (user) {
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

  const openAiWithPrompt = useCallback((prompt: string) => {
    setAiPromptPreset(prompt);
    setAiOpen(true);
  }, []);

  const logout = async () => {
    const active = auth.currentUser;
    if (active && isSuperAdmin) {
      await sendAdminAuditEvent(active, {
        action: 'admin_logout',
        targetPath: 'admin/session',
        summary: 'Admin signed out cleanly',
        result: 'success',
      });
    }
    await fetch('/api/customer/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
    }).catch(() => {});
    await signOut(auth);
    setCustomerVerifiedSession({ checked: true, verified: false });
    showToast(language === 'ur' ? 'آپ سائن آؤٹ ہو چکے ہیں' : 'Signed out successfully', 'info');
  };

  const getEffectivePrice = (product: ProductDoc) => {
    const baseRetail =
      typeof product.retailPrice === 'number' && Number.isFinite(product.retailPrice)
        ? product.retailPrice
        : 0;
    if (!RETAIL_ONLY_MODE) {
      const tiers = tierPricing[product.id];
      if (isApprovedWholesale && tiers?.wholesale) {
        return {
          price: tiers.wholesale.price,
          originalPrice: baseRetail,
          tier: 'wholesale' as const,
        };
      }
      if (isApprovedReseller && tiers?.reseller) {
        return {
          price: tiers.reseller.price,
          originalPrice: baseRetail,
          tier: 'reseller' as const,
          suggestedSellingPrice: tiers.reseller.suggestedSellingPrice,
        };
      }
    }
    const hasSale =
      typeof product.salePrice === 'number' &&
      product.salePrice > 0 &&
      (baseRetail === 0 || product.salePrice < baseRetail);
    return {
      price: hasSale ? (product.salePrice as number) : baseRetail,
      originalPrice: hasSale ? baseRetail : product.originalPrice,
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

  const featureFlags = useMemo(
    () => resolveFeatureFlags(publicSettings.featureFlags),
    [publicSettings.featureFlags]
  );

  const contextValue = useMemo<AppContextValue>(
    () => ({
      language,
      setLanguage,
      theme,
      setTheme,
      toggleTheme,
      t,
      user,
      authReady,
      refreshAuthUser,
      customerVerifiedSession,
      refreshCustomerVerificationSession,
      userAccount,
      privateProfile,
      staffRole,
      isMainAdmin,
      isSuperAdmin,
      serverAdminVerified,
      isAnyStaff,
      hasStaffPermission,
      isApprovedWholesale,
      isApprovedReseller,
      publicSettings,
      featureFlags,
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
    }),
    [
      language,
      theme,
      t,
      user,
      authReady,
      customerVerifiedSession,
      refreshCustomerVerificationSession,
      userAccount,
      privateProfile,
      staffRole,
      isMainAdmin,
      isSuperAdmin,
      serverAdminVerified,
      isAnyStaff,
      isApprovedWholesale,
      isApprovedReseller,
      publicSettings,
      featureFlags,
      categories,
      subcategories,
      activeCategories,
      featuredCategories,
      collections,
      products,
      catalogLoading,
      tierPricing,
      banners,
      reviews,
      knowledgeBase,
      cart,
      savedForLater,
      wishlistIds,
      recentlyViewedIds,
      searchHistory,
      cartDrawerOpen,
      aiOpen,
      aiPromptPreset,
      openAiWithPrompt,
      toast,
      policyDocs,
      publicationInfo,
      cookieConsent,
      cookieBannerOpen,
    ]
  );

  return (
    <AppContext.Provider value={contextValue}>
      {children}
    </AppContext.Provider>
  );
};

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
