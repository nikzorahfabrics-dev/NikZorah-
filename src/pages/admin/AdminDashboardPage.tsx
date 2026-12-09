import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  LayoutDashboard,
  Package,
  ShoppingBag,
  Users,
  Shield,
  Megaphone,
  FileText,
  Headphones,
  DollarSign,
  Settings,
  ClipboardList,
  Layers,
  Search,
  Bell,
  Plus,
  ExternalLink,
  Sun,
  Moon,
  Star,
  Menu,
  X,
  TrendingUp,
  ChevronRight,
  LogOut,
  CheckCircle2,
  Clock,
  Sparkles,
  Activity,
  Languages,
  RefreshCw,
  AlertTriangle,
  Download,
  Trash2,
  Upload,
} from 'lucide-react';
import { sendEmailVerification } from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { useApp } from '../../contexts/AppContext';
import {
  auth,
  db,
  formatFirestoreErrorMessage,
  handleFirestoreError,
  OperationType,
  resolveFirebaseUserEmail,
} from '../../lib/firebase';
import { apiFetch } from '../../lib/apiClient';
import { updateProductInventoryStock } from '../../lib/firestore';
import { AdminReauthModal } from '../../components/admin/AdminReauthModal';
import { sendAdminAuditEvent } from '../../lib/adminSecurityClient';
import { BrandLogo } from '../../components/BrandLogo';
import {
  ADMIN_NOTIFICATION_EMAIL,
  FREE_DELIVERY_MIN_TOTAL_UNITS,
  PRIMARY_ADMIN_EMAIL,
  PUBLIC_SUPPORT_EMAIL,
  RETURN_COMPLAINT_DEADLINE_HOURS,
  sanitizePublicSupportEmail,
  STANDARD_DELIVERY_CHARGE_PKR,
} from '../../../shared/businessPolicy';
import {
  DEFAULT_FEATURE_FLAGS,
  DEFAULT_MANUAL_COURIER_OPTIONS,
  resolveFeatureFlags,
  type IntegrationFeatureFlags,
} from '../../config/featureFlags';
const AdminCategoriesTab = lazy(() =>
  import('./AdminCatalogAndOrders').then((m) => ({ default: m.AdminCategoriesTab }))
);
const AdminOrdersTab = lazy(() =>
  import('./AdminCatalogAndOrders').then((m) => ({ default: m.AdminOrdersTab }))
);
const AdminProductsTab = lazy(() =>
  import('./AdminCatalogAndOrders').then((m) => ({ default: m.AdminProductsTab }))
);
const AiProductAssistantTab = lazy(() =>
  import('../../components/admin/AiProductAssistantTab').then((m) => ({ default: m.AiProductAssistantTab }))
);
const SalesOverviewDashboard = lazy(() =>
  import('../../components/admin/SalesOverviewDashboard').then((m) => ({ default: m.SalesOverviewDashboard }))
);
const AdminPoliciesManager = lazy(() =>
  import('../../components/admin/AdminPoliciesManager').then((m) => ({ default: m.AdminPoliciesManager }))
);
const AdminSupportRequestsPanel = lazy(() =>
  import('../../components/admin/AdminSupportRequestsPanel').then((m) => ({ default: m.AdminSupportRequestsPanel }))
);
const PerformanceMonitorPanel = lazy(() =>
  import('../../components/admin/PerformanceMonitorPanel').then((m) => ({ default: m.PerformanceMonitorPanel }))
);
const AdminTeamPanel = lazy(() =>
  import('../../components/admin/AdminTeamPanel').then((m) => ({ default: m.AdminTeamPanel }))
);
const AdminSecurityRecoveryPanel = lazy(() =>
  import('../../components/admin/AdminSecurityRecoveryPanel').then((m) => ({
    default: m.AdminSecurityRecoveryPanel,
  }))
);

const AdminTabLoader: React.FC = () => (
  <div className="min-h-[240px] flex items-center justify-center rounded-2xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10">
    <div className="w-6 h-6 rounded-full border-2 border-[#E5E7EB] border-t-[#6366F1] animate-spin" />
  </div>
);
import { getLocalizedProductTitle, getProductCardThumbUrl } from '../../lib/i18nHelpers';
import type {
  BannerDoc,
  CancellationRequestDoc,
  CategoryDoc,
  ComplaintDoc,
  CouponDoc,
  ExpenseDoc,
  OrderDoc,
  ProductDoc,
  ReturnRequestDoc,
  ReviewDoc,
  StaffRoleDoc,
  SupportTicketDoc,
} from '../../types/nikzorah';

type AdminTab =
  | 'overview'
  | 'ai-assistant'
  | 'orders'
  | 'products'
  | 'categories'
  | 'inventory'
  | 'customers'
  | 'finance'
  | 'marketing'
  | 'reviews'
  | 'support'
  | 'performance'
  | 'content'
  | 'staff'
  | 'integrations'
  | 'audit';

function toMillis(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (typeof ts === 'object' && ts !== null && 'toMillis' in ts && typeof (ts as any).toMillis === 'function') {
    return (ts as any).toMillis();
  }
  if (typeof ts === 'object' && ts !== null && 'seconds' in ts) {
    return Number((ts as any).seconds) * 1000;
  }
  return 0;
}

const cardCls =
  'rounded-2xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10 shadow-[0_1px_2px_rgba(16,24,40,0.04)]';
const inputCls =
  'px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-white/10 bg-white dark:bg-[#0D1117] text-[#1E242B] dark:text-white focus:outline-none focus:border-[#6366F1]';
const primaryBtnCls =
  'inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#6366F1] hover:bg-[#4F46E5] text-white transition-colors';

export const AdminDashboardPage: React.FC = () => {
  const {
    user,
    authReady,
    refreshAuthUser,
    isAnyStaff,
    serverAdminChecking,
    isMainAdmin,
    isSuperAdmin,
    hasStaffPermission,
    publicSettings,
    featureFlags,
    theme,
    toggleTheme,
    language,
    setLanguage,
    logout,
    showToast,
  } = useApp();
  const isUr = language === 'ur';

  const [serverVerifyState, setServerVerifyState] = useState<'idle' | 'verifying' | 'verified' | 'denied'>('idle');
  const [serverVerifyError, setServerVerifyError] = useState<string | null>(null);
  const [serverVerifyInfo, setServerVerifyInfo] = useState<{
    uid: string;
    email: string;
    emailVerified: boolean;
    isMainAdmin: boolean;
    role: string;
    adminEnvMismatch: boolean;
    supportEmail: string;
  } | null>(null);
  const [verifyNonce, setVerifyNonce] = useState(0);
  const [verifyingAction, setVerifyingAction] = useState(false);

  const [tab, setTab] = useState<AdminTab>('overview');
  const [customerExportBusy, setCustomerExportBusy] = useState<'csv' | 'json' | null>(null);
  const [pendingReauthAction, setPendingReauthAction] = useState<{
    label: string;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [securityAlerts, setSecurityAlerts] = useState<
    Array<{
      id: string;
      type: string;
      severity: string;
      attemptedEmail?: string;
      actorEmail?: string;
      summary: string;
      count?: number;
      status: string;
      createdAt?: string;
    }>
  >([]);
  const [deletionRequests, setDeletionRequests] = useState<
    Array<{
      id: string;
      uid: string;
      email?: string;
      phone?: string;
      status: string;
      reason?: string;
      requestedAt?: string;
      reviewedByEmail?: string;
      executedAt?: string;
    }>
  >([]);
  const [staffSecurityLoading, setStaffSecurityLoading] = useState(false);
  const [staffSecurityActionId, setStaffSecurityActionId] = useState<string | null>(null);
  const [editingProduct, setEditingProduct] = useState<ProductDoc | null>(null);
  const [sidebarSearch, setSidebarSearch] = useState('');
  const [headerSearch, setHeaderSearch] = useState('');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [activityFilter, setActivityFilter] = useState<'all' | 'today'>('all');

  const [allCategories, setAllCategories] = useState<CategoryDoc[]>([]);
  const [allProducts, setAllProducts] = useState<ProductDoc[]>([]);
  const [orders, setOrders] = useState<OrderDoc[]>([]);
  const [staffRoles, setStaffRoles] = useState<StaffRoleDoc[]>([]);
  const [coupons, setCoupons] = useState<CouponDoc[]>([]);
  const [banners, setBanners] = useState<BannerDoc[]>([]);
  const [reviews, setReviews] = useState<ReviewDoc[]>([]);
  const [tickets, setTickets] = useState<SupportTicketDoc[]>([]);
  const [complaints, setComplaints] = useState<ComplaintDoc[]>([]);
  const [returnRequests, setReturnRequests] = useState<ReturnRequestDoc[]>([]);
  const [cancellationRequests, setCancellationRequests] = useState<CancellationRequestDoc[]>([]);
  const [expenses, setExpenses] = useState<ExpenseDoc[]>([]);
  const [auditLogs, setAuditLogs] = useState<
    Array<{ id: string; actorUid: string; action: string; summary?: string; createdAt?: unknown }>
  >([]);
  const [integrationStatus, setIntegrationStatus] = useState<Record<string, any> | null>(null);

  // Forms state
  const [cmsForm, setCmsForm] = useState(publicSettings);
  const [courierOptionsText, setCourierOptionsText] = useState(() =>
    (publicSettings.manualCourierOptions || DEFAULT_MANUAL_COURIER_OPTIONS).join(', ')
  );
  const [savingFlags, setSavingFlags] = useState(false);
  const [newCoupon, setNewCoupon] = useState({ code: '', discountType: 'percentage', value: 10, minOrderAmount: 0 });
  const [newBanner, setNewBanner] = useState({ titleEn: '', titleUr: '', subtitleEn: '', linkUrl: '/shop' });
  const [newExpense, setNewExpense] = useState({
    category: 'Product Purchase',
    description: '',
    amount: 0,
    date: new Date().toISOString().slice(0, 10),
  });
  const [ticketReplyText, setTicketReplyText] = useState<Record<string, string>>({});

  useEffect(() => {
    setCmsForm(publicSettings);
    setCourierOptionsText(
      (publicSettings.manualCourierOptions || DEFAULT_MANUAL_COURIER_OPTIONS).join(', ')
    );
  }, [publicSettings]);

  const recordAudit = (action: string, targetPath: string, summary: string) => {
    if (!user) return;
    addDoc(collection(db, 'auditLogs'), {
      actorUid: user.uid,
      action,
      targetPath,
      summary,
      createdAt: serverTimestamp(),
    }).catch(() => {});
  };

  useEffect(() => {
    if (!authReady) return;
    if (!user || !isAnyStaff) {
      setServerVerifyState('idle');
      setServerVerifyError(null);
      setServerVerifyInfo(null);
      return;
    }

    let cancelled = false;
    setServerVerifyState('verifying');
    setServerVerifyError(null);

    (async () => {
      try {
        const freshToken = await user.getIdToken(true);
        const resp = await apiFetch('/api/admin/auth/verify', {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${freshToken}`,
            Accept: 'application/json',
          },
          cache: 'no-store',
        });
        const data = (await resp.json().catch(() => ({}))) as {
          authorized?: boolean;
          role?: string;
          isMainAdmin?: boolean;
          uid?: string;
          email?: string;
          emailVerified?: boolean;
          adminEnvMismatch?: boolean;
          supportEmail?: string;
          code?: string;
          error?: string;
        };

        if (cancelled) return;

        if (
          resp.ok &&
          data.authorized === true &&
          data.emailVerified === true
        ) {
          setServerVerifyInfo({
            uid: String(data.uid || user.uid),
            email: String(
              data.email ||
                resolveFirebaseUserEmail(user) ||
                resolveFirebaseUserEmail(auth.currentUser) ||
                (data.isMainAdmin ? PRIMARY_ADMIN_EMAIL : '')
            ),
            emailVerified: true,
            isMainAdmin: Boolean(data.isMainAdmin),
            role: String(data.role || (isMainAdmin ? 'main_admin' : 'secondary_admin')),
            adminEnvMismatch: Boolean(data.adminEnvMismatch),
            supportEmail: String(data.supportEmail || PUBLIC_SUPPORT_EMAIL),
          });
          setServerVerifyState('verified');
        } else {
          setServerVerifyError(
            data.error ||
              `Server authorization denied for ${resolveFirebaseUserEmail(user) || user.uid}. Only authorized NikZorah Admin accounts are permitted.`
          );
          setServerVerifyState('denied');
        }
      } catch (err) {
        if (cancelled) return;
        setServerVerifyError(
          err instanceof Error ? err.message : 'Unable to verify Admin session with backend API.'
        );
        setServerVerifyState('denied');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authReady, user, isAnyStaff, verifyNonce]);

  useEffect(() => {
    if (tab !== 'customers' || serverVerifyState !== 'verified') return;
    const activeUser = auth.currentUser || user;
    if (!activeUser) return;
    void sendAdminAuditEvent(activeUser, {
      action: 'customer_view',
      targetPath: 'admin/customers',
      summary: `Viewed Verified Customers directory (${topCustomers.length} entries)`,
    });
  }, [tab, serverVerifyState]);

  const loadStaffSecurityData = async () => {
    const activeUser = auth.currentUser || user;
    if (!activeUser || serverVerifyState !== 'verified') return;
    setStaffSecurityLoading(true);
    try {
      const token = await activeUser.getIdToken();
      const [alertsResp, delResp] = await Promise.all([
        apiFetch('/api/admin/security-alerts', {
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
          cache: 'no-store',
        }),
        apiFetch('/api/admin/deletion-requests', {
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
          cache: 'no-store',
        }),
      ]);
      if (alertsResp.ok) {
        const aJson = (await alertsResp.json().catch(() => ({}))) as { alerts?: typeof securityAlerts };
        if (Array.isArray(aJson.alerts)) setSecurityAlerts(aJson.alerts);
      }
      if (delResp.ok) {
        const dJson = (await delResp.json().catch(() => ({}))) as { requests?: typeof deletionRequests };
        if (Array.isArray(dJson.requests)) setDeletionRequests(dJson.requests);
      }
    } catch {
      // Non-blocking
    } finally {
      setStaffSecurityLoading(false);
    }
  };

  useEffect(() => {
    if (tab !== 'staff' || serverVerifyState !== 'verified') return;
    void loadStaffSecurityData();
  }, [tab, serverVerifyState]);

  useEffect(() => {
    if (!isAnyStaff || serverVerifyState !== 'verified') return;

    const unsubs: Array<() => void> = [];

    if (hasStaffPermission(['product_manager', 'inventory_manager'])) {
      unsubs.push(
        onSnapshot(
          collection(db, 'categories'),
          (snap) => {
            const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CategoryDoc, 'id'>) }));
            list.sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
            setAllCategories(list);
          },
          () => {}
        ),
        onSnapshot(
          collection(db, 'products'),
          (snap) => {
            setAllProducts(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProductDoc, 'id'>) })));
          },
          () => {}
        )
      );
    }

    if (hasStaffPermission(['order_manager', 'accountant', 'customer_support'])) {
      unsubs.push(
        onSnapshot(
          collection(db, 'orders'),
          (snap) => {
            const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<OrderDoc, 'id'>) }));
            list.sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
            setOrders(list);
          },
          () => {}
        )
      );
    }

    if (isSuperAdmin) {
      unsubs.push(
        onSnapshot(
          collection(db, 'staffRoles'),
          (snap) => {
            setStaffRoles(snap.docs.map((d) => ({ ...(d.data() as StaffRoleDoc), uid: d.id })));
          },
          () => {}
        ),
        onSnapshot(
          collection(db, 'reviews'),
          (snap) => {
            const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ReviewDoc, 'id'>) }));
            list.sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
            setReviews(list);
          },
          () => {}
        ),
        onSnapshot(
          query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc')),
          (snap) => {
            setAuditLogs(snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })));
          },
          () => {}
        )
      );
    }

    if (hasStaffPermission(['marketing_manager'])) {
      unsubs.push(
        onSnapshot(
          collection(db, 'coupons'),
          (snap) => {
            setCoupons(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CouponDoc, 'id'>) })));
          },
          () => {}
        ),
        onSnapshot(
          collection(db, 'banners'),
          (snap) => {
            setBanners(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BannerDoc, 'id'>) })));
          },
          () => {}
        )
      );
    }

    if (hasStaffPermission(['customer_support'])) {
      unsubs.push(
        onSnapshot(
          collection(db, 'supportTickets'),
          (snap) => {
            setTickets(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SupportTicketDoc, 'id'>) })));
          },
          () => {}
        ),
        onSnapshot(
          collection(db, 'complaints'),
          (snap) => {
            const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ComplaintDoc, 'id'>) }));
            list.sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
            setComplaints(list);
          },
          () => {}
        )
      );
    }

    if (hasStaffPermission(['customer_support', 'order_manager'])) {
      unsubs.push(
        onSnapshot(
          collection(db, 'returnRequests'),
          (snap) => {
            const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ReturnRequestDoc, 'id'>) }));
            list.sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
            setReturnRequests(list);
          },
          () => {}
        ),
        onSnapshot(
          collection(db, 'cancellationRequests'),
          (snap) => {
            const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CancellationRequestDoc, 'id'>) }));
            list.sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
            setCancellationRequests(list);
          },
          () => {}
        )
      );
    }

    if (hasStaffPermission(['accountant'])) {
      unsubs.push(
        onSnapshot(
          collection(db, 'expenses'),
          (snap) => {
            setExpenses(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ExpenseDoc, 'id'>) })));
          },
          () => {}
        )
      );
    }

    let cancelledIntegrations = false;
    (async () => {
      try {
        const token = user ? await user.getIdToken() : '';
        if (!token || cancelledIntegrations) return;
        const resp = await apiFetch('/api/integrations/status', {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
          },
          cache: 'no-store',
        });
        if (!resp.ok || cancelledIntegrations) return;
        const d = await resp.json();
        if (!cancelledIntegrations) {
          setIntegrationStatus(d);
        }
      } catch {
        // Non-blocking integration telemetry read
      }
    })();

    return () => {
      cancelledIntegrations = true;
      unsubs.forEach((u) => u());
    };
  }, [isAnyStaff, isSuperAdmin, serverVerifyState, user]);

  // Real Financial & Order Metrics
  const metrics = useMemo(() => {
    const validOrders = orders.filter((o) => o.orderStatus !== 'Cancelled' && o.orderStatus !== 'Returned');
    const orderValueTotal = validOrders.reduce((s, o) => s + o.total, 0);
    const collectedRevenue = orders
      .filter((o) => o.paymentStatus === 'Paid' && o.orderStatus !== 'Cancelled' && o.orderStatus !== 'Refunded')
      .reduce((s, o) => s + o.total, 0);
    const codPending = orders
      .filter((o) => o.paymentMethod === 'COD' && o.paymentStatus === 'Unpaid' && o.orderStatus !== 'Cancelled')
      .reduce((s, o) => s + o.total, 0);
    const refundedTotal = orders
      .filter((o) => o.paymentStatus === 'Refunded' || o.orderStatus === 'Refunded')
      .reduce((s, o) => s + o.total, 0);
    const expensesTotal = expenses.reduce((s, e) => s + e.amount, 0);
    const netProfit = collectedRevenue - expensesTotal;

    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    const weeklySales = validOrders
      .filter((o) => now - toMillis(o.createdAt) <= 7 * dayMs)
      .reduce((s, o) => s + o.total, 0);
    const monthlySales = validOrders
      .filter((o) => now - toMillis(o.createdAt) <= 30 * dayMs)
      .reduce((s, o) => s + o.total, 0);

    const deliveredOrders = orders.filter((o) => o.orderStatus === 'Delivered').length;
    const deliveryRate = orders.length > 0 ? Math.round((deliveredOrders / orders.length) * 100) : 0;

    return {
      orderValueTotal,
      collectedRevenue,
      codPending,
      refundedTotal,
      expensesTotal,
      netProfit,
      weeklySales,
      monthlySales,
      pendingOrders: orders.filter((o) => o.orderStatus === 'Pending').length,
      deliveredOrders,
      deliveryRate,
      cancelledOrders: orders.filter((o) => o.orderStatus === 'Cancelled').length,
      cancelReturnRequests: orders.filter((o) => o.cancellationRequested || o.returnRequested).length,
      publishedProducts: allProducts.filter((p) => p.published).length,
      lowStock: allProducts.filter(
        (p) =>
          typeof p.stockQuantity === 'number' &&
          p.stockQuantity > 0 &&
          p.stockQuantity <= (p.lowStockThreshold || 5)
      ).length,
      outOfStock: allProducts.filter(
        (p) => typeof p.stockQuantity === 'number' && p.stockQuantity <= 0
      ).length,
    };
  }, [orders, expenses, allProducts]);

  // Real 7-day sales curve from Firestore orders
  const salesChart = useMemo(() => {
    const days = 7;
    const now = new Date();
    const buckets: Array<{ label: string; value: number }> = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(now);
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - i);
      const start = d.getTime();
      const end = start + 24 * 60 * 60 * 1000;
      const sum = orders
        .filter((o) => {
          if (o.orderStatus === 'Cancelled' || o.orderStatus === 'Returned') return false;
          const ms = toMillis(o.createdAt);
          return ms >= start && ms < end;
        })
        .reduce((s, o) => s + o.total, 0);
      buckets.push({
        label: d.toLocaleDateString('en-PK', { month: 'short', day: 'numeric' }),
        value: sum,
      });
    }
    const maxVal = Math.max(1, ...buckets.map((b) => b.value));
    const width = 560;
    const height = 170;
    const padX = 14;
    const padY = 18;
    const usableW = width - padX * 2;
    const usableH = height - padY * 2;

    const pts = buckets.map((b, idx) => {
      const x = padX + (idx / Math.max(1, buckets.length - 1)) * usableW;
      const y = height - padY - (b.value / maxVal) * usableH;
      return { x, y, ...b };
    });

    const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    const areaPath = `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${(height - padY).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(height - padY).toFixed(1)} Z`;

    return { buckets, pts, linePath, areaPath, width, height, maxVal };
  }, [orders]);

  // Real Top Customers derived strictly from Firestore orders
  const topCustomers = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        name: string;
        email: string;
        phone: string;
        city: string;
        ordersCount: number;
        totalSpent: number;
      }
    >();
    orders.forEach((o) => {
      if (o.orderStatus === 'Cancelled') return;
      const normalizedOrderEmail = typeof o.email === 'string' ? o.email.trim() : '';
      const key = o.userId || o.phone || normalizedOrderEmail || o.customerName;
      const existing = map.get(key) || {
        key,
        name: o.customerName || 'Customer',
        email: normalizedOrderEmail,
        phone: o.phone || '',
        city: o.city || '',
        ordersCount: 0,
        totalSpent: 0,
      };
      if (!existing.email && normalizedOrderEmail) {
        existing.email = normalizedOrderEmail;
      }
      if (!existing.phone && o.phone) {
        existing.phone = o.phone;
      }
      if (!existing.city && o.city) {
        existing.city = o.city;
      }
      existing.ordersCount += 1;
      existing.totalSpent += o.total;
      map.set(key, existing);
    });
    return Array.from(map.values()).sort((a, b) => b.totalSpent - a.totalSpent);
  }, [orders]);

  // Real Recent Activities feed from orders + auditLogs + pending reviews
  const recentActivities = useMemo(() => {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayMs = todayStart.getTime();

    const feed: Array<{ id: string; title: string; subtitle: string; timeMs: number; tone: 'indigo' | 'orange' | 'emerald' }> = [];

    orders.slice(0, 8).forEach((o) => {
      feed.push({
        id: `ord-${o.id}`,
        title: `Order ${o.orderNumber} (${o.orderStatus})`,
        subtitle: `${o.customerName} · PKR ${o.total.toLocaleString()}`,
        timeMs: toMillis(o.createdAt),
        tone: 'indigo',
      });
    });

    auditLogs.slice(0, 8).forEach((a) => {
      feed.push({
        id: `aud-${a.id}`,
        title: a.action.replace(/_/g, ' '),
        subtitle: a.summary || a.actorUid,
        timeMs: toMillis(a.createdAt),
        tone: 'emerald',
      });
    });

    reviews
      .filter((r) => !r.approved)
      .slice(0, 4)
      .forEach((r) => {
        feed.push({
          id: `rev-${r.id}`,
          title: `Review awaiting moderation (${r.rating}★)`,
          subtitle: `${r.authorName}: ${r.comment.slice(0, 48)}`,
          timeMs: toMillis(r.createdAt),
          tone: 'orange',
        });
      });

    feed.sort((a, b) => b.timeMs - a.timeMs);
    const filtered = activityFilter === 'today' ? feed.filter((item) => item.timeMs >= todayMs) : feed;
    return filtered.slice(0, 6);
  }, [orders, auditLogs, reviews, activityFilter]);

  // Top Selling Products sorted by real salesCount
  const topSellingProducts = useMemo(() => {
    const q = headerSearch.trim().toLowerCase();
    const list = allProducts.filter((p) =>
      !q
        ? true
        : `${p.nameEn} ${p.code || ''} ${p.categorySlug || ''}`.toLowerCase().includes(q)
    );
    return [...list].sort((a, b) => (b.salesCount || 0) - (a.salesCount || 0)).slice(0, 10);
  }, [allProducts, headerSearch]);

  if (
    !authReady ||
    (Boolean(user) && serverAdminChecking) ||
    (Boolean(user) && isAnyStaff && (serverVerifyState === 'idle' || serverVerifyState === 'verifying'))
  ) {
    return (
      <div className="min-h-screen bg-[#F8F9FB] dark:bg-[#0D1117] flex items-center justify-center px-4 py-16">
        <div className="max-w-sm w-full p-8 rounded-2xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10 text-center space-y-4 shadow-sm">
          <div className="w-10 h-10 rounded-full border-2 border-[#E5E7EB] border-t-[#6366F1] animate-spin mx-auto" />
          <div className="space-y-1">
            <h1 className="text-base font-semibold text-[#1E242B] dark:text-white">
              {isUr ? 'ایڈمن سیشن کی تصدیق جاری ہے...' : 'Verifying Admin Session'}
            </h1>
            <p className="text-xs text-[#64748B] dark:text-[#9CA3AF]">
              {isUr
                ? 'سرور پر محفوظ فائر بیس ٹوکن چیک کیا جا رہا ہے۔'
                : 'Validating fresh Firebase ID token and server authorization...'}
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (!user || !isAnyStaff || serverVerifyState !== 'verified') {
    const signedInEmail = resolveFirebaseUserEmail(user).toLowerCase();
    const isUnverifiedUser = Boolean(user && !user.emailVerified && !serverVerifyInfo?.emailVerified);
    const isServerDenied = Boolean(user && isAnyStaff && serverVerifyState === 'denied');

    return (
      <div className="min-h-screen bg-[#F8F9FB] dark:bg-[#0D1117] flex items-center justify-center px-4 py-16">
        <div className="max-w-md w-full p-8 rounded-2xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10 text-center space-y-5 shadow-sm">
          <div
            className={`w-12 h-12 rounded-xl flex items-center justify-center mx-auto ${
              user ? 'bg-red-50 text-red-600 dark:bg-red-950/40 dark:text-red-400' : 'bg-[#EEF2FF] text-[#6366F1]'
            }`}
          >
            <Shield className="w-6 h-6" />
          </div>
          <div className="space-y-2">
            {user && (
              <span className="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300 font-mono-tabular">
                403 Forbidden
              </span>
            )}
            <h1 className="text-2xl font-semibold text-[#1E242B] dark:text-white">
              {user
                ? isUr
                  ? 'ایڈمن پینل تک رسائی ممنوع ہے'
                  : 'Admin Access Denied'
                : isUr
                ? 'محفوظ نک زورا ایڈمن پینل'
                : 'Protected NikZorah Admin'}
            </h1>
            <p className="text-xs text-[#64748B] dark:text-[#9CA3AF] leading-relaxed">
              {isServerDenied ? (
                <span>
                  {serverVerifyError || 'Server authorization rejected this Admin session.'}
                </span>
              ) : isUnverifiedUser ? (
                isUr ? (
                  <>
                    آپ کا ای میل (<span className="font-mono-tabular">{user?.email}</span>) ابھی تک تصدیق شدہ نہیں ہے۔ ایڈمن ڈیش بورڈ کھولنے کے لیے اپنا ای میل تصدیق کریں یا گوگل سے سائن ان کریں۔
                  </>
                ) : (
                  <>
                    Your account (<span className="font-mono-tabular">{user?.email || signedInEmail}</span>) requires email verification before Admin access can be checked. Verify your inbox link or sign in with Google.
                  </>
                )
              ) : user ? (
                isUr ? (
                  <>
                    موجودہ اکاؤنٹ (<span className="font-mono-tabular">{user.email || user.uid}</span>) کو ایڈمن پینل تک رسائی کی اجازت نہیں ہے۔ صرف مجاز مین ایڈمن یا منظور شدہ سیکنڈری ایڈمن مجاز ہیں۔
                  </>
                ) : (
                  <>
                    Account <span className="font-mono-tabular font-semibold">{user.email || user.uid}</span> is not authorized for administrative access. Only the Main Admin or an approved Secondary Admin (up to 4 total Admins) is permitted.
                  </>
                )
              ) : isUr ? (
                <>
                  اسٹور مینجمنٹ تک رسائی کے لیے اپنے مجاز نک زورا ایڈمن اکاؤنٹ سے سائن ان کریں۔
                </>
              ) : (
                <>
                  Sign in with an authorized NikZorah administrator account to access store management.
                </>
              )}
            </p>
          </div>
          {isUnverifiedUser && user && (
            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                disabled={verifyingAction}
                onClick={async () => {
                  setVerifyingAction(true);
                  const verified = await refreshAuthUser();
                  setVerifyingAction(false);
                  if (verified) {
                    showToast(
                      isUr ? 'ای میل تصدیق ہو گئی! ایڈمن پینل کھل رہا ہے۔' : 'Email verified! Activating Admin Panel.',
                      'success'
                    );
                    setVerifyNonce((n) => n + 1);
                  } else {
                    showToast(
                      isUr ? 'ای میل ابھی تصدیق نہیں ہوئی۔ ان باکس لنک پر کلک کریں۔' : 'Email not verified yet. Please click the link in your inbox.',
                      'info'
                    );
                  }
                }}
                className={`${primaryBtnCls} justify-center w-full`}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${verifyingAction ? 'animate-spin' : ''}`} />
                <span>{isUr ? 'تصدیق مکمل — اسٹیٹس ریفریش کریں' : "I've Verified — Refresh Status"}</span>
              </button>
              <button
                type="button"
                disabled={verifyingAction}
                onClick={async () => {
                  setVerifyingAction(true);
                  try {
                    await sendEmailVerification(user);
                    showToast(
                      isUr ? 'تصدیقی ای میل دوبارہ بھیج دی گئی۔' : 'Verification email sent.',
                      'success'
                    );
                  } catch {
                    showToast(
                      isUr ? 'دوبارہ بھیجنے سے پہلے ایک منٹ انتظار کریں۔' : 'Please wait a moment before resending verification.',
                      'error'
                    );
                  } finally {
                    setVerifyingAction(false);
                  }
                }}
                className="inline-flex items-center justify-center px-4 py-2 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-white/15 text-[#1E242B] dark:text-white"
              >
                {isUr ? 'تصدیقی ای میل دوبارہ بھیجیں' : 'Resend Verification Email'}
              </button>
            </div>
          )}
          <div className="flex flex-col sm:flex-row gap-2.5 justify-center">
            {isServerDenied && (
              <button
                type="button"
                onClick={() => setVerifyNonce((n) => n + 1)}
                className={primaryBtnCls}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{isUr ? 'دوبارہ تصدیق کریں' : 'Retry Verification'}</span>
              </button>
            )}
            {user ? (
              <button
                type="button"
                onClick={async () => {
                  await logout();
                }}
                className={isServerDenied ? 'inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-white/15 text-[#1E242B] dark:text-white' : primaryBtnCls}
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{isUr ? 'سائن آؤٹ کر کے ایڈمن اکاؤنٹ سے لاگ ان کریں' : 'Sign Out & Switch Account'}</span>
              </button>
            ) : (
              <Link to="/login?redirect=/admin" className={primaryBtnCls}>
                {isUr ? 'ایڈمن سائن ان' : 'Admin Sign In'}
              </Link>
            )}
            <Link
              to="/"
              className="inline-flex items-center justify-center px-4 py-2 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-white/15 text-[#1E242B] dark:text-white"
            >
              {isUr ? 'اسٹور پر واپس جائیں' : 'Return to Store'}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const handleSaveCms = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const parsedCouriers = courierOptionsText
        .split(',')
        .map((c) => c.trim().slice(0, 60))
        .filter(Boolean)
        .slice(0, 8);
      const safeSupportEmail = sanitizePublicSupportEmail(cmsForm.contactEmail);
      const cleanCms = Object.fromEntries(
        Object.entries(cmsForm).filter(([, val]) => val !== undefined)
      );
      await setDoc(
        doc(db, 'appSettings', 'public'),
        {
          ...cleanCms,
          contactEmail: safeSupportEmail,
          featuredCollectionsTitleEn: (cmsForm.featuredCollectionsTitleEn || '').trim(),
          featuredCollectionsTitleUr: (cmsForm.featuredCollectionsTitleUr || '').trim(),
          shippingFeePkr: STANDARD_DELIVERY_CHARGE_PKR,
          freeShippingThresholdPkr: 0,
          manualCourierOptions:
            parsedCouriers.length > 0 ? parsedCouriers : DEFAULT_MANUAL_COURIER_OPTIONS,
          featureFlags: resolveFeatureFlags(cmsForm.featureFlags),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      recordAudit('UPDATE_CMS', 'appSettings/public', 'Updated storefront content, support email & shipping rates');
      void sendAdminAuditEvent(auth.currentUser || user, {
        action: 'settings_update',
        targetPath: 'appSettings/public',
        summary: 'Updated storefront content, support email & shipping rates',
      });
      showToast('Store settings & manual shipping configuration saved.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'appSettings/public');
    }
  };

  const handleToggleFeatureFlag = async (key: keyof IntegrationFeatureFlags, value: boolean) => {
    setSavingFlags(true);
    try {
      const nextFlags: IntegrationFeatureFlags = {
        ...resolveFeatureFlags(featureFlags),
        [key]: value,
      };
      await setDoc(
        doc(db, 'appSettings', 'public'),
        {
          ...publicSettings,
          featureFlags: nextFlags,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      recordAudit('UPDATE_FEATURE_FLAG', 'appSettings/public', `Feature flag ${key} -> ${value}`);
      void sendAdminAuditEvent(auth.currentUser || user, {
        action: 'settings_update',
        targetPath: 'appSettings/public',
        summary: `Feature flag ${key} -> ${value}`,
      });
      showToast(`Integration flag "${key}" ${value ? 'enabled' : 'disabled'}.`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'appSettings/public');
    } finally {
      setSavingFlags(false);
    }
  };

  const handleResetCodOnlyMode = async () => {
    setSavingFlags(true);
    try {
      const codOnlyFlags: IntegrationFeatureFlags = {
        ...DEFAULT_FEATURE_FLAGS,
        cod: true,
        jazzcash: false,
        easypaisa: false,
        stripe: false,
        raast: false,
        tcsCourier: false,
      };
      await setDoc(
        doc(db, 'appSettings', 'public'),
        {
          ...publicSettings,
          featureFlags: codOnlyFlags,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      recordAudit('RESET_COD_ONLY_FLAGS', 'appSettings/public', 'All external gateways/couriers disabled; COD active');
      void sendAdminAuditEvent(auth.currentUser || user, {
        action: 'settings_update',
        targetPath: 'appSettings/public',
        summary: 'Reset integration flags to COD-only mode',
      });
      showToast('COD-only development mode restored (all external APIs disabled).', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'appSettings/public');
    } finally {
      setSavingFlags(false);
    }
  };

  const navTabs: Array<{ id: AdminTab; label: string; icon: any; allow: boolean; badge?: number }> = [
    { id: 'overview', label: isUr ? 'ڈیش بورڈ' : 'Dashboard', icon: LayoutDashboard, allow: true },
    {
      id: 'ai-assistant',
      label: isUr ? 'AI پروڈکٹ مینیجر' : 'AI Product Manager',
      icon: Sparkles,
      allow: hasStaffPermission(['product_manager']),
    },
    {
      id: 'orders',
      label: isUr ? 'آرڈرز' : 'Orders',
      icon: ShoppingBag,
      allow: hasStaffPermission(['order_manager', 'accountant']),
      badge: metrics.pendingOrders > 0 ? metrics.pendingOrders : undefined,
    },
    { id: 'products', label: isUr ? 'مصنوعات' : 'Products', icon: Package, allow: hasStaffPermission(['product_manager']) },
    { id: 'categories', label: isUr ? 'کیٹیگریز' : 'Categories', icon: Layers, allow: hasStaffPermission(['product_manager']) },
    {
      id: 'inventory',
      label: isUr ? 'انوینٹری' : 'Inventory',
      icon: ClipboardList,
      allow: hasStaffPermission(['inventory_manager', 'product_manager']),
      badge: metrics.lowStock + metrics.outOfStock > 0 ? metrics.lowStock + metrics.outOfStock : undefined,
    },
    {
      id: 'customers',
      label: isUr ? 'کسٹمرز' : 'Customers',
      icon: Users,
      allow: hasStaffPermission(['order_manager', 'customer_support']),
    },
    { id: 'finance', label: isUr ? 'مالیات' : 'Finances', icon: DollarSign, allow: hasStaffPermission(['accountant']) },
    { id: 'marketing', label: isUr ? 'ڈسکاؤنٹس' : 'Discounts', icon: Megaphone, allow: hasStaffPermission(['marketing_manager']) },
    {
      id: 'reviews',
      label: isUr ? 'تبصرے' : 'Reviews',
      icon: Star,
      allow: isSuperAdmin,
      badge: reviews.filter((r) => !r.approved).length || undefined,
    },
    {
      id: 'support',
      label: isUr ? 'سپورٹ' : 'Support',
      icon: Headphones,
      allow: hasStaffPermission(['customer_support', 'order_manager']),
      badge:
        complaints.filter((c) => c.status === 'submitted').length +
          returnRequests.filter((r) => r.status === 'submitted').length +
          cancellationRequests.filter((c) => c.status === 'submitted').length +
          tickets.filter((tk) => tk.status === 'open').length || undefined,
    },
    { id: 'performance', label: isUr ? 'پرفارمنس' : 'Performance', icon: Activity, allow: isSuperAdmin },
    { id: 'content', label: isUr ? 'ترتیبات' : 'Settings', icon: FileText, allow: isSuperAdmin },
    { id: 'staff', label: isUr ? 'سیکیورٹی اور رسائی' : 'Access & Security', icon: Shield, allow: isSuperAdmin },
    { id: 'integrations', label: isUr ? 'انٹیگریشنز' : 'Integrations', icon: Settings, allow: isSuperAdmin },
    { id: 'audit', label: isUr ? 'آڈٹ لاگز' : 'Audit Logs', icon: ClipboardList, allow: isSuperAdmin },
  ];

  const visibleNavTabs = navTabs.filter((n) => {
    if (!n.allow) return false;
    if (!sidebarSearch.trim()) return true;
    return n.label.toLowerCase().includes(sidebarSearch.trim().toLowerCase());
  });

  const adminFirstName = (user.displayName || 'Admin').split(' ')[0];
  const alertCount = metrics.pendingOrders + metrics.cancelReturnRequests;

  const SidebarContent = () => (
    <div className="flex flex-col h-full justify-between p-4 bg-white dark:bg-[#161B22] border-r border-[#E5E7EB] dark:border-white/10">
      <div className="space-y-4">
        <div className="flex items-center justify-between px-1">
          <Link to="/" className="inline-flex items-center gap-2">
            <BrandLogo size="sm" />
          </Link>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            className="lg:hidden p-1.5 rounded-lg text-[#64748B] hover:bg-[#F8F9FB]"
            aria-label="Close sidebar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={sidebarSearch}
            onChange={(e) => setSidebarSearch(e.target.value)}
            placeholder={isUr ? 'مینو تلاش کریں...' : 'Search menu...'}
            className="w-full pl-8 pr-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#0D1117] text-[#1E242B] dark:text-white focus:outline-none focus:border-[#6366F1]"
          />
        </div>

        <nav className="space-y-1 max-h-[calc(100vh-270px)] overflow-y-auto pr-1">
          {visibleNavTabs.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setMobileNavOpen(false);
                }}
                className={`w-full flex items-center justify-between px-3 py-2.5 text-xs font-medium rounded-xl transition-all ${
                  active
                    ? 'bg-gradient-to-r from-[#6366F1] to-[#818CF8] text-white shadow-sm'
                    : 'text-[#64748B] dark:text-[#9CA3AF] hover:bg-[#F8F9FB] dark:hover:bg-white/5 hover:text-[#1E242B] dark:hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4" />
                  <span>{item.label}</span>
                </span>
                {item.badge !== undefined && (
                  <span
                    className={`px-1.5 py-0.5 text-[10px] font-semibold rounded-full ${
                      active
                        ? 'bg-white/20 text-white'
                        : 'bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#6366F1]/20 dark:text-[#A5B4FC]'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="pt-4 border-t border-[#E5E7EB] dark:border-white/10 space-y-2">
        <Link
          to="/shop"
          className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-xl text-[#64748B] dark:text-[#9CA3AF] hover:bg-[#F8F9FB] dark:hover:bg-white/5 hover:text-[#1E242B]"
        >
          <span>{isUr ? 'اسٹور فرنٹ دیکھیں' : 'View Storefront'}</span>
          <ExternalLink className="w-3.5 h-3.5" />
        </Link>

        <button
          type="button"
          onClick={toggleTheme}
          className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-xl text-[#64748B] dark:text-[#9CA3AF] hover:bg-[#F8F9FB] dark:hover:bg-white/5"
        >
          <span className="flex items-center gap-2">
            {theme === 'light' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
            <span>
              {theme === 'light'
                ? isUr
                  ? 'ڈارک موڈ'
                  : 'Dark Mode'
                : isUr
                ? 'لائٹ موڈ'
                : 'Light Mode'}
            </span>
          </span>
          <span
            className={`w-8 h-4 rounded-full p-0.5 transition-colors ${
              theme === 'dark' ? 'bg-[#6366F1]' : 'bg-gray-200'
            }`}
          >
            <span
              className={`block w-3 h-3 rounded-full bg-white transition-transform ${
                theme === 'dark' ? 'translate-x-4' : 'translate-x-0'
              }`}
            />
          </span>
        </button>

        <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-full bg-[#EEF2FF] text-[#4F46E5] font-semibold text-xs flex items-center justify-center shrink-0">
              {adminFirstName.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#1E242B] dark:text-white truncate">
                {user.displayName || 'NikZorah Admin'}
              </p>
              <p className="text-[10px] text-[#64748B] truncate">
                {serverVerifyInfo?.email || resolveFirebaseUserEmail(user) || PRIMARY_ADMIN_EMAIL}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => logout()}
            title="Sign Out"
            className="p-1.5 rounded-lg text-[#64748B] hover:text-red-600"
          >
            <LogOut className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8F9FB] dark:bg-[#0D1117] text-[#1E242B] dark:text-white flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        <SidebarContent />
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/40"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="relative w-64 h-full z-10">
            <SidebarContent />
          </div>
        </div>
      )}

      {/* Main Workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top SaaS Bar */}
        <header className="sticky top-0 z-30 bg-white dark:bg-[#161B22] border-b border-[#E5E7EB] dark:border-white/10 px-4 sm:px-8 py-3.5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-[#E5E7EB] dark:border-white/10"
              aria-label="Open admin menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div>
              <h1 className="text-lg sm:text-xl font-semibold text-[#1E242B] dark:text-white">
                {isUr ? `خوش آمدید، ${adminFirstName}` : `Hi, ${adminFirstName}`}
              </h1>
              <p className="text-xs text-[#64748B] dark:text-[#9CA3AF]">
                {isUr ? 'نک زورا اسٹور سپر ایڈمن پینل' : 'NikZorah Store Super Admin'} ·{' '}
                <span dir="ltr" className="font-mono-tabular text-[#1E242B] dark:text-white font-medium">
                  {serverVerifyInfo?.email || PRIMARY_ADMIN_EMAIL}
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="relative hidden sm:block">
              <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={headerSearch}
                onChange={(e) => setHeaderSearch(e.target.value)}
                placeholder={isUr ? 'مصنوعات یا آرڈرز تلاش کریں...' : 'Search products or orders...'}
                className="w-56 pl-8 pr-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#0D1117] focus:outline-none focus:border-[#6366F1]"
              />
            </div>

            <button
              type="button"
              onClick={() => setLanguage(isUr ? 'en' : 'ur')}
              className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-lg border border-[#E5E7EB] dark:border-white/10 hover:border-[#6366F1] bg-[#F8F9FB] dark:bg-[#0D1117]"
              title={isUr ? 'Switch to English' : 'اردو میں تبدیل کریں'}
              aria-label="Toggle language"
            >
              <Languages className="w-3.5 h-3.5 text-[#6366F1]" />
              <span className={!isUr ? 'text-[#1E242B] dark:text-white' : 'text-[#9CA3AF]'}>EN</span>
              <span className="text-[#CBD5E1] dark:text-[#374151]">/</span>
              <span className={isUr ? 'text-[#1E242B] dark:text-white' : 'text-[#9CA3AF]'}>اردو</span>
            </button>

            <button
              type="button"
              onClick={() => setTab('orders')}
              className="relative p-2 rounded-lg border border-[#E5E7EB] dark:border-white/10 hover:bg-[#F8F9FB] dark:hover:bg-white/5"
              title={isUr ? 'زیر التواء آرڈرز اور اطلاعات' : 'Pending orders & alerts'}
            >
              <Bell className="w-4 h-4 text-[#64748B] dark:text-[#9CA3AF]" />
              {alertCount > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#F06A28] text-white text-[10px] font-bold flex items-center justify-center font-mono-tabular">
                  {alertCount > 9 ? '9+' : alertCount}
                </span>
              )}
            </button>

            <Link
              to="/shop"
              className="hidden md:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-white/10 hover:border-[#6366F1]"
            >
              <ExternalLink className="w-3.5 h-3.5 text-[#64748B]" />
              <span>{isUr ? 'اسٹور فرنٹ' : 'Storefront'}</span>
            </Link>

            {hasStaffPermission(['product_manager']) && (
              <button
                type="button"
                onClick={() => {
                  setEditingProduct(null);
                  setTab('ai-assistant');
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#F06A28] hover:bg-[#D9581A] text-white shadow-sm transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isUr ? 'نیا پروڈکٹ شامل کریں' : 'Add Product'}</span>
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-8 space-y-6 max-w-[1440px] w-full mx-auto">
          {tab === 'overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                {/* Left 8 Columns: Overview Performance + Sales Report */}
                <div className="xl:col-span-8 space-y-6">
                  {/* Overview Performance Card */}
                  <section className={`${cardCls} p-5 sm:p-6 space-y-5`}>
                    <div className="flex items-center justify-between">
                      <h2 className="text-base font-semibold text-[#1E242B] dark:text-white">
                        {isUr ? 'مجموعی کارکردگی' : 'Overview Performance'}
                      </h2>
                      <span className="text-[11px] font-medium text-[#64748B]">
                        {isUr ? 'لائیو فائر اسٹور ڈیٹا' : 'Live Firestore Data'}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      {/* Tile 1: Total Revenue */}
                      <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 space-y-3">
                        <div className="flex items-center gap-2.5">
                          <div className="w-9 h-9 rounded-xl bg-[#EEF2FF] text-[#6366F1] flex items-center justify-center">
                            <DollarSign className="w-4 h-4" />
                          </div>
                          <div>
                            <p className="text-[11px] text-[#64748B]">
                              {isUr ? 'وصول شدہ آمدنی' : 'Collected Revenue'}
                            </p>
                            <p className="text-lg font-bold font-mono-tabular text-[#1E242B] dark:text-white">
                              PKR {metrics.collectedRevenue.toLocaleString()}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-[#64748B]">
                            {isUr ? 'کیش آن ڈیلیوری باقی' : 'COD Pending'}
                          </span>
                          <span className="font-mono-tabular font-semibold text-[#6366F1]">
                            PKR {metrics.codPending.toLocaleString()}
                          </span>
                        </div>
                        <div className="flex items-end gap-1.5 h-8 pt-1" dir="ltr">
                          {salesChart.buckets.map((b) => {
                            const pct = Math.max(12, Math.round((b.value / salesChart.maxVal) * 100));
                            return (
                              <div
                                key={b.label}
                                title={`${b.label}: PKR ${b.value.toLocaleString()}`}
                                className="flex-1 rounded-full bg-[#6366F1]/75"
                                style={{ height: `${pct}%` }}
                              />
                            );
                          })}
                        </div>
                      </div>

                      {/* Tile 2: Total Orders */}
                      <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 space-y-3">
                        <div className="flex items-center gap-2.5">
                          <div className="w-9 h-9 rounded-xl bg-[#FFF7ED] text-[#F06A28] flex items-center justify-center">
                            <ShoppingBag className="w-4 h-4" />
                          </div>
                          <div>
                            <p className="text-[11px] text-[#64748B]">
                              {isUr ? 'کل آرڈرز' : 'Total Orders'}
                            </p>
                            <p className="text-lg font-bold font-mono-tabular text-[#1E242B] dark:text-white">
                              {orders.length}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-[#64748B]">
                          <span>
                            {isUr ? 'ڈیلیور شدہ:' : 'Delivered:'} <span className="font-mono-tabular">{metrics.deliveredOrders}</span>
                          </span>
                          <span>
                            {isUr ? 'زیر التواء:' : 'Pending:'} <span className="font-mono-tabular">{metrics.pendingOrders}</span>
                          </span>
                        </div>
                        <div className="flex items-center justify-between pt-1" dir="ltr">
                          <div className="w-full h-2 rounded-full bg-[#E5E7EB] dark:bg-white/10 overflow-hidden">
                            <div
                              className="h-full bg-[#F06A28] rounded-full transition-all"
                              style={{ width: `${metrics.deliveryRate}%` }}
                            />
                          </div>
                          <span className="ml-2 text-[11px] font-mono-tabular font-semibold text-[#1E242B] dark:text-white">
                            {metrics.deliveryRate}%
                          </span>
                        </div>
                      </div>

                      {/* Tile 3: Total Products */}
                      <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 space-y-3">
                        <div className="flex items-center gap-2.5">
                          <div className="w-9 h-9 rounded-xl bg-[#FEF3C7] text-[#D97706] flex items-center justify-center">
                            <Package className="w-4 h-4" />
                          </div>
                          <div>
                            <p className="text-[11px] text-[#64748B]">
                              {isUr ? 'کل مصنوعات' : 'Total Products'}
                            </p>
                            <p className="text-lg font-bold font-mono-tabular text-[#1E242B] dark:text-white">
                              {allProducts.length}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-[#64748B]">
                          <span>
                            {isUr ? 'شائع شدہ:' : 'Published:'} <span className="font-mono-tabular">{metrics.publishedProducts}</span>
                          </span>
                          <span>
                            {isUr ? 'کم/ختم اسٹاک:' : 'Low/Out:'} <span className="font-mono-tabular">{metrics.lowStock + metrics.outOfStock}</span>
                          </span>
                        </div>
                        <div className="flex items-center gap-2 pt-1 text-[11px]">
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-medium">
                            <span className="font-mono-tabular">{allCategories.filter((c) => c.active).length || 2}</span>{' '}
                            {isUr ? 'فعال کیٹیگریز' : 'Active Categories'}
                          </span>
                        </div>
                      </div>
                    </div>
                  </section>

                  {/* Recharts Sales Overview: Daily Order Volume & Top-Selling Categories */}
                  <Suspense fallback={<AdminTabLoader />}>
                    <SalesOverviewDashboard
                      orders={orders}
                      products={allProducts}
                      categories={allCategories}
                      onViewFinance={() => setTab('finance')}
                    />
                  </Suspense>
                </div>

                {/* Right 4 Columns: Top Customers + Recent Activities */}
                <div className="xl:col-span-4 space-y-6">
                  {/* Top Customers */}
                  <section className={`${cardCls} p-5 space-y-4`}>
                    <div className="flex items-center justify-between">
                      <h2 className="text-base font-semibold text-[#1E242B] dark:text-white">
                        {isUr ? 'اہم کسٹمرز' : 'Top Customers'}
                      </h2>
                      <button
                        type="button"
                        onClick={() => setTab('customers')}
                        className="px-2.5 py-1 text-[11px] font-medium rounded-lg border border-[#E5E7EB] dark:border-white/10 hover:border-[#6366F1]"
                      >
                        {isUr ? 'سب دیکھیں' : 'See All'}
                      </button>
                    </div>

                    {topCustomers.length === 0 ? (
                      <p className="text-xs text-[#64748B] py-6 text-center">
                        {isUr
                          ? 'کسٹمر آرڈرز موصول ہونے کے بعد اہم خریدار خود بخود یہاں نظر آئیں گے۔'
                          : 'Top buyers will appear here automatically once real customer orders are placed.'}
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {topCustomers.slice(0, 5).map((c) => (
                          <div key={c.key} className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-9 h-9 rounded-full bg-[#EEF2FF] text-[#4F46E5] font-semibold text-xs flex items-center justify-center shrink-0">
                                {c.name.charAt(0).toUpperCase()}
                              </div>
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-[#1E242B] dark:text-white truncate">
                                  {c.name}
                                </p>
                                <p className="text-[11px] text-[#64748B] truncate">
                                  <span className="font-mono-tabular">{c.ordersCount}</span>{' '}
                                  {isUr ? 'خریداری' : c.ordersCount === 1 ? 'Purchase' : 'Purchases'} · {c.city || (isUr ? 'پاکستان' : 'Pakistan')}
                                  {c.email ? ` · ${c.email}` : ''}
                                </p>
                              </div>
                            </div>
                            <span className="font-mono-tabular text-xs font-semibold text-[#1E242B] dark:text-white shrink-0">
                              PKR {c.totalSpent.toLocaleString()}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  {/* Recent Activities */}
                  <section className={`${cardCls} p-5 space-y-4`}>
                    <div className="flex items-center justify-between">
                      <div>
                        <h2 className="text-base font-semibold text-[#1E242B] dark:text-white">
                          {isUr ? 'حالیہ سرگرمیاں' : 'Recent Activities'}
                        </h2>
                        <p className="text-[11px] text-[#64748B]">
                          <span className="font-mono-tabular">{recentActivities.length}</span>{' '}
                          {isUr ? 'لائیو اسٹور ایونٹس' : 'live store events'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setTab('audit')}
                        className="px-2.5 py-1 text-[11px] font-medium rounded-lg border border-[#E5E7EB] dark:border-white/10 hover:border-[#6366F1]"
                      >
                        {isUr ? 'سب دیکھیں' : 'See All'}
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10">
                      {(['all', 'today'] as const).map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => setActivityFilter(f)}
                          className={`py-1.5 text-xs font-medium rounded-lg capitalize transition-colors ${
                            activityFilter === f
                              ? 'bg-white dark:bg-[#161B22] text-[#1E242B] dark:text-white shadow-xs'
                              : 'text-[#64748B]'
                          }`}
                        >
                          {f === 'all' ? (isUr ? 'تمام حالیہ' : 'All Recent') : isUr ? 'آج' : 'Today'}
                        </button>
                      ))}
                    </div>

                    {recentActivities.length === 0 ? (
                      <p className="text-xs text-[#64748B] py-5 text-center">
                        {isUr ? 'اس فلٹر کے لیے ابھی کوئی سرگرمی ریکارڈ نہیں ہوئی۔' : 'No activity recorded for this filter yet.'}
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {recentActivities.map((act) => (
                          <div key={act.id} className="flex items-start justify-between gap-3">
                            <div className="flex items-start gap-2.5 min-w-0">
                              <div
                                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                                  act.tone === 'indigo'
                                    ? 'bg-[#EEF2FF] text-[#6366F1]'
                                    : act.tone === 'orange'
                                    ? 'bg-[#FFF7ED] text-[#F06A28]'
                                    : 'bg-emerald-50 text-emerald-600'
                                }`}
                              >
                                {act.tone === 'indigo' ? (
                                  <ShoppingBag className="w-3.5 h-3.5" />
                                ) : act.tone === 'orange' ? (
                                  <Star className="w-3.5 h-3.5" />
                                ) : (
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-[#1E242B] dark:text-white truncate">
                                  {act.title}
                                </p>
                                <p className="text-[11px] text-[#64748B] truncate">{act.subtitle}</p>
                              </div>
                            </div>
                            <span className="text-[10px] text-[#64748B] font-mono-tabular shrink-0 flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              {act.timeMs
                                ? new Date(act.timeMs).toLocaleTimeString('en-PK', {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })
                                : isUr
                                ? 'لائیو'
                                : 'Live'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </div>
              </div>

              {/* Bottom Full-Width Table: Top Selling Products */}
              <section className={`${cardCls} overflow-hidden`}>
                <div className="p-5 flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] dark:border-white/10">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-[#6366F1]" />
                    <h2 className="text-base font-semibold text-[#1E242B] dark:text-white">
                      {isUr ? 'زیادہ فروخت ہونے والی مصنوعات' : 'Top Selling Products'}
                    </h2>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={headerSearch}
                        onChange={(e) => setHeaderSearch(e.target.value)}
                        placeholder={isUr ? 'مصنوعات تلاش کریں...' : 'Search Products...'}
                        className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#0D1117]"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setTab('products')}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-white/10 hover:border-[#6366F1]"
                    >
                      {isUr ? 'کیٹلاگ منظم کریں' : 'Manage Catalog'}
                    </button>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-[#F8F9FB] dark:bg-[#0D1117] text-start text-[#64748B] border-b border-[#E5E7EB] dark:border-white/10">
                      <tr>
                        <th className="p-3.5 font-medium">{isUr ? 'پروڈکٹ' : 'Product'}</th>
                        <th className="p-3.5 font-medium">{isUr ? 'کیٹیگری' : 'Category'}</th>
                        <th className="p-3.5 font-medium">{isUr ? 'قیمت' : 'Price'}</th>
                        <th className="p-3.5 font-medium">{isUr ? 'اسٹاک' : 'Stock'}</th>
                        <th className="p-3.5 font-medium">{isUr ? 'فروخت' : 'Sold'}</th>
                        <th className="p-3.5 font-medium">{isUr ? 'اسٹیٹس' : 'Status'}</th>
                        <th className="p-3.5 font-medium"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E7EB] dark:divide-white/10">
                      {topSellingProducts.map((p) => {
                        const title = getLocalizedProductTitle(p, language);
                        const thumbUrl = getProductCardThumbUrl(p);
                        return (
                          <tr key={p.id} className="hover:bg-[#F8F9FB]/60 dark:hover:bg-white/[0.02]">
                            <td className="p-3.5">
                              <div className="flex items-center gap-3">
                                {thumbUrl ? (
                                  <img
                                    src={thumbUrl}
                                    alt={title}
                                    loading="lazy"
                                    className="w-9 h-9 rounded-lg object-cover bg-[#F4F2EE] border border-[#E5E7EB] dark:border-white/10 shrink-0"
                                  />
                                ) : (
                                  <div className="w-9 h-9 rounded-lg bg-[#F4F2EE] dark:bg-white/5 shrink-0" />
                                )}
                                <div>
                                  <p className="font-semibold text-[#1E242B] dark:text-white">{title}</p>
                                  {p.code && (
                                    <p className="font-mono-tabular text-[11px] text-[#64748B]">{p.code}</p>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="p-3.5 capitalize text-[#64748B]">{p.categorySlug || '—'}</td>
                            <td className="p-3.5 font-mono-tabular font-semibold">
                              {((p.salePrice && p.salePrice > 0 ? p.salePrice : p.retailPrice) ?? 0) > 0
                                ? `PKR ${((p.salePrice && p.salePrice > 0 ? p.salePrice : p.retailPrice) ?? 0).toLocaleString()}`
                                : '—'}
                            </td>
                            <td className="p-3.5 font-mono-tabular">
                              {typeof p.stockQuantity === 'number' ? p.stockQuantity : '—'}
                            </td>
                            <td className="p-3.5 font-mono-tabular">{p.salesCount || 0}</td>
                            <td className="p-3.5">
                              <span
                                className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium ${
                                  p.published
                                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                                    : 'bg-gray-100 text-gray-600 dark:bg-white/10 dark:text-gray-300'
                                }`}
                              >
                                {p.published ? (isUr ? 'شائع شدہ' : 'Published') : isUr ? 'ڈرافٹ' : 'Draft'}
                              </span>
                            </td>
                            <td className="p-3.5 text-end">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingProduct(p);
                                  setTab('ai-assistant');
                                }}
                                className="text-[#6366F1] hover:underline inline-flex items-center gap-0.5 font-medium"
                              >
                                <span>{isUr ? 'ترمیم' : 'Edit'}</span>
                                <ChevronRight className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                      {topSellingProducts.length === 0 && (
                        <tr>
                          <td colSpan={7} className="p-8 text-center text-[#64748B]">
                            {isUr
                              ? 'ابھی کوئی پروڈکٹ شامل نہیں کی گئی۔ پہلی پروڈکٹ شامل کرنے کے لیے اوپر "نیا پروڈکٹ شامل کریں" پر کلک کریں۔'
                              : 'No products added yet. Click "Add Product" above to publish your first NikZorah item.'}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}

          {tab === 'ai-assistant' && (
            <Suspense fallback={<AdminTabLoader />}>
              <AiProductAssistantTab
                allProducts={allProducts}
                allCategories={allCategories}
                geminiConfigured={Boolean(integrationStatus?.geminiAi?.configured)}
                editingProduct={editingProduct}
                onClearEditingProduct={() => setEditingProduct(null)}
                onProductSaved={() => {
                  setEditingProduct(null);
                  setTab('products');
                }}
                onAudit={recordAudit}
              />
            </Suspense>
          )}

          {tab === 'categories' && (
            <Suspense fallback={<AdminTabLoader />}>
              <AdminCategoriesTab allCategories={allCategories} onAudit={recordAudit} />
            </Suspense>
          )}

          {tab === 'products' && (
            <Suspense fallback={<AdminTabLoader />}>
              <AdminProductsTab
                allProducts={allProducts}
                allCategories={allCategories}
                searchQuery={headerSearch}
                onAddNewProduct={() => {
                  setEditingProduct(null);
                  setTab('ai-assistant');
                }}
                onEditProduct={(prod) => {
                  setEditingProduct(prod);
                  setTab('ai-assistant');
                }}
                onAudit={recordAudit}
              />
            </Suspense>
          )}

          {tab === 'orders' && (
            <Suspense fallback={<AdminTabLoader />}>
              <AdminOrdersTab orders={orders} searchQuery={headerSearch} onAudit={recordAudit} />
            </Suspense>
          )}

          {tab === 'performance' && (
            <Suspense fallback={<AdminTabLoader />}>
              <PerformanceMonitorPanel allProducts={allProducts} />
            </Suspense>
          )}

          {tab === 'inventory' && (
            <div className="space-y-4">
              <h2 className="text-lg font-semibold text-[#1E242B] dark:text-white">
                {isUr ? 'انوینٹری اسٹاک کنٹرول' : 'Inventory Stock Control'}
              </h2>
              <div className={`${cardCls} overflow-x-auto`}>
                <table className="w-full text-xs">
                  <thead className="bg-[#F8F9FB] dark:bg-[#0D1117] text-start text-[#64748B] border-b border-[#E5E7EB] dark:border-white/10">
                    <tr>
                      <th className="p-3.5 font-medium">SKU</th>
                      <th className="p-3.5 font-medium">{isUr ? 'پروڈکٹ' : 'Product'}</th>
                      <th className="p-3.5 font-medium">{isUr ? 'اسٹاک' : 'Stock'}</th>
                      <th className="p-3.5 font-medium">{isUr ? 'فوری تبدیلی' : 'Quick Adjust'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E7EB] dark:divide-white/10">
                    {allProducts.map((p) => {
                      const currentStock = typeof p.stockQuantity === 'number' ? p.stockQuantity : 0;
                      return (
                      <tr key={p.id}>
                        <td className="p-3.5 font-mono-tabular text-[#64748B]">{p.code || '—'}</td>
                        <td className="p-3.5 font-medium">{getLocalizedProductTitle(p, language)}</td>
                        <td className="p-3.5 font-mono-tabular font-semibold">
                          {typeof p.stockQuantity === 'number' ? p.stockQuantity : '—'}
                        </td>
                        <td className="p-3.5 flex gap-2" dir="ltr">
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await updateProductInventoryStock(p.id, currentStock + 5);
                                await addDoc(collection(db, 'inventoryTransactions'), {
                                  productId: p.id,
                                  delta: 5,
                                  reason: 'Admin quick restock (+5)',
                                  actorUid: user.uid,
                                  createdAt: serverTimestamp(),
                                });
                                showToast(isUr ? 'اسٹاک میں 5 کا اضافہ ہو گیا۔' : 'Stock increased by 5.', 'success');
                              } catch (err) {
                                showToast(formatFirestoreErrorMessage(err), 'error');
                              }
                            }}
                            className="px-3 py-1 rounded-lg bg-[#6366F1] text-white font-medium hover:bg-[#4F46E5]"
                          >
                            +5
                          </button>
                          {currentStock > 0 && (
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await updateProductInventoryStock(p.id, Math.max(0, currentStock - 1));
                                  await addDoc(collection(db, 'inventoryTransactions'), {
                                    productId: p.id,
                                    delta: -1,
                                    reason: 'Admin manual adjustment (-1)',
                                    actorUid: user.uid,
                                    createdAt: serverTimestamp(),
                                  });
                                  showToast(isUr ? 'اسٹاک میں 1 کی کمی کر دی گئی۔' : 'Stock reduced by 1.', 'info');
                                } catch (err) {
                                  showToast(formatFirestoreErrorMessage(err), 'error');
                                }
                              }}
                              className="px-3 py-1 rounded-lg border border-[#E5E7EB] dark:border-white/15 font-medium"
                            >
                              -1
                            </button>
                          )}
                        </td>
                      </tr>
                      );
                    })}
                    {allProducts.length === 0 && (
                      <tr>
                        <td colSpan={4} className="p-8 text-center text-[#64748B]">
                          {isUr ? 'انوینٹری میں ابھی کوئی پروڈکٹ موجود نہیں۔' : 'No products in inventory yet.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'customers' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-[#1E242B] dark:text-white">
                    {isUr ? 'تصدیق شدہ کسٹمرز' : 'Verified Customers'}{' '}
                    (<span className="font-mono-tabular">{topCustomers.length}</span>)
                  </h2>
                  <p className="text-xs text-[#64748B]">
                    {isUr
                      ? 'مکمل اور فعال فائر اسٹور آرڈرز سے براہِ راست تیار کردہ خریداروں کی فہرست۔'
                      : 'Live buyer directory aggregated directly from completed and active Firestore orders.'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {(['csv', 'json'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      disabled={customerExportBusy !== null}
                      onClick={async () => {
                        const activeUser = auth.currentUser || user;
                        if (!activeUser) return;
                        setCustomerExportBusy(fmt);
                        try {
                          const token = await activeUser.getIdToken();
                          const resp = await apiFetch('/api/admin/customers/export', {
                            method: 'POST',
                            headers: {
                              'Content-Type': 'application/json',
                              Authorization: `Bearer ${token}`,
                            },
                            body: JSON.stringify({ format: fmt, scope: 'customers_tab' }),
                          });
                          const data = (await resp.json().catch(() => ({}))) as {
                            ok?: boolean;
                            csv?: string;
                            records?: unknown[];
                            recordCount?: number;
                            error?: string;
                          };
                          if (!resp.ok || !data.ok) {
                            showToast(data.error || 'Customer export failed.', 'error');
                            return;
                          }
                          const content =
                            fmt === 'csv'
                              ? data.csv || ''
                              : JSON.stringify(data.records || [], null, 2);
                          const blob = new Blob([content], {
                            type: fmt === 'csv' ? 'text/csv;charset=utf-8' : 'application/json',
                          });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement('a');
                          a.href = url;
                          a.download = `nikzorah-customers-${new Date().toISOString().slice(0, 10)}.${fmt}`;
                          document.body.appendChild(a);
                          a.click();
                          a.remove();
                          URL.revokeObjectURL(url);
                          showToast(
                            `Exported ${data.recordCount ?? 0} customer records (${fmt.toUpperCase()}) with audit logging.`,
                            'success'
                          );
                        } catch {
                          showToast('Network error during audited customer export.', 'error');
                        } finally {
                          setCustomerExportBusy(null);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-white/15 bg-white dark:bg-[#161B22] text-xs font-medium hover:border-[#6366F1] disabled:opacity-50"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>
                        {customerExportBusy === fmt
                          ? isUr
                            ? 'ایکسپورٹ جاری...'
                            : 'Exporting...'
                          : fmt === 'csv'
                          ? isUr
                            ? 'CSV ایکسپورٹ'
                            : 'Export CSV'
                          : isUr
                          ? 'JSON ایکسپورٹ'
                          : 'Export JSON'}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
              <div className={`${cardCls} overflow-x-auto`}>
                <table className="w-full text-xs">
                  <thead className="bg-[#F8F9FB] dark:bg-[#0D1117] text-start text-[#64748B] border-b border-[#E5E7EB] dark:border-white/10">
                    <tr>
                      <th className="p-3.5 font-medium">{isUr ? 'کسٹمر' : 'Customer'}</th>
                      <th className="p-3.5 font-medium">{isUr ? 'ای میل' : 'Email'}</th>
                      <th className="p-3.5 font-medium">{isUr ? 'فون' : 'Phone'}</th>
                      <th className="p-3.5 font-medium">{isUr ? 'شہر' : 'City'}</th>
                      <th className="p-3.5 font-medium">{isUr ? 'آرڈرز' : 'Orders'}</th>
                      <th className="p-3.5 font-medium">{isUr ? 'کل خرچ' : 'Total Spent'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E7EB] dark:divide-white/10">
                    {topCustomers.map((c) => (
                      <tr key={c.key}>
                        <td className="p-3.5 font-semibold">{c.name}</td>
                        <td dir="ltr" className="p-3.5 font-mono-tabular text-[#64748B] truncate max-w-[220px]">
                          {c.email || (isUr ? 'دستیاب نہیں' : 'Email not available')}
                        </td>
                        <td className="p-3.5 font-mono-tabular text-[#64748B]">{c.phone}</td>
                        <td className="p-3.5 text-[#64748B]">{c.city}</td>
                        <td className="p-3.5 font-mono-tabular">{c.ordersCount}</td>
                        <td className="p-3.5 font-mono-tabular font-semibold">
                          PKR {c.totalSpent.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                    {topCustomers.length === 0 && (
                      <tr>
                        <td colSpan={6} className="p-8 text-center text-[#64748B]">
                          {isUr ? 'ابھی تک کوئی کسٹمر آرڈر ریکارڈ نہیں ہوا۔' : 'No customer purchases recorded yet.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'staff' && (
            <div className="space-y-6">
              <Suspense fallback={<AdminTabLoader />}>
                <AdminTeamPanel onTeamUpdated={() => setVerifyNonce((n) => n + 1)} />
              </Suspense>

              <Suspense fallback={<AdminTabLoader />}>
                <AdminSecurityRecoveryPanel />
              </Suspense>

              <div className={`${cardCls} p-6 space-y-5`}>
                <div>
                  <h2 className="text-lg font-semibold text-[#1E242B] dark:text-white">
                    {isUr ? 'آفیشل بزنس اور سیکیورٹی پالیسی' : 'Official Contact & Admin Security Policy'}
                  </h2>
                  <p className="text-xs text-[#64748B] mt-1">
                    {isUr
                      ? 'ایڈمن پینل اور محفوظ APIs زیادہ سے زیادہ 4 تصدیق شدہ ایڈمنز (1 مین ایڈمن + زیادہ سے زیادہ 3 سیکنڈری ایڈمنز) تک محدود ہیں۔ غیر مجاز صارفین HTTP 403 پر مسترد رہتے ہیں۔'
                      : 'Admin Dashboard and protected backend APIs are strictly restricted to verified Main Admin and up to 3 Main-Admin-approved Secondary Admins (4 maximum). Unauthorized callers receive HTTP 403.'}
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/60 dark:bg-emerald-950/20 space-y-1.5">
                    <span className="inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200">
                      {isUr ? 'آفیشل مین ایڈمن و رابطہ ای میل' : 'Official Main Admin & Contact Email'}
                    </span>
                    <p dir="ltr" className="font-mono-tabular font-semibold text-sm text-[#1E242B] dark:text-white break-all">
                      {PRIMARY_ADMIN_EMAIL}
                    </p>
                    <p className="text-[#64748B]">
                      {isUr
                        ? 'مستقل بنیادی مالک · مکمل اسٹور و ٹیم گورننس اختیارات'
                        : 'Permanent Primary Owner · Full store, team governance & official customer correspondence'}
                    </p>
                    {serverVerifyInfo && (
                      <p dir="ltr" className="font-mono-tabular text-[11px] text-emerald-700 dark:text-emerald-300 pt-1">
                        Session: {serverVerifyInfo.email} ({serverVerifyInfo.role}) · UID: {serverVerifyInfo.uid}
                      </p>
                    )}
                  </div>

                  <div className="p-4 rounded-xl border border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#0D1117] space-y-1.5">
                    <span className="inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#EEF2FF] text-[#4338CA] dark:bg-[#6366F1]/20 dark:text-[#A5B4FC]">
                      {isUr ? 'سیکیورٹی اور کسٹمر سپورٹ ای میل' : 'Security Alerts & Customer Support'}
                    </span>
                    <p dir="ltr" className="font-mono-tabular font-semibold text-sm text-[#1E242B] dark:text-white break-all">
                      {PUBLIC_SUPPORT_EMAIL}
                    </p>
                    <p className="text-[#64748B]">
                      {isUr
                        ? 'تمام آرڈر اطلاعات، فوٹر، پالیسی صفحات اور کسٹمر سپورٹ ای میلز'
                        : `Official email across Footer, Contact, Policies & Admin alerts (${ADMIN_NOTIFICATION_EMAIL})`}
                    </p>
                  </div>
                </div>

                {serverVerifyInfo?.adminEnvMismatch && (
                  <div className="p-4 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 flex items-start gap-3 text-xs text-amber-900 dark:text-amber-200">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                    <div className="space-y-1">
                      <p className="font-semibold">
                        {isUr
                          ? 'ورسل ماحول متغیر ADMIN_EMAIL پرانی قدر پر سیٹ ہے'
                          : 'Hosting Environment Variable Warning (ADMIN_EMAIL mismatch)'}
                      </p>
                      <p>
                        {isUr ? (
                          <>
                            سرور نے متضاد ADMIN_EMAIL قدر کو مسترد کر دیا ہے، لیکن برائے مہربانی ورسل ڈیش بورڈ میں{' '}
                            <code dir="ltr" className="font-mono-tabular">ADMIN_EMAIL={PRIMARY_ADMIN_EMAIL}</code> اور{' '}
                            <code dir="ltr" className="font-mono-tabular">SUPPORT_EMAIL={PUBLIC_SUPPORT_EMAIL}</code> اپ ڈیٹ کر کے نیا پروڈکشن ڈیپلائے کریں۔
                          </>
                        ) : (
                          <>
                            Server authorization enforced <span className="font-mono-tabular font-semibold">{PRIMARY_ADMIN_EMAIL}</span> and ignored the outdated{' '}
                            <code className="font-mono-tabular">ADMIN_EMAIL</code> env variable. Update{' '}
                            <code className="font-mono-tabular">ADMIN_EMAIL={PRIMARY_ADMIN_EMAIL}</code> and{' '}
                            <code className="font-mono-tabular">SUPPORT_EMAIL={PUBLIC_SUPPORT_EMAIL}</code> in Vercel Environment Variables and redeploy.
                          </>
                        )}
                      </p>
                    </div>
                  </div>
                )}
              </div>

              <div className={`${cardCls} p-6 space-y-4`}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold text-[#1E242B] dark:text-white">
                      {isUr ? 'اکاؤنٹ حذف کرنے کی کسٹمر درخواستیں' : 'Customer Account Deletion Requests'} (
                      <span className="font-mono-tabular">{deletionRequests.length}</span>)
                    </h3>
                    <p className="text-xs text-[#64748B] mt-0.5">
                      {isUr
                        ? 'کوئی بھی ایڈمن درخواست منظور یا مسترد کر سکتا ہے، لیکن حتمی مستقل حذف صرف مین ایڈمن حالیہ تصدیق کے بعد انجام دے سکتے ہیں۔'
                        : 'Any of the 4 Admins can approve or reject pending requests; permanent execution requires Main Admin plus recent reauthentication.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={staffSecurityLoading}
                    onClick={() => void loadStaffSecurityData()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-white/15 text-xs font-medium hover:border-[#6366F1] disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${staffSecurityLoading ? 'animate-spin' : ''}`} />
                    <span>{isUr ? 'ریفریش' : 'Refresh'}</span>
                  </button>
                </div>

                {deletionRequests.length === 0 ? (
                  <p className="text-xs text-[#64748B] py-2">
                    {isUr ? 'کوئی اکاؤنٹ حذف کرنے کی درخواست موجود نہیں۔' : 'No customer account deletion requests recorded.'}
                  </p>
                ) : (
                  <div className="space-y-2.5 text-xs">
                    {deletionRequests.map((req) => (
                      <div
                        key={req.id}
                        className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span dir="ltr" className="font-mono-tabular font-semibold text-[#1E242B] dark:text-white">
                              {req.email || req.phone || req.uid}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                                req.status === 'executed'
                                  ? 'bg-slate-200 text-slate-700 dark:bg-white/10 dark:text-slate-300'
                                  : req.status === 'approved'
                                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                                  : req.status === 'rejected'
                                  ? 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300'
                                  : 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                              }`}
                            >
                              {req.status}
                            </span>
                          </div>
                          {req.reason && (
                            <p className="text-[#475569] dark:text-[#9CA3AF]">Reason: {req.reason}</p>
                          )}
                          <p dir="ltr" className="font-mono-tabular text-[11px] text-[#64748B]">
                            UID: {req.uid} · Requested: {req.requestedAt ? new Date(req.requestedAt).toLocaleString() : '—'}
                            {req.reviewedByEmail ? ` · Reviewed by ${req.reviewedByEmail}` : ''}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {req.status === 'pending' && (
                            <>
                              <button
                                type="button"
                                disabled={staffSecurityActionId === req.id}
                                onClick={async () => {
                                  const activeUser = auth.currentUser || user;
                                  if (!activeUser) return;
                                  setStaffSecurityActionId(req.id);
                                  try {
                                    const token = await activeUser.getIdToken();
                                    const resp = await apiFetch(`/api/admin/deletion-requests/${encodeURIComponent(req.id)}/decision`, {
                                      method: 'POST',
                                      headers: {
                                        'Content-Type': 'application/json',
                                        Authorization: `Bearer ${token}`,
                                      },
                                      body: JSON.stringify({ decision: 'approved' }),
                                    });
                                    const json = (await resp.json().catch(() => ({}))) as { ok?: boolean; error?: string };
                                    if (!resp.ok || !json.ok) {
                                      showToast(json.error || 'Unable to approve request.', 'error');
                                    } else {
                                      showToast('Deletion request approved. Main Admin may now execute.', 'success');
                                      await loadStaffSecurityData();
                                    }
                                  } finally {
                                    setStaffSecurityActionId(null);
                                  }
                                }}
                                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50"
                              >
                                {isUr ? 'منظور کریں' : 'Approve'}
                              </button>
                              <button
                                type="button"
                                disabled={staffSecurityActionId === req.id}
                                onClick={async () => {
                                  const activeUser = auth.currentUser || user;
                                  if (!activeUser) return;
                                  setStaffSecurityActionId(req.id);
                                  try {
                                    const token = await activeUser.getIdToken();
                                    const resp = await apiFetch(`/api/admin/deletion-requests/${encodeURIComponent(req.id)}/decision`, {
                                      method: 'POST',
                                      headers: {
                                        'Content-Type': 'application/json',
                                        Authorization: `Bearer ${token}`,
                                      },
                                      body: JSON.stringify({ decision: 'rejected' }),
                                    });
                                    const json = (await resp.json().catch(() => ({}))) as { ok?: boolean; error?: string };
                                    if (!resp.ok || !json.ok) {
                                      showToast(json.error || 'Unable to reject request.', 'error');
                                    } else {
                                      showToast('Deletion request rejected.', 'info');
                                      await loadStaffSecurityData();
                                    }
                                  } finally {
                                    setStaffSecurityActionId(null);
                                  }
                                }}
                                className="px-3 py-1.5 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:text-red-400 disabled:opacity-50"
                              >
                                {isUr ? 'مسترد کریں' : 'Reject'}
                              </button>
                            </>
                          )}
                          {(req.status === 'pending' || req.status === 'approved') && isMainAdmin && (
                            <button
                              type="button"
                              disabled={staffSecurityActionId === req.id}
                              onClick={() =>
                                setPendingReauthAction({
                                  label: `Execute permanent deletion for ${req.email || req.uid}`,
                                  onConfirm: async () => {
                                    const activeUser = auth.currentUser || user;
                                    if (!activeUser) return;
                                    setStaffSecurityActionId(req.id);
                                    try {
                                      const token = await activeUser.getIdToken(true);
                                      const resp = await apiFetch(`/api/admin/deletion-requests/${encodeURIComponent(req.id)}/execute`, {
                                        method: 'POST',
                                        headers: {
                                          'Content-Type': 'application/json',
                                          Authorization: `Bearer ${token}`,
                                        },
                                        body: JSON.stringify({}),
                                      });
                                      const json = (await resp.json().catch(() => ({}))) as { ok?: boolean; error?: string };
                                      if (!resp.ok || !json.ok) {
                                        showToast(json.error || 'Unable to execute deletion.', 'error');
                                        return;
                                      }
                                      showToast('Account permanently deleted & historical orders de-identified.', 'success');
                                      await loadStaffSecurityData();
                                    } finally {
                                      setStaffSecurityActionId(null);
                                    }
                                  },
                                })
                              }
                              className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold disabled:opacity-50"
                            >
                              {isUr ? 'مستقل حذف انجام دیں' : 'Execute Permanent Deletion'}
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className={`${cardCls} p-6 space-y-4`}>
                <div>
                  <h3 className="text-base font-semibold text-[#1E242B] dark:text-white">
                    {isUr ? 'مشتبہ ایڈمن سرگرمی کے انتباہات' : 'Suspicious Admin Activity Alerts'} (
                    <span className="font-mono-tabular">{securityAlerts.length}</span>)
                  </h3>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    {isUr
                      ? 'ناکام ایڈمن لاگ ان کوششوں، غیر مجاز پنجم ایڈمن کی کوششوں یا حساس تبدیلیوں کے خودکار الرٹس۔'
                      : 'Server-recorded alerts for repeated failed admin logins, unauthorized admin elevation attempts, and high-risk operations.'}
                  </p>
                </div>

                {securityAlerts.length === 0 ? (
                  <p className="text-xs text-[#64748B] py-2">
                    {isUr ? 'کوئی مشتبہ سیکیورٹی الرٹ ریکارڈ نہیں ہوا۔' : 'No security alerts recorded yet.'}
                  </p>
                ) : (
                  <div className="space-y-2 text-xs">
                    {securityAlerts.slice(0, 25).map((alert) => (
                      <div
                        key={alert.id}
                        className="p-3.5 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                                alert.severity === 'high' || alert.severity === 'critical'
                                  ? 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300'
                                  : 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                              }`}
                            >
                              {alert.severity}
                            </span>
                            <span className="font-mono-tabular font-semibold text-[#1E242B] dark:text-white">
                              {alert.type}
                            </span>
                            <span className="text-[11px] text-[#64748B]">({alert.status})</span>
                          </div>
                          <p className="text-[#475569] dark:text-[#9CA3AF]">{alert.summary}</p>
                          <p dir="ltr" className="font-mono-tabular text-[11px] text-[#64748B]">
                            {alert.attemptedEmail ? `Target: ${alert.attemptedEmail} · ` : ''}
                            {typeof alert.count === 'number' ? `Attempts: ${alert.count} · ` : ''}
                            {alert.createdAt ? new Date(alert.createdAt).toLocaleString() : ''}
                          </p>
                        </div>
                        {isMainAdmin && alert.status === 'open' && (
                          <div className="flex items-center gap-2">
                            {(['reviewed', 'dismissed'] as const).map((status) => (
                              <button
                                key={status}
                                type="button"
                                disabled={staffSecurityActionId === alert.id}
                                onClick={async () => {
                                  const activeUser = auth.currentUser || user;
                                  if (!activeUser) return;
                                  setStaffSecurityActionId(alert.id);
                                  try {
                                    const token = await activeUser.getIdToken();
                                    const resp = await apiFetch(`/api/admin/security-alerts/${encodeURIComponent(alert.id)}/decision`, {
                                      method: 'POST',
                                      headers: {
                                        'Content-Type': 'application/json',
                                        Authorization: `Bearer ${token}`,
                                      },
                                      body: JSON.stringify({ status }),
                                    });
                                    if (resp.ok) {
                                      await loadStaffSecurityData();
                                    }
                                  } finally {
                                    setStaffSecurityActionId(null);
                                  }
                                }}
                                className="px-2.5 py-1 rounded-lg border border-[#E5E7EB] dark:border-white/15 hover:border-[#6366F1] capitalize"
                              >
                                {status}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className={`${cardCls} p-6 space-y-3`}>
                <div>
                  <h3 className="text-base font-semibold text-[#1E242B] dark:text-white">
                    {isUr ? 'پرانے اسٹاف کردار ریکارڈز (غیر فعال / صفائی)' : 'Legacy Staff Role Records (Revoked & Cleanup)'}
                  </h3>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    {isUr
                      ? 'فائر اسٹور رولز اور سرور APIs تمام پرانے staffRoles کو مسترد کرتے ہیں۔ آپ نیچے سے پرانے ریکارڈز حذف کر سکتے ہیں۔'
                      : 'Firestore Security Rules and backend APIs ignore all legacy staffRoles records. Remove any legacy records below to keep the database clean.'}
                  </p>
                </div>
                {staffRoles.length === 0 ? (
                  <p className="text-xs text-[#64748B] py-2">
                    {isUr ? 'کوئی پرانا اسٹاف رول ریکارڈ موجود نہیں ہے۔' : 'No legacy staffRoles records found in Firestore.'}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {staffRoles.map((sr) => (
                      <div
                        key={sr.uid}
                        className="p-3.5 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 flex flex-wrap justify-between items-center gap-3 text-xs"
                      >
                        <div>
                          <span className="font-medium text-[#1E242B] dark:text-white">
                            {sr.displayName || sr.email || sr.uid}
                          </span>{' '}
                          <span className="text-[#64748B]">({sr.role} · revoked)</span>
                          <p dir="ltr" className="font-mono-tabular text-[11px] text-[#64748B]">
                            UID: {sr.uid} {sr.email ? `· ${sr.email}` : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteDoc(doc(db, 'staffRoles', sr.uid));
                            recordAudit('REVOKE_LEGACY_STAFF_ROLE', `staffRoles/${sr.uid}`, `Deleted legacy role doc for ${sr.email || sr.uid}`);
                            showToast(
                              isUr ? 'پرانا اسٹاف ریکارڈ حذف کر دیا گیا۔' : 'Legacy staff record removed.',
                              'success'
                            );
                          }}
                          className="px-3 py-1.5 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:text-red-400"
                        >
                          {isUr ? 'ریکارڈ حذف کریں' : 'Delete Legacy Record'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'marketing' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const cleanCode = newCoupon.code.trim().toUpperCase();
                  await addDoc(collection(db, 'coupons'), {
                    code: cleanCode,
                    discountType: newCoupon.discountType,
                    value: Number(newCoupon.value),
                    minOrderAmount: Number(newCoupon.minOrderAmount),
                    active: true,
                    updatedAt: serverTimestamp(),
                  });
                  recordAudit('CREATE_COUPON', 'coupons', `Created coupon ${cleanCode}`);
                  void sendAdminAuditEvent(auth.currentUser || user, {
                    action: 'coupon_change',
                    targetPath: 'coupons',
                    summary: `Created coupon ${cleanCode}`,
                  });
                  setNewCoupon({ code: '', discountType: 'percentage', value: 10, minOrderAmount: 0 });
                  showToast(isUr ? 'ڈسکاؤنٹ کوپن بنا دیا گیا۔' : 'Coupon created.', 'success');
                }}
                className={`${cardCls} p-6 space-y-3.5`}
              >
                <h2 className="text-base font-semibold text-[#1E242B] dark:text-white">
                  {isUr ? 'ڈسکاؤنٹ کوپن بنائیں' : 'Create Discount Coupon'}
                </h2>
                <input
                  required
                  dir="ltr"
                  value={newCoupon.code}
                  onChange={(e) => setNewCoupon({ ...newCoupon, code: e.target.value })}
                  placeholder={isUr ? 'کوڈ (مثلاً NIKZORAH10)' : 'CODE (e.g. NIKZORAH10)'}
                  className={`${inputCls} w-full uppercase font-mono-tabular`}
                />
                <div className="grid grid-cols-2 gap-2.5">
                  <select
                    value={newCoupon.discountType}
                    onChange={(e) => setNewCoupon({ ...newCoupon, discountType: e.target.value })}
                    className={inputCls}
                  >
                    <option value="percentage">{isUr ? 'فیصد %' : 'Percentage %'}</option>
                    <option value="fixed">{isUr ? 'مقررہ رقم PKR' : 'Fixed PKR'}</option>
                  </select>
                  <input
                    type="number"
                    dir="ltr"
                    required
                    value={newCoupon.value}
                    onChange={(e) => setNewCoupon({ ...newCoupon, value: Number(e.target.value) })}
                    className={`${inputCls} font-mono-tabular`}
                  />
                </div>
                <button type="submit" className={primaryBtnCls}>
                  {isUr ? 'کوپن محفوظ کریں' : 'Save Coupon'}
                </button>
                <div className="pt-3 space-y-1.5 text-xs">
                  {coupons.map((c) => (
                    <div
                      key={c.id}
                      className="flex items-center justify-between py-1.5 border-b border-[#E5E7EB] dark:border-white/10"
                    >
                      <span dir="ltr" className="font-mono-tabular font-semibold">
                        {c.code} — {c.value}
                        {c.discountType === 'percentage' ? '%' : ' PKR'}
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          await deleteDoc(doc(db, 'coupons', c.id));
                          recordAudit('DELETE_COUPON', `coupons/${c.id}`, `Deleted coupon ${c.code}`);
                          void sendAdminAuditEvent(auth.currentUser || user, {
                            action: 'coupon_change',
                            targetPath: `coupons/${c.id}`,
                            summary: `Deleted coupon ${c.code}`,
                          });
                        }}
                        className="text-red-500 hover:underline"
                      >
                        {isUr ? 'ہٹائیں' : 'Remove'}
                      </button>
                    </div>
                  ))}
                </div>
              </form>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await addDoc(collection(db, 'banners'), {
                    ...newBanner,
                    active: true,
                    updatedAt: serverTimestamp(),
                  });
                  setNewBanner({ titleEn: '', titleUr: '', subtitleEn: '', linkUrl: '/shop' });
                  showToast(isUr ? 'پروموشنل بینر شائع کر دیا گیا۔' : 'Promotional banner published.', 'success');
                }}
                className={`${cardCls} p-6 space-y-3.5`}
              >
                <h2 className="text-base font-semibold text-[#1E242B] dark:text-white">
                  {isUr ? 'کیمپین بینر شائع کریں' : 'Publish Campaign Banner'}
                </h2>
                <input
                  required
                  value={newBanner.titleEn}
                  onChange={(e) => setNewBanner({ ...newBanner, titleEn: e.target.value })}
                  placeholder={isUr ? 'بینر عنوان (انگریزی)' : 'Banner Headline (English)'}
                  className={`${inputCls} w-full`}
                />
                <input
                  value={newBanner.subtitleEn}
                  onChange={(e) => setNewBanner({ ...newBanner, subtitleEn: e.target.value })}
                  placeholder={isUr ? 'ذیلی عنوان' : 'Subtitle'}
                  className={`${inputCls} w-full`}
                />
                <button type="submit" className={primaryBtnCls}>
                  {isUr ? 'بینر شائع کریں' : 'Publish Banner'}
                </button>
                <div className="pt-3 space-y-1.5 text-xs">
                  {banners.map((b) => (
                    <div
                      key={b.id}
                      className="flex items-center justify-between py-1.5 border-b border-[#E5E7EB] dark:border-white/10"
                    >
                      <span>{b.titleEn}</span>
                      <button
                        type="button"
                        onClick={() => deleteDoc(doc(db, 'banners', b.id))}
                        className="text-red-500 hover:underline"
                      >
                        {isUr ? 'حذف کریں' : 'Delete'}
                      </button>
                    </div>
                  ))}
                </div>
              </form>
            </div>
          )}

          {tab === 'reviews' && (
            <div className={`${cardCls} p-6 space-y-4`}>
              <div>
                <h2 className="text-lg font-semibold text-[#1E242B] dark:text-white">
                  {isUr ? 'کسٹمر ریویوز کی منظوری' : 'Customer Review Moderation'}
                </h2>
                <p className="text-xs text-[#64748B]">
                  {isUr
                    ? 'تصدیق شدہ خریداروں کے تبصرے پروڈکٹ کے صفحے پر ظاہر ہونے سے پہلے منظوری کے منتظر رہتے ہیں۔'
                    : 'Verified buyer reviews stay pending until approved for the product detail page.'}
                </p>
              </div>
              {reviews.length === 0 ? (
                <p className="text-xs text-[#64748B] py-4">
                  {isUr ? 'ابھی تک کوئی کسٹمر ریویو جمع نہیں کروایا گیا۔' : 'No customer reviews submitted yet.'}
                </p>
              ) : (
                <div className="space-y-3">
                  {reviews.map((r) => (
                    <div
                      key={r.id}
                      className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 flex flex-wrap justify-between items-center gap-3 text-xs"
                    >
                      <div>
                        <p className="font-semibold text-[#1E242B] dark:text-white">
                          {r.authorName} (<span dir="ltr">{r.rating}★</span>)
                        </p>
                        <p className="text-[#64748B] mt-0.5">{r.comment}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        {!r.approved ? (
                          <button
                            type="button"
                            onClick={() => updateDoc(doc(db, 'reviews', r.id), { approved: true })}
                            className={primaryBtnCls}
                          >
                            {isUr ? 'منظور کریں' : 'Approve'}
                          </button>
                        ) : (
                          <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 font-medium">
                            {isUr ? 'منظور شدہ' : 'Approved'}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => deleteDoc(doc(db, 'reviews', r.id))}
                          className="px-2.5 py-1 rounded-lg border border-red-200 text-red-600 hover:bg-red-50"
                        >
                          {isUr ? 'حذف کریں' : 'Delete'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'content' && (
            <div className="space-y-6">
              <form onSubmit={handleSaveCms} className={`${cardCls} p-6 space-y-4`}>
                <h2 className="text-lg font-semibold text-[#1E242B] dark:text-white">
                  {isUr ? 'ویب سائٹ مواد اور اسٹور کی ترتیبات' : 'Website Content & Store Settings'}
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <input
                    value={cmsForm.announcementEn}
                    onChange={(e) => setCmsForm({ ...cmsForm, announcementEn: e.target.value })}
                    placeholder={isUr ? 'اعلان بار (انگریزی)' : 'Announcement Bar (EN)'}
                    className={inputCls}
                  />
                  <input
                    value={cmsForm.announcementUr}
                    onChange={(e) => setCmsForm({ ...cmsForm, announcementUr: e.target.value })}
                    placeholder={isUr ? 'اعلان بار (اردو)' : 'Announcement Bar (UR)'}
                    dir="rtl"
                    className={inputCls}
                  />
                  <input
                    value={cmsForm.heroHeadlineEn}
                    onChange={(e) => setCmsForm({ ...cmsForm, heroHeadlineEn: e.target.value })}
                    placeholder={isUr ? 'ہیرو ہیڈلائن (انگریزی)' : 'Hero Headline (EN)'}
                    className={inputCls}
                  />
                  <input
                    value={cmsForm.heroHeadlineUr}
                    onChange={(e) => setCmsForm({ ...cmsForm, heroHeadlineUr: e.target.value })}
                    placeholder={isUr ? 'ہیرو ہیڈلائن (اردو)' : 'Hero Headline (UR)'}
                    dir="rtl"
                    className={inputCls}
                  />
                  <input
                    value={cmsForm.featuredCollectionsTitleEn || ''}
                    onChange={(e) =>
                      setCmsForm({ ...cmsForm, featuredCollectionsTitleEn: e.target.value })
                    }
                    placeholder={isUr ? 'فیچرڈ کلیکشنز عنوان (انگریزی)' : 'Featured Collections Heading (EN, default: Featured Collections)'}
                    className={inputCls}
                  />
                  <input
                    value={cmsForm.featuredCollectionsTitleUr || ''}
                    onChange={(e) =>
                      setCmsForm({ ...cmsForm, featuredCollectionsTitleUr: e.target.value })
                    }
                    placeholder={isUr ? 'فیچرڈ کلیکشنز عنوان (اردو)' : 'Featured Collections Heading (اردو)'}
                    dir="rtl"
                    className={inputCls}
                  />
                  <input
                    dir="ltr"
                    value={cmsForm.logoUrl || ''}
                    onChange={(e) => setCmsForm({ ...cmsForm, logoUrl: e.target.value })}
                    placeholder={isUr ? 'آفیشل نک زورا لوگو امیج URL (اختیاری)' : 'Official NikZorah Logo Image URL (optional)'}
                    className={inputCls}
                  />
                  <input
                    dir="ltr"
                    value={cmsForm.whatsappNumber}
                    onChange={(e) => setCmsForm({ ...cmsForm, whatsappNumber: e.target.value })}
                    placeholder={isUr ? 'کسٹمر کیئر واٹس ایپ (03065257564)' : 'Customer Care WhatsApp (03065257564)'}
                    className={`${inputCls} font-mono-tabular`}
                  />
                  <div>
                    <label className="text-[11px] font-medium text-[#64748B] block mb-1">
                      {isUr ? 'عوامی کسٹمر سپورٹ ای میل (نان ایڈمن)' : 'Public Customer Support Email (Non-Admin)'}
                    </label>
                    <input
                      type="email"
                      dir="ltr"
                      value={cmsForm.contactEmail || PUBLIC_SUPPORT_EMAIL}
                      onChange={(e) => setCmsForm({ ...cmsForm, contactEmail: e.target.value })}
                      placeholder={PUBLIC_SUPPORT_EMAIL}
                      className={`${inputCls} w-full font-mono-tabular`}
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-medium text-[#64748B] block mb-1">
                      {isUr ? 'ایڈمن اور سیکیورٹی اطلاعات کا ای میل (مقفل)' : 'Admin & Security Alert Email (Locked)'}
                    </label>
                    <input
                      type="email"
                      dir="ltr"
                      readOnly
                      value={ADMIN_NOTIFICATION_EMAIL}
                      className={`${inputCls} w-full font-mono-tabular bg-[#F4F2EE] dark:bg-[#161D24] opacity-80 cursor-not-allowed`}
                    />
                  </div>
                  <div className="sm:col-span-2 p-3.5 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 text-xs space-y-1">
                    <p className="font-semibold text-[#1E242B] dark:text-white">
                      {isUr ? 'مرکزی کاروباری ڈیلیوری اور واپسی پالیسی (فعال)' : 'Centralized Delivery & Return Policy (Active)'}
                    </p>
                    <p className="text-[#64748B] dark:text-[#9CA3AF]">
                      {isUr
                        ? `معیاری ڈیلیوری چارجز: PKR ${STANDARD_DELIVERY_CHARGE_PKR} فی آرڈر · ${FREE_DELIVERY_MIN_TOTAL_UNITS} یا زیادہ پروڈکٹس پر مفت ڈیلیوری · ڈیلیوری چارجز ایڈوانس + بقیہ رقم COD · واپسی کی مدت: ${RETURN_COMPLAINT_DEADLINE_HOURS} گھنٹے۔`
                        : `Standard Delivery: PKR ${STANDARD_DELIVERY_CHARGE_PKR} per order · Free Delivery: ${FREE_DELIVERY_MIN_TOTAL_UNITS}+ total product units (any PKR total) · Advance Delivery Payment + Remaining COD · Return Window: ${RETURN_COMPLAINT_DEADLINE_HOURS} hours.`}
                    </p>
                  </div>
                </div>
                <div>
                  <label className="text-[11px] font-medium text-[#64748B] block mb-1">
                    {isUr
                      ? 'چیک آؤٹ اور آرڈر ڈسپیچ کے لیے دستی کوریئر اختیارات (کوما سے الگ کریں)'
                      : 'Manual Courier Options for Checkout & Order Dispatch (comma-separated)'}
                  </label>
                  <input
                    value={courierOptionsText}
                    onChange={(e) => setCourierOptionsText(e.target.value)}
                    placeholder="Standard Nationwide Delivery, TCS Express (Manual Dispatch), Leopards Courier (Manual Dispatch), Local Rider Dispatch"
                    className={`${inputCls} w-full`}
                  />
                </div>
                <textarea
                  rows={3}
                  value={cmsForm.aboutUsEn}
                  onChange={(e) => setCmsForm({ ...cmsForm, aboutUsEn: e.target.value })}
                  placeholder={isUr ? 'ہمارے بارے میں (انگریزی)' : 'About Us (EN)'}
                  className={`${inputCls} w-full`}
                />
                <div className="flex flex-wrap items-center gap-3">
                  <button type="submit" className={primaryBtnCls}>
                    {isUr ? 'اسٹور فرنٹ اور شپنگ کی ترتیبات محفوظ کریں' : 'Save Storefront & Shipping Settings'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('categories')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-white/15 hover:border-[#6366F1] text-[#1E242B] dark:text-white transition-colors"
                  >
                    <Layers className="w-3.5 h-3.5 text-[#F06A28]" />
                    <span>{isUr ? 'پن کی گئی ہوم پیج کیٹیگریز منظم کریں' : 'Manage Pinned Homepage Categories'}</span>
                  </button>
                </div>
              </form>

              <Suspense fallback={<AdminTabLoader />}>
                <AdminPoliciesManager onAudit={recordAudit} />
              </Suspense>

              <div className={`${cardCls} p-6 flex flex-wrap items-center justify-between gap-4`}>
                <div>
                  <h3 className="text-base font-semibold text-[#1E242B] dark:text-white">
                    {isUr ? 'اسٹور کی ترتیبات کا بیک اپ اور بحالی' : 'Settings & Policy Backup Export / Restore'}
                  </h3>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    {isUr
                      ? 'اسٹور کی ترتیبات کا JSON بیک اپ برآمد کریں یا حالیہ ایڈمن تصدیق کے بعد بحال کریں۔'
                      : 'Export storefront configuration JSON backup or restore verified settings backup (reauthentication required).'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      const payload = {
                        exportedAt: new Date().toISOString(),
                        publicSettings,
                      };
                      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `nikzorah-settings-backup-${new Date().toISOString().slice(0, 10)}.json`;
                      document.body.appendChild(a);
                      a.click();
                      a.remove();
                      URL.revokeObjectURL(url);
                      recordAudit('BACKUP_EXPORT', 'appSettings/public', 'Exported storefront settings JSON backup');
                      void sendAdminAuditEvent(auth.currentUser || user, {
                        action: 'backup_export',
                        targetPath: 'appSettings/public',
                        summary: 'Exported storefront settings JSON backup',
                      });
                      showToast('Settings backup exported.', 'success');
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#E5E7EB] dark:border-white/15 text-xs font-medium hover:border-[#6366F1]"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{isUr ? 'بیک اپ برآمد کریں' : 'Export Backup (JSON)'}</span>
                  </button>
                  {isMainAdmin && (
                    <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1E242B] dark:bg-white text-white dark:text-[#1E242B] text-xs font-semibold cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>{isUr ? 'بیک اپ بحال کریں' : 'Restore Backup'}</span>
                      <input
                        type="file"
                        accept="application/json,.json"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (!file) return;
                          try {
                            const text = await file.text();
                            const parsed = JSON.parse(text) as { publicSettings?: Record<string, unknown> };
                            const nextSettings = parsed?.publicSettings;
                            if (!nextSettings || typeof nextSettings !== 'object') {
                              showToast('Invalid NikZorah settings backup file.', 'error');
                              return;
                            }
                            setPendingReauthAction({
                              label: `Restore settings backup from ${file.name}`,
                              onConfirm: async () => {
                                await setDoc(
                                  doc(db, 'appSettings', 'public'),
                                  {
                                    ...nextSettings,
                                    contactEmail: sanitizePublicSupportEmail(
                                      typeof nextSettings.contactEmail === 'string' ? nextSettings.contactEmail : ''
                                    ),
                                    updatedAt: serverTimestamp(),
                                  },
                                  { merge: true }
                                );
                                recordAudit('BACKUP_RESTORE', 'appSettings/public', `Restored settings from ${file.name}`);
                                void sendAdminAuditEvent(auth.currentUser || user, {
                                  action: 'backup_restore',
                                  targetPath: 'appSettings/public',
                                  summary: `Restored settings from ${file.name}`,
                                });
                                showToast('Settings backup restored cleanly.', 'success');
                              },
                            });
                          } catch {
                            showToast('Could not parse backup JSON file.', 'error');
                          }
                        }}
                      />
                    </label>
                  )}
                </div>
              </div>
            </div>
          )}

          {tab === 'support' && (
            <div className="space-y-8">
              <Suspense fallback={<AdminTabLoader />}>
                <AdminSupportRequestsPanel
                  complaints={complaints}
                  returnRequests={returnRequests}
                  cancellationRequests={cancellationRequests}
                />
              </Suspense>

              <div className="space-y-4">
                <h2 className="text-lg font-semibold text-[#1E242B] dark:text-white">
                  {isUr ? 'کسٹمر سپورٹ ٹکٹس' : 'Customer Support Tickets'}
                </h2>
                {tickets.length === 0 ? (
                  <div className={`${cardCls} p-8 text-xs text-[#64748B]`}>
                    {isUr ? 'ابھی تک کوئی سپورٹ ٹکٹ جمع نہیں کروایا گیا۔' : 'No support tickets submitted yet.'}
                  </div>
                ) : (
                  tickets.map((tk) => (
                    <div key={tk.id} className={`${cardCls} p-5 space-y-3`}>
                      <div className="flex justify-between items-center text-xs">
                        <p className="font-semibold text-sm">
                          {tk.subject} — {tk.customerName}
                        </p>
                        <select
                          value={tk.status}
                          onChange={(e) =>
                            updateDoc(doc(db, 'supportTickets', tk.id), {
                              status: e.target.value,
                              updatedAt: serverTimestamp(),
                            })
                          }
                          className={inputCls}
                        >
                          <option value="open">{isUr ? 'کھلا' : 'Open'}</option>
                          <option value="in_progress">{isUr ? 'جاری ہے' : 'In Progress'}</option>
                          <option value="resolved">{isUr ? 'حل شدہ' : 'Resolved'}</option>
                          <option value="closed">{isUr ? 'بند' : 'Closed'}</option>
                        </select>
                      </div>
                      <div className="flex gap-2">
                        <input
                          value={ticketReplyText[tk.id] || ''}
                          onChange={(e) => setTicketReplyText({ ...ticketReplyText, [tk.id]: e.target.value })}
                          placeholder={isUr ? 'نک زورا سپورٹ کے طور پر جواب لکھیں...' : 'Reply as NikZorah Support...'}
                          className={`${inputCls} flex-1`}
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            const txt = ticketReplyText[tk.id]?.trim();
                            if (!txt) return;
                            await addDoc(collection(db, 'supportTickets', tk.id, 'messages'), {
                              senderId: user.uid,
                              senderRole: 'staff',
                              text: txt,
                              createdAt: serverTimestamp(),
                            });
                            setTicketReplyText({ ...ticketReplyText, [tk.id]: '' });
                            showToast(isUr ? 'سپورٹ جواب بھیج دیا گیا۔' : 'Support reply sent.', 'success');
                          }}
                          className={primaryBtnCls}
                        >
                          {isUr ? 'جواب بھیجیں' : 'Send Reply'}
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {tab === 'finance' && (
            <div className="space-y-6">
              <h2 className="text-lg font-semibold text-[#1E242B] dark:text-white">
                {isUr ? 'مالیاتی حساب کتاب اور منافع و نقصان (P&L)' : 'Financial Accounting & P&L'}
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                <div className={`${cardCls} p-4`}>
                  <p className="text-xs text-[#64748B]">
                    {isUr ? 'آرڈر ویلیو (منسوخ شدہ کے علاوہ)' : 'Order Value (Excl. Cancelled)'}
                  </p>
                  <p dir="ltr" className="font-mono-tabular text-lg font-bold mt-1">
                    PKR {metrics.orderValueTotal.toLocaleString()}
                  </p>
                </div>
                <div className={`${cardCls} p-4`}>
                  <p className="text-xs text-[#64748B]">
                    {isUr ? 'وصول شدہ اصل ادائیگیاں' : 'Actual Payments Collected'}
                  </p>
                  <p dir="ltr" className="font-mono-tabular text-lg font-bold text-emerald-600 mt-1">
                    PKR {metrics.collectedRevenue.toLocaleString()}
                  </p>
                </div>
                <div className={`${cardCls} p-4`}>
                  <p className="text-xs text-[#64748B]">
                    {isUr ? 'وصولی کی منتظر COD رقم' : 'COD Pending Collection'}
                  </p>
                  <p dir="ltr" className="font-mono-tabular text-lg font-bold text-[#6366F1] mt-1">
                    PKR {metrics.codPending.toLocaleString()}
                  </p>
                </div>
                <div className={`${cardCls} p-4`}>
                  <p className="text-xs text-[#64748B]">
                    {isUr ? 'جاری کردہ ریفنڈز' : 'Refunds Issued'}
                  </p>
                  <p dir="ltr" className="font-mono-tabular text-lg font-bold mt-1">
                    PKR {metrics.refundedTotal.toLocaleString()}
                  </p>
                </div>
                <div className={`${cardCls} p-4`}>
                  <p className="text-xs text-[#64748B]">
                    {isUr ? 'کل اخراجات' : 'Total Expenses'}
                  </p>
                  <p dir="ltr" className="font-mono-tabular text-lg font-bold text-red-600 mt-1">
                    PKR {metrics.expensesTotal.toLocaleString()}
                  </p>
                </div>
                <div className={`${cardCls} p-4`}>
                  <p className="text-xs text-[#64748B]">
                    {isUr ? 'خالص وصول شدہ منافع' : 'Net Collected Profit'}
                  </p>
                  <p dir="ltr" className="font-mono-tabular text-lg font-bold mt-1">
                    PKR {metrics.netProfit.toLocaleString()}
                  </p>
                </div>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await addDoc(collection(db, 'expenses'), {
                    ...newExpense,
                    amount: Number(newExpense.amount),
                    recordedBy: user.uid,
                    createdAt: serverTimestamp(),
                  });
                  setNewExpense({ ...newExpense, description: '', amount: 0 });
                  showToast(isUr ? 'خرچ ریکارڈ کر لیا گیا۔' : 'Expense recorded.', 'success');
                }}
                className={`${cardCls} p-6 space-y-3.5`}
              >
                <h3 className="text-base font-semibold text-[#1E242B] dark:text-white">
                  {isUr ? 'کاروباری خرچ درج کریں' : 'Record Business Expense'}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                  <select
                    value={newExpense.category}
                    onChange={(e) => setNewExpense({ ...newExpense, category: e.target.value })}
                    className={inputCls}
                  >
                    {[
                      ['Product Purchase', 'پروڈکٹ خریداری'],
                      ['Packaging', 'پیکجنگ'],
                      ['Courier', 'کوریئر'],
                      ['Advertising', 'اشتہارات'],
                      ['Marketing', 'مارکیٹنگ'],
                      ['Staff Expenses', 'اسٹاف اخراجات'],
                      ['Operating Expenses', 'آپریٹنگ اخراجات'],
                      ['Other Expenses', 'دیگر اخراجات'],
                    ].map(([val, urLabel]) => (
                      <option key={val} value={val}>
                        {isUr ? urLabel : val}
                      </option>
                    ))}
                  </select>
                  <input
                    required
                    value={newExpense.description}
                    onChange={(e) => setNewExpense({ ...newExpense, description: e.target.value })}
                    placeholder={isUr ? 'تفصیل' : 'Description'}
                    className={`${inputCls} sm:col-span-2`}
                  />
                  <input
                    type="number"
                    dir="ltr"
                    required
                    min={0}
                    value={newExpense.amount}
                    onChange={(e) => setNewExpense({ ...newExpense, amount: Number(e.target.value) })}
                    placeholder={isUr ? 'رقم PKR' : 'Amount PKR'}
                    className={`${inputCls} font-mono-tabular`}
                  />
                </div>
                <button type="submit" className={primaryBtnCls}>
                  {isUr ? 'خرچ محفوظ کریں' : 'Save Expense'}
                </button>
              </form>

              <div className={`${cardCls} p-6 space-y-3`}>
                <h3 className="text-base font-semibold text-[#1E242B] dark:text-white">
                  {isUr ? 'ریکارڈ شدہ اخراجات' : 'Recorded Expenses'} (
                  <span className="font-mono-tabular">{expenses.length}</span>)
                </h3>
                {expenses.length === 0 ? (
                  <p className="text-xs text-[#64748B]">
                    {isUr ? 'ابھی تک کوئی کاروباری خرچ ریکارڈ نہیں ہوا۔' : 'No business expenses recorded yet.'}
                  </p>
                ) : (
                  <div className="divide-y divide-[#E5E7EB] dark:divide-white/10 text-xs">
                    {expenses.map((exp) => (
                      <div key={exp.id} className="py-2.5 flex items-center justify-between gap-3">
                        <div>
                          <p className="font-semibold text-[#1E242B] dark:text-white">
                            {exp.category} — {exp.description}
                          </p>
                          <p dir="ltr" className="font-mono-tabular text-[11px] text-[#64748B]">
                            PKR {exp.amount.toLocaleString()} {exp.date ? `· ${exp.date}` : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setPendingReauthAction({
                              label: `Delete expense "${exp.description || exp.category}" (PKR ${exp.amount.toLocaleString()})`,
                              onConfirm: async () => {
                                await deleteDoc(doc(db, 'expenses', exp.id));
                                recordAudit('DELETE_EXPENSE', `expenses/${exp.id}`, `Deleted expense ${exp.category} (PKR ${exp.amount})`);
                                void sendAdminAuditEvent(auth.currentUser || user, {
                                  action: 'expense_delete',
                                  targetPath: `expenses/${exp.id}`,
                                  summary: `Deleted expense ${exp.category} (PKR ${exp.amount})`,
                                });
                                showToast(isUr ? 'خرچ حذف کر دیا گیا۔' : 'Expense deleted.', 'info');
                              },
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{isUr ? 'حذف' : 'Delete'}</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'integrations' && (
            <div className="space-y-6">
              <div className={`${cardCls} p-6 space-y-4 border-l-4 border-l-emerald-500`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                      {isUr
                        ? 'موجودہ موڈ: کیش آن ڈیلیوری (COD) اور دستی تکمیل'
                        : 'Current Mode: Cash on Delivery (COD) & Manual Fulfillment'}
                    </span>
                    <h2 className="text-lg font-semibold text-[#1E242B] dark:text-white mt-1.5">
                      {isUr ? 'ادائیگی گیٹ وے اور کوریئر فیچر فلیگز' : 'Payment Gateway & Courier Feature Flags'}
                    </h2>
                    <p className="text-xs text-[#64748B] mt-1 max-w-2xl">
                      {isUr
                        ? 'ہر ادائیگی گیٹ وے اور کوریئر API کو آزادانہ طور پر فعال یا غیر فعال کریں، بغیر کسی بیرونی API کیز یا بینک اسناد کی ضرورت کے۔'
                        : 'Enable or disable each payment gateway and courier API independently without requiring API keys, merchant IDs, or bank credentials during development.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={savingFlags}
                    onClick={handleResetCodOnlyMode}
                    className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#E5E7EB] dark:border-white/15 hover:border-emerald-500 transition-colors disabled:opacity-50"
                  >
                    {isUr ? 'صرف COD موڈ پر ری سیٹ کریں' : 'Reset to COD-Only Mode'}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {(
                    [
                      {
                        key: 'cod' as keyof IntegrationFeatureFlags,
                        title: isUr ? 'کیش آن ڈیلیوری (COD)' : 'Cash on Delivery (COD)',
                        note: isUr ? 'بنیادی فعال ادائیگی کا طریقہ' : 'Primary active payment method',
                      },
                      {
                        key: 'jazzcash' as keyof IntegrationFeatureFlags,
                        title: isUr ? 'جاز کیش گیٹ وے' : 'JazzCash Gateway',
                        note: isUr ? 'بیرونی گیٹ وے (اختیاری)' : 'External gateway (Optional)',
                      },
                      {
                        key: 'easypaisa' as keyof IntegrationFeatureFlags,
                        title: isUr ? 'ایزی پیسہ آن لائن' : 'Easypaisa Online',
                        note: isUr ? 'بیرونی گیٹ وے (اختیاری)' : 'External gateway (Optional)',
                      },
                      {
                        key: 'stripe' as keyof IntegrationFeatureFlags,
                        title: isUr ? 'اسٹرائپ کارڈ چیک آؤٹ' : 'Stripe Card Checkout',
                        note: isUr ? 'بیرونی گیٹ وے (اختیاری)' : 'External gateway (Optional)',
                      },
                      {
                        key: 'raast' as keyof IntegrationFeatureFlags,
                        title: isUr ? 'راست فوری ادائیگی' : 'Raast Instant Pay',
                        note: isUr ? 'بیرونی بینک نظام (اختیاری)' : 'External bank rail (Optional)',
                      },
                      {
                        key: 'tcsCourier' as keyof IntegrationFeatureFlags,
                        title: isUr ? 'TCS کوریئر لائیو API' : 'TCS Courier Live API',
                        note: isUr ? 'بند ہونے پر دستی ڈسپیچ استعمال ہوتا ہے' : 'Manual dispatch used when OFF',
                      },
                    ]
                  ).map((item) => {
                    const enabled = Boolean(featureFlags[item.key]);
                    return (
                      <label
                        key={item.key}
                        className={`p-4 rounded-xl border flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                          enabled
                            ? 'border-emerald-500/60 bg-emerald-50/40 dark:bg-emerald-950/20'
                            : 'border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#0D1117]'
                        }`}
                      >
                        <div>
                          <p className="text-xs font-semibold text-[#1E242B] dark:text-white">
                            {item.title}
                          </p>
                          <p className="text-[11px] text-[#64748B] mt-0.5">{item.note}</p>
                        </div>
                        <input
                          type="checkbox"
                          disabled={savingFlags}
                          checked={enabled}
                          onChange={(e) => handleToggleFeatureFlag(item.key, e.target.checked)}
                          className="w-4 h-4 accent-emerald-600"
                        />
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <h3 className="text-base font-semibold text-[#1E242B] dark:text-white">
                    {isUr ? 'سرور انٹیگریشن رجسٹری (بغیر اضافی کیز کے)' : 'Server Integration Registry (No Required Third-Party Keys)'}
                  </h3>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    {isUr
                      ? <>فائر بیس آتھ، فائر اسٹور، COD چیک آؤٹ اور واٹس ایپ سپورٹ (<span dir="ltr" className="font-mono-tabular">03065257564</span>) بغیر کسی بیرونی ادائیگی یا کوریئر کیز کے کام کرتے ہیں۔</>
                      : 'Firebase Auth, Firestore, COD Checkout, and WhatsApp Support (03065257564) operate with zero external payment or courier credentials.'}
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {integrationStatus &&
                    Object.entries(integrationStatus).map(([key, info]: [string, any]) => {
                      const badgeCls =
                        info.mode === 'active' || info.mode === 'live'
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                          : info.mode === 'disabled'
                          ? 'bg-gray-100 text-gray-600 dark:bg-white/10 dark:text-gray-300'
                          : 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300';
                      const badgeText =
                        info.mode === 'active'
                          ? isUr
                            ? 'فعال'
                            : 'Active'
                          : info.mode === 'live'
                          ? isUr
                            ? 'منسلک'
                            : 'Connected'
                          : info.mode === 'disabled'
                          ? isUr
                            ? 'غیر فعال (دستی / COD موڈ)'
                            : 'Disabled (Manual / COD Mode)'
                          : isUr
                          ? 'فعال (اختیاری Env غائب)'
                          : 'Enabled (Optional Env Missing)';

                      return (
                        <div key={key} className={`${cardCls} p-4 space-y-1.5 text-xs`}>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-sm">{info.name}</span>
                            <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0 ${badgeCls}`}>
                              {badgeText}
                            </span>
                          </div>
                          {info.description && (
                            <p className="text-[#64748B]">{info.description}</p>
                          )}
                          <p dir="ltr" className="text-[#64748B] font-mono-tabular">
                            {(info.requiredEnv || []).length > 0
                              ? `${isUr ? 'اختیاری Env کیز:' : 'Optional Env Keys:'} ${(info.requiredEnv || []).join(', ')}`
                              : isUr
                              ? 'کسی بیرونی API کی کی ضرورت نہیں'
                              : 'Zero external API keys required'}
                          </p>
                        </div>
                      );
                    })}
                </div>
              </div>
            </div>
          )}

          {tab === 'audit' && (
            <div className="space-y-3">
              <h2 className="text-lg font-semibold text-[#1E242B] dark:text-white">
                {isUr ? 'سیکیورٹی اور ایڈمن آڈٹ لاگز' : 'Security & Admin Audit Logs'}
              </h2>
              <div className={`${cardCls} divide-y divide-[#E5E7EB] dark:divide-white/10 text-xs`}>
                {auditLogs.map((l) => (
                  <div key={l.id} className="p-3.5 flex justify-between gap-4">
                    <span>
                      <strong className="text-[#1E242B] dark:text-white">{l.action}</strong> — {l.summary}
                    </span>
                    <span className="font-mono-tabular text-[#64748B]">{l.actorUid}</span>
                  </div>
                ))}
                {auditLogs.length === 0 && (
                  <p className="p-6 text-center text-[#64748B]">
                    {isUr ? 'ابھی تک کوئی ایڈمن آڈٹ انٹری ریکارڈ نہیں ہوئی۔' : 'No admin audit entries recorded yet.'}
                  </p>
                )}
              </div>
            </div>
          )}
        </main>
      </div>

      <AdminReauthModal
        open={Boolean(pendingReauthAction)}
        actionLabel={pendingReauthAction?.label || 'Sensitive Admin Action'}
        onCancel={() => setPendingReauthAction(null)}
        onVerified={async () => {
          if (!pendingReauthAction) return;
          const action = pendingReauthAction;
          setPendingReauthAction(null);
          await action.onConfirm();
        }}
      />
    </div>
  );
};
