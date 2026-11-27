import React, { useEffect, useMemo, useState } from 'react';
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
} from 'lucide-react';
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
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { BrandLogo } from '../../components/BrandLogo';
import {
  DEFAULT_FEATURE_FLAGS,
  DEFAULT_MANUAL_COURIER_OPTIONS,
  resolveFeatureFlags,
  type IntegrationFeatureFlags,
} from '../../config/featureFlags';
import { AdminCategoriesTab, AdminOrdersTab, AdminProductsTab } from './AdminCatalogAndOrders';
import { AiProductAssistantTab } from '../../components/admin/AiProductAssistantTab';
import type {
  BannerDoc,
  CategoryDoc,
  CouponDoc,
  ExpenseDoc,
  OrderDoc,
  ProductDoc,
  ReviewDoc,
  StaffRoleDoc,
  StaffRoleType,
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
    isAnyStaff,
    isSuperAdmin,
    hasStaffPermission,
    publicSettings,
    featureFlags,
    theme,
    toggleTheme,
    logout,
    showToast,
  } = useApp();

  const [tab, setTab] = useState<AdminTab>('overview');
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
  const [newStaff, setNewStaff] = useState({
    uid: '',
    email: '',
    displayName: '',
    role: 'product_manager' as StaffRoleType,
  });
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
    if (!isAnyStaff) return;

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
            setStaffRoles(snap.docs.map((d) => d.data() as StaffRoleDoc));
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

    fetch('/api/integrations/status')
      .then((r) => r.json())
      .then((d) => setIntegrationStatus(d))
      .catch(() => {});

    return () => unsubs.forEach((u) => u());
  }, [isAnyStaff, isSuperAdmin]);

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
      lowStock: allProducts.filter((p) => p.stockQuantity > 0 && p.stockQuantity <= (p.lowStockThreshold || 5)).length,
      outOfStock: allProducts.filter((p) => p.stockQuantity <= 0).length,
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
      { key: string; name: string; phone: string; city: string; ordersCount: number; totalSpent: number }
    >();
    orders.forEach((o) => {
      if (o.orderStatus === 'Cancelled') return;
      const key = o.userId || o.phone || o.customerName;
      const existing = map.get(key) || {
        key,
        name: o.customerName || 'Customer',
        phone: o.phone || '',
        city: o.city || '',
        ordersCount: 0,
        totalSpent: 0,
      };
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
        : `${p.nameEn} ${p.code} ${p.categorySlug}`.toLowerCase().includes(q)
    );
    return [...list].sort((a, b) => (b.salesCount || 0) - (a.salesCount || 0)).slice(0, 10);
  }, [allProducts, headerSearch]);

  if (!user || !isAnyStaff) {
    return (
      <div className="min-h-screen bg-[#F8F9FB] dark:bg-[#0D1117] flex items-center justify-center px-4 py-16">
        <div className="max-w-md w-full p-8 rounded-2xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10 text-center space-y-5 shadow-sm">
          <div className="w-12 h-12 rounded-xl bg-[#EEF2FF] text-[#6366F1] flex items-center justify-center mx-auto">
            <Shield className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold text-[#1E242B] dark:text-white">
              Protected NikZorah Admin
            </h1>
            <p className="text-xs text-[#64748B] dark:text-[#9CA3AF] mt-2 leading-relaxed">
              Sign in with your authorized NikZorah administrator account (<span className="font-mono-tabular">nikzorahfabrics@gmail.com</span>) to access store management.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2.5 justify-center">
            <Link to="/login?redirect=/admin" className={primaryBtnCls}>
              Admin Sign In
            </Link>
            <Link
              to="/"
              className="inline-flex items-center justify-center px-4 py-2 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-white/15 text-[#1E242B] dark:text-white"
            >
              Return to Store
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
      const cleanCms = Object.fromEntries(
        Object.entries(cmsForm).filter(([, val]) => val !== undefined)
      );
      await setDoc(
        doc(db, 'appSettings', 'public'),
        {
          ...cleanCms,
          featuredCollectionsTitleEn: (cmsForm.featuredCollectionsTitleEn || '').trim(),
          featuredCollectionsTitleUr: (cmsForm.featuredCollectionsTitleUr || '').trim(),
          shippingFeePkr: Math.max(0, Number(cmsForm.shippingFeePkr || 0)),
          freeShippingThresholdPkr: Math.max(0, Number(cmsForm.freeShippingThresholdPkr || 0)),
          manualCourierOptions:
            parsedCouriers.length > 0 ? parsedCouriers : DEFAULT_MANUAL_COURIER_OPTIONS,
          featureFlags: resolveFeatureFlags(cmsForm.featureFlags),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      recordAudit('UPDATE_CMS', 'appSettings/public', 'Updated storefront content, shipping rates & courier options');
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
      showToast('COD-only development mode restored (all external APIs disabled).', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'appSettings/public');
    } finally {
      setSavingFlags(false);
    }
  };

  const navTabs: Array<{ id: AdminTab; label: string; icon: any; allow: boolean; badge?: number }> = [
    { id: 'overview', label: 'Dashboard', icon: LayoutDashboard, allow: true },
    {
      id: 'ai-assistant',
      label: 'AI Product Assistant',
      icon: Sparkles,
      allow: hasStaffPermission(['product_manager']),
    },
    {
      id: 'orders',
      label: 'Orders',
      icon: ShoppingBag,
      allow: hasStaffPermission(['order_manager', 'accountant']),
      badge: metrics.pendingOrders > 0 ? metrics.pendingOrders : undefined,
    },
    { id: 'products', label: 'Products', icon: Package, allow: hasStaffPermission(['product_manager']) },
    { id: 'categories', label: 'Categories', icon: Layers, allow: hasStaffPermission(['product_manager']) },
    {
      id: 'inventory',
      label: 'Inventory',
      icon: ClipboardList,
      allow: hasStaffPermission(['inventory_manager', 'product_manager']),
      badge: metrics.lowStock + metrics.outOfStock > 0 ? metrics.lowStock + metrics.outOfStock : undefined,
    },
    {
      id: 'customers',
      label: 'Customers',
      icon: Users,
      allow: hasStaffPermission(['order_manager', 'customer_support']),
    },
    { id: 'finance', label: 'Finances', icon: DollarSign, allow: hasStaffPermission(['accountant']) },
    { id: 'marketing', label: 'Discounts', icon: Megaphone, allow: hasStaffPermission(['marketing_manager']) },
    {
      id: 'reviews',
      label: 'Reviews',
      icon: Star,
      allow: isSuperAdmin,
      badge: reviews.filter((r) => !r.approved).length || undefined,
    },
    { id: 'support', label: 'Support', icon: Headphones, allow: hasStaffPermission(['customer_support']) },
    { id: 'content', label: 'Settings', icon: FileText, allow: isSuperAdmin },
    { id: 'staff', label: 'Staff & RBAC', icon: Shield, allow: isSuperAdmin },
    { id: 'integrations', label: 'Integrations', icon: Settings, allow: isSuperAdmin },
    { id: 'audit', label: 'Audit Logs', icon: ClipboardList, allow: isSuperAdmin },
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
            placeholder="Search menu..."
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
          <span>View Storefront</span>
          <ExternalLink className="w-3.5 h-3.5" />
        </Link>

        <button
          type="button"
          onClick={toggleTheme}
          className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-xl text-[#64748B] dark:text-[#9CA3AF] hover:bg-[#F8F9FB] dark:hover:bg-white/5"
        >
          <span className="flex items-center gap-2">
            {theme === 'light' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
            <span>{theme === 'light' ? 'Dark Mode' : 'Light Mode'}</span>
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
              <p className="text-[10px] text-[#64748B] truncate">{user.email}</p>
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
                Hi, {adminFirstName}
              </h1>
              <p className="text-xs text-[#64748B] dark:text-[#9CA3AF]">
                Welcome back to NikZorah Store Admin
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
                placeholder="Search products or orders..."
                className="w-56 pl-8 pr-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#0D1117] focus:outline-none focus:border-[#6366F1]"
              />
            </div>

            <button
              type="button"
              onClick={() => setTab('orders')}
              className="relative p-2 rounded-lg border border-[#E5E7EB] dark:border-white/10 hover:bg-[#F8F9FB] dark:hover:bg-white/5"
              title="Pending orders & alerts"
            >
              <Bell className="w-4 h-4 text-[#64748B] dark:text-[#9CA3AF]" />
              {alertCount > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#F06A28] text-white text-[10px] font-bold flex items-center justify-center">
                  {alertCount > 9 ? '9+' : alertCount}
                </span>
              )}
            </button>

            <Link
              to="/shop"
              className="hidden md:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-white/10 hover:border-[#6366F1]"
            >
              <ExternalLink className="w-3.5 h-3.5 text-[#64748B]" />
              <span>Storefront</span>
            </Link>

            {hasStaffPermission(['product_manager']) && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTab('ai-assistant')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#6366F1] hover:bg-[#4F46E5] text-white shadow-sm transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>AI Product Assistant</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTab('products')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#F06A28] hover:bg-[#D9581A] text-white shadow-sm transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Product</span>
                </button>
              </div>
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
                        Overview Performance
                      </h2>
                      <span className="text-[11px] font-medium text-[#64748B]">Live Firestore Data</span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      {/* Tile 1: Total Revenue */}
                      <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 space-y-3">
                        <div className="flex items-center gap-2.5">
                          <div className="w-9 h-9 rounded-xl bg-[#EEF2FF] text-[#6366F1] flex items-center justify-center">
                            <DollarSign className="w-4 h-4" />
                          </div>
                          <div>
                            <p className="text-[11px] text-[#64748B]">Collected Revenue</p>
                            <p className="text-lg font-bold font-mono-tabular text-[#1E242B] dark:text-white">
                              PKR {metrics.collectedRevenue.toLocaleString()}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-[#64748B]">COD Pending</span>
                          <span className="font-mono-tabular font-semibold text-[#6366F1]">
                            PKR {metrics.codPending.toLocaleString()}
                          </span>
                        </div>
                        <div className="flex items-end gap-1.5 h-8 pt-1">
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
                            <p className="text-[11px] text-[#64748B]">Total Orders</p>
                            <p className="text-lg font-bold font-mono-tabular text-[#1E242B] dark:text-white">
                              {orders.length}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-[#64748B]">
                          <span>Delivered: {metrics.deliveredOrders}</span>
                          <span>Pending: {metrics.pendingOrders}</span>
                        </div>
                        <div className="flex items-center justify-between pt-1">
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
                            <p className="text-[11px] text-[#64748B]">Total Products</p>
                            <p className="text-lg font-bold font-mono-tabular text-[#1E242B] dark:text-white">
                              {allProducts.length}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-[#64748B]">
                          <span>Published: {metrics.publishedProducts}</span>
                          <span>Low/Out: {metrics.lowStock + metrics.outOfStock}</span>
                        </div>
                        <div className="flex items-center gap-2 pt-1 text-[11px]">
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-medium">
                            {allCategories.filter((c) => c.active).length || 2} Active Categories
                          </span>
                        </div>
                      </div>
                    </div>
                  </section>

                  {/* Sales Report Chart Card */}
                  <section className={`${cardCls} p-5 sm:p-6 space-y-5`}>
                    <div className="flex items-center justify-between">
                      <div>
                        <h2 className="text-base font-semibold text-[#1E242B] dark:text-white">
                          Sales Report
                        </h2>
                        <p className="text-xs text-[#64748B]">
                          Last 7 days order revenue (excluding cancelled &amp; returned)
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setTab('finance')}
                        className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-white/10 hover:border-[#6366F1] text-[#1E242B] dark:text-white"
                      >
                        Details
                      </button>
                    </div>

                    <div className="w-full overflow-hidden">
                      <svg
                        viewBox={`0 0 ${salesChart.width} ${salesChart.height}`}
                        className="w-full h-44"
                        role="img"
                        aria-label="7-day order revenue trend"
                      >
                        <defs>
                          <linearGradient id="nzSalesGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#6366F1" stopOpacity="0.22" />
                            <stop offset="100%" stopColor="#6366F1" stopOpacity="0.01" />
                          </linearGradient>
                        </defs>
                        {[0.25, 0.5, 0.75].map((ratio) => (
                          <line
                            key={ratio}
                            x1={14}
                            x2={salesChart.width - 14}
                            y1={18 + ratio * (salesChart.height - 36)}
                            y2={18 + ratio * (salesChart.height - 36)}
                            stroke="#E5E7EB"
                            strokeDasharray="4 4"
                            strokeWidth="1"
                          />
                        ))}
                        <path d={salesChart.areaPath} fill="url(#nzSalesGrad)" />
                        <path
                          d={salesChart.linePath}
                          fill="none"
                          stroke="#6366F1"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        {salesChart.pts.map((pt) => (
                          <circle
                            key={pt.label}
                            cx={pt.x}
                            cy={pt.y}
                            r="3.5"
                            fill="#FFFFFF"
                            stroke="#6366F1"
                            strokeWidth="2"
                          >
                            <title>{`${pt.label}: PKR ${pt.value.toLocaleString()}`}</title>
                          </circle>
                        ))}
                      </svg>
                      <div className="flex justify-between text-[11px] text-[#64748B] px-2 pt-1 font-mono-tabular">
                        {salesChart.buckets.map((b) => (
                          <span key={b.label}>{b.label}</span>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 pt-2">
                      <div className="p-3.5 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10">
                        <p className="text-[11px] text-[#64748B]">Last 7 Days</p>
                        <p className="font-mono-tabular text-base font-bold text-[#1E242B] dark:text-white mt-0.5">
                          PKR {metrics.weeklySales.toLocaleString()}
                        </p>
                      </div>
                      <div className="p-3.5 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10">
                        <p className="text-[11px] text-[#64748B]">Last 30 Days</p>
                        <p className="font-mono-tabular text-base font-bold text-[#1E242B] dark:text-white mt-0.5">
                          PKR {metrics.monthlySales.toLocaleString()}
                        </p>
                      </div>
                      <div className="p-3.5 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10">
                        <p className="text-[11px] text-[#64748B]">Valid Order Total</p>
                        <p className="font-mono-tabular text-base font-bold text-[#1E242B] dark:text-white mt-0.5">
                          PKR {metrics.orderValueTotal.toLocaleString()}
                        </p>
                      </div>
                    </div>
                  </section>
                </div>

                {/* Right 4 Columns: Top Customers + Recent Activities */}
                <div className="xl:col-span-4 space-y-6">
                  {/* Top Customers */}
                  <section className={`${cardCls} p-5 space-y-4`}>
                    <div className="flex items-center justify-between">
                      <h2 className="text-base font-semibold text-[#1E242B] dark:text-white">
                        Top Customers
                      </h2>
                      <button
                        type="button"
                        onClick={() => setTab('customers')}
                        className="px-2.5 py-1 text-[11px] font-medium rounded-lg border border-[#E5E7EB] dark:border-white/10 hover:border-[#6366F1]"
                      >
                        See All
                      </button>
                    </div>

                    {topCustomers.length === 0 ? (
                      <p className="text-xs text-[#64748B] py-6 text-center">
                        Top buyers will appear here automatically once real customer orders are placed.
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
                                  {c.ordersCount} {c.ordersCount === 1 ? 'Purchase' : 'Purchases'} · {c.city || 'Pakistan'}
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
                          Recent Activities
                        </h2>
                        <p className="text-[11px] text-[#64748B]">
                          {recentActivities.length} live store events
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setTab('audit')}
                        className="px-2.5 py-1 text-[11px] font-medium rounded-lg border border-[#E5E7EB] dark:border-white/10 hover:border-[#6366F1]"
                      >
                        See All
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
                          {f === 'all' ? 'All Recent' : 'Today'}
                        </button>
                      ))}
                    </div>

                    {recentActivities.length === 0 ? (
                      <p className="text-xs text-[#64748B] py-5 text-center">
                        No activity recorded for this filter yet.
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
                      Top Selling Products
                    </h2>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={headerSearch}
                        onChange={(e) => setHeaderSearch(e.target.value)}
                        placeholder="Search Products..."
                        className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#0D1117]"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setTab('products')}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-white/10 hover:border-[#6366F1]"
                    >
                      Manage Catalog
                    </button>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-[#F8F9FB] dark:bg-[#0D1117] text-left text-[#64748B] border-b border-[#E5E7EB] dark:border-white/10">
                      <tr>
                        <th className="p-3.5 font-medium">Product</th>
                        <th className="p-3.5 font-medium">Category</th>
                        <th className="p-3.5 font-medium">Price</th>
                        <th className="p-3.5 font-medium">Stock</th>
                        <th className="p-3.5 font-medium">Sold</th>
                        <th className="p-3.5 font-medium">Status</th>
                        <th className="p-3.5 font-medium"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E7EB] dark:divide-white/10">
                      {topSellingProducts.map((p) => (
                        <tr key={p.id} className="hover:bg-[#F8F9FB]/60 dark:hover:bg-white/[0.02]">
                          <td className="p-3.5">
                            <div className="flex items-center gap-3">
                              {p.images?.[0] ? (
                                <img
                                  src={p.images[0]}
                                  alt={p.nameEn}
                                  className="w-9 h-9 rounded-lg object-cover bg-[#F4F2EE] border border-[#E5E7EB] dark:border-white/10 shrink-0"
                                />
                              ) : (
                                <div className="w-9 h-9 rounded-lg bg-[#F4F2EE] dark:bg-white/5 shrink-0" />
                              )}
                              <div>
                                <p className="font-semibold text-[#1E242B] dark:text-white">{p.nameEn}</p>
                                <p className="font-mono-tabular text-[11px] text-[#64748B]">{p.code}</p>
                              </div>
                            </div>
                          </td>
                          <td className="p-3.5 capitalize text-[#64748B]">{p.categorySlug}</td>
                          <td className="p-3.5 font-mono-tabular font-semibold">
                            PKR {(p.salePrice && p.salePrice > 0 ? p.salePrice : p.retailPrice).toLocaleString()}
                          </td>
                          <td className="p-3.5 font-mono-tabular">{p.stockQuantity}</td>
                          <td className="p-3.5 font-mono-tabular">{p.salesCount || 0}</td>
                          <td className="p-3.5">
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium ${
                                p.published
                                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                                  : 'bg-gray-100 text-gray-600 dark:bg-white/10 dark:text-gray-300'
                              }`}
                            >
                              {p.published ? 'Published' : 'Draft'}
                            </span>
                          </td>
                          <td className="p-3.5 text-right">
                            <button
                              type="button"
                              onClick={() => setTab('products')}
                              className="text-[#6366F1] hover:underline inline-flex items-center gap-0.5 font-medium"
                            >
                              <span>Edit</span>
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                      {topSellingProducts.length === 0 && (
                        <tr>
                          <td colSpan={7} className="p-8 text-center text-[#64748B]">
                            No products added yet. Click &ldquo;Add Product&rdquo; above to publish your first NikZorah item.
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
            <AiProductAssistantTab
              allProducts={allProducts}
              allCategories={allCategories}
              geminiConfigured={Boolean(integrationStatus?.geminiAi?.configured)}
              onAudit={recordAudit}
            />
          )}

          {tab === 'categories' && (
            <AdminCategoriesTab allCategories={allCategories} onAudit={recordAudit} />
          )}

          {tab === 'products' && (
            <AdminProductsTab
              allProducts={allProducts}
              allCategories={allCategories}
              searchQuery={headerSearch}
              onAudit={recordAudit}
            />
          )}

          {tab === 'orders' && (
            <AdminOrdersTab orders={orders} searchQuery={headerSearch} onAudit={recordAudit} />
          )}

          {tab === 'inventory' && (
            <div className="space-y-4">
              <h2 className="text-lg font-semibold text-[#1E242B] dark:text-white">
                Inventory Stock Control
              </h2>
              <div className={`${cardCls} overflow-x-auto`}>
                <table className="w-full text-xs">
                  <thead className="bg-[#F8F9FB] dark:bg-[#0D1117] text-left text-[#64748B] border-b border-[#E5E7EB] dark:border-white/10">
                    <tr>
                      <th className="p-3.5 font-medium">SKU</th>
                      <th className="p-3.5 font-medium">Product</th>
                      <th className="p-3.5 font-medium">Stock</th>
                      <th className="p-3.5 font-medium">Quick Adjust</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E7EB] dark:divide-white/10">
                    {allProducts.map((p) => (
                      <tr key={p.id}>
                        <td className="p-3.5 font-mono-tabular text-[#64748B]">{p.code}</td>
                        <td className="p-3.5 font-medium">{p.nameEn}</td>
                        <td className="p-3.5 font-mono-tabular font-semibold">{p.stockQuantity}</td>
                        <td className="p-3.5 flex gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              await updateDoc(doc(db, 'products', p.id), {
                                stockQuantity: p.stockQuantity + 5,
                                updatedAt: serverTimestamp(),
                              });
                              await addDoc(collection(db, 'inventoryTransactions'), {
                                productId: p.id,
                                delta: 5,
                                reason: 'Admin quick restock (+5)',
                                actorUid: user.uid,
                                createdAt: serverTimestamp(),
                              });
                              showToast('Stock increased by 5.', 'success');
                            }}
                            className="px-3 py-1 rounded-lg bg-[#6366F1] text-white font-medium hover:bg-[#4F46E5]"
                          >
                            +5
                          </button>
                          {p.stockQuantity > 0 && (
                            <button
                              type="button"
                              onClick={async () => {
                                await updateDoc(doc(db, 'products', p.id), {
                                  stockQuantity: Math.max(0, p.stockQuantity - 1),
                                  updatedAt: serverTimestamp(),
                                });
                                await addDoc(collection(db, 'inventoryTransactions'), {
                                  productId: p.id,
                                  delta: -1,
                                  reason: 'Admin manual adjustment (-1)',
                                  actorUid: user.uid,
                                  createdAt: serverTimestamp(),
                                });
                                showToast('Stock reduced by 1.', 'info');
                              }}
                              className="px-3 py-1 rounded-lg border border-[#E5E7EB] dark:border-white/15 font-medium"
                            >
                              -1
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {allProducts.length === 0 && (
                      <tr>
                        <td colSpan={4} className="p-8 text-center text-[#64748B]">
                          No products in inventory yet.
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
              <div>
                <h2 className="text-lg font-semibold text-[#1E242B] dark:text-white">
                  Verified Customers ({topCustomers.length})
                </h2>
                <p className="text-xs text-[#64748B]">
                  Live buyer directory aggregated directly from completed and active Firestore orders.
                </p>
              </div>
              <div className={`${cardCls} overflow-x-auto`}>
                <table className="w-full text-xs">
                  <thead className="bg-[#F8F9FB] dark:bg-[#0D1117] text-left text-[#64748B] border-b border-[#E5E7EB] dark:border-white/10">
                    <tr>
                      <th className="p-3.5 font-medium">Customer</th>
                      <th className="p-3.5 font-medium">Phone</th>
                      <th className="p-3.5 font-medium">City</th>
                      <th className="p-3.5 font-medium">Orders</th>
                      <th className="p-3.5 font-medium">Total Spent</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E7EB] dark:divide-white/10">
                    {topCustomers.map((c) => (
                      <tr key={c.key}>
                        <td className="p-3.5 font-semibold">{c.name}</td>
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
                        <td colSpan={5} className="p-8 text-center text-[#64748B]">
                          No customer purchases recorded yet.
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
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await setDoc(doc(db, 'staffRoles', newStaff.uid.trim()), {
                    uid: newStaff.uid.trim(),
                    email: newStaff.email.trim(),
                    displayName: newStaff.displayName.trim(),
                    role: newStaff.role,
                    active: true,
                    updatedAt: serverTimestamp(),
                  });
                  recordAudit('ASSIGN_ROLE', `staffRoles/${newStaff.uid}`, `${newStaff.email} -> ${newStaff.role}`);
                  showToast('Staff RBAC role assigned.', 'success');
                }}
                className={`${cardCls} p-6 space-y-4`}
              >
                <h2 className="text-lg font-semibold text-[#1E242B] dark:text-white">
                  Assign Staff Role (RBAC)
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <input
                    required
                    value={newStaff.uid}
                    onChange={(e) => setNewStaff({ ...newStaff, uid: e.target.value })}
                    placeholder="Firebase User UID *"
                    className={`${inputCls} font-mono-tabular`}
                  />
                  <input
                    required
                    type="email"
                    value={newStaff.email}
                    onChange={(e) => setNewStaff({ ...newStaff, email: e.target.value })}
                    placeholder="Staff Email *"
                    className={inputCls}
                  />
                  <input
                    value={newStaff.displayName}
                    onChange={(e) => setNewStaff({ ...newStaff, displayName: e.target.value })}
                    placeholder="Staff Name"
                    className={inputCls}
                  />
                  <select
                    value={newStaff.role}
                    onChange={(e) => setNewStaff({ ...newStaff, role: e.target.value as StaffRoleType })}
                    className={inputCls}
                  >
                    <option value="super_admin">Super Admin</option>
                    <option value="product_manager">Product Manager</option>
                    <option value="order_manager">Order Manager</option>
                    <option value="inventory_manager">Inventory Manager</option>
                    <option value="customer_support">Customer Support</option>
                    <option value="marketing_manager">Marketing Manager</option>
                    <option value="accountant">Accountant</option>
                  </select>
                </div>
                <button type="submit" className={primaryBtnCls}>
                  Save Staff Role
                </button>
              </form>

              <div className="space-y-2">
                {staffRoles.map((sr) => (
                  <div key={sr.uid} className={`${cardCls} p-4 flex justify-between items-center text-xs`}>
                    <span className="font-medium">
                      {sr.displayName || sr.email} <span className="text-[#6366F1]">({sr.role})</span>
                    </span>
                    <span className="font-mono-tabular text-[#64748B]">{sr.uid}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'marketing' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await addDoc(collection(db, 'coupons'), {
                    code: newCoupon.code.trim().toUpperCase(),
                    discountType: newCoupon.discountType,
                    value: Number(newCoupon.value),
                    minOrderAmount: Number(newCoupon.minOrderAmount),
                    active: true,
                    updatedAt: serverTimestamp(),
                  });
                  setNewCoupon({ code: '', discountType: 'percentage', value: 10, minOrderAmount: 0 });
                  showToast('Coupon created.', 'success');
                }}
                className={`${cardCls} p-6 space-y-3.5`}
              >
                <h2 className="text-base font-semibold text-[#1E242B] dark:text-white">
                  Create Discount Coupon
                </h2>
                <input
                  required
                  value={newCoupon.code}
                  onChange={(e) => setNewCoupon({ ...newCoupon, code: e.target.value })}
                  placeholder="CODE (e.g. NIKZORAH10)"
                  className={`${inputCls} w-full uppercase font-mono-tabular`}
                />
                <div className="grid grid-cols-2 gap-2.5">
                  <select
                    value={newCoupon.discountType}
                    onChange={(e) => setNewCoupon({ ...newCoupon, discountType: e.target.value })}
                    className={inputCls}
                  >
                    <option value="percentage">Percentage %</option>
                    <option value="fixed">Fixed PKR</option>
                  </select>
                  <input
                    type="number"
                    required
                    value={newCoupon.value}
                    onChange={(e) => setNewCoupon({ ...newCoupon, value: Number(e.target.value) })}
                    className={`${inputCls} font-mono-tabular`}
                  />
                </div>
                <button type="submit" className={primaryBtnCls}>
                  Save Coupon
                </button>
                <div className="pt-3 space-y-1.5 text-xs">
                  {coupons.map((c) => (
                    <div
                      key={c.id}
                      className="flex items-center justify-between py-1.5 border-b border-[#E5E7EB] dark:border-white/10"
                    >
                      <span className="font-mono-tabular font-semibold">
                        {c.code} — {c.value}
                        {c.discountType === 'percentage' ? '%' : ' PKR'}
                      </span>
                      <button
                        type="button"
                        onClick={() => deleteDoc(doc(db, 'coupons', c.id))}
                        className="text-red-500 hover:underline"
                      >
                        Remove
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
                  showToast('Promotional banner published.', 'success');
                }}
                className={`${cardCls} p-6 space-y-3.5`}
              >
                <h2 className="text-base font-semibold text-[#1E242B] dark:text-white">
                  Publish Campaign Banner
                </h2>
                <input
                  required
                  value={newBanner.titleEn}
                  onChange={(e) => setNewBanner({ ...newBanner, titleEn: e.target.value })}
                  placeholder="Banner Headline (English)"
                  className={`${inputCls} w-full`}
                />
                <input
                  value={newBanner.subtitleEn}
                  onChange={(e) => setNewBanner({ ...newBanner, subtitleEn: e.target.value })}
                  placeholder="Subtitle"
                  className={`${inputCls} w-full`}
                />
                <button type="submit" className={primaryBtnCls}>
                  Publish Banner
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
                        Delete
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
                  Customer Review Moderation
                </h2>
                <p className="text-xs text-[#64748B]">
                  Verified buyer reviews stay pending until approved for the product detail page.
                </p>
              </div>
              {reviews.length === 0 ? (
                <p className="text-xs text-[#64748B] py-4">No customer reviews submitted yet.</p>
              ) : (
                <div className="space-y-3">
                  {reviews.map((r) => (
                    <div
                      key={r.id}
                      className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 flex flex-wrap justify-between items-center gap-3 text-xs"
                    >
                      <div>
                        <p className="font-semibold text-[#1E242B] dark:text-white">
                          {r.authorName} ({r.rating}★)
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
                            Approve
                          </button>
                        ) : (
                          <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 font-medium">
                            Approved
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => deleteDoc(doc(db, 'reviews', r.id))}
                          className="px-2.5 py-1 rounded-lg border border-red-200 text-red-600 hover:bg-red-50"
                        >
                          Delete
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
                  Website Content &amp; Store Settings
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <input
                    value={cmsForm.announcementEn}
                    onChange={(e) => setCmsForm({ ...cmsForm, announcementEn: e.target.value })}
                    placeholder="Announcement Bar (EN)"
                    className={inputCls}
                  />
                  <input
                    value={cmsForm.announcementUr}
                    onChange={(e) => setCmsForm({ ...cmsForm, announcementUr: e.target.value })}
                    placeholder="Announcement Bar (UR)"
                    dir="rtl"
                    className={inputCls}
                  />
                  <input
                    value={cmsForm.heroHeadlineEn}
                    onChange={(e) => setCmsForm({ ...cmsForm, heroHeadlineEn: e.target.value })}
                    placeholder="Hero Headline (EN)"
                    className={inputCls}
                  />
                  <input
                    value={cmsForm.heroHeadlineUr}
                    onChange={(e) => setCmsForm({ ...cmsForm, heroHeadlineUr: e.target.value })}
                    placeholder="Hero Headline (UR)"
                    dir="rtl"
                    className={inputCls}
                  />
                  <input
                    value={cmsForm.featuredCollectionsTitleEn || ''}
                    onChange={(e) =>
                      setCmsForm({ ...cmsForm, featuredCollectionsTitleEn: e.target.value })
                    }
                    placeholder="Featured Collections Heading (EN, default: Featured Collections)"
                    className={inputCls}
                  />
                  <input
                    value={cmsForm.featuredCollectionsTitleUr || ''}
                    onChange={(e) =>
                      setCmsForm({ ...cmsForm, featuredCollectionsTitleUr: e.target.value })
                    }
                    placeholder="Featured Collections Heading (اردو)"
                    dir="rtl"
                    className={inputCls}
                  />
                  <input
                    value={cmsForm.logoUrl || ''}
                    onChange={(e) => setCmsForm({ ...cmsForm, logoUrl: e.target.value })}
                    placeholder="Official NikZorah Logo Image URL (optional)"
                    className={inputCls}
                  />
                  <input
                    value={cmsForm.whatsappNumber}
                    onChange={(e) => setCmsForm({ ...cmsForm, whatsappNumber: e.target.value })}
                    placeholder="Customer Care WhatsApp (03065257564)"
                    className={`${inputCls} font-mono-tabular`}
                  />
                  <div>
                    <label className="text-[11px] font-medium text-[#64748B] block mb-1">
                      Default Shipping Fee (PKR)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={cmsForm.shippingFeePkr}
                      onChange={(e) => setCmsForm({ ...cmsForm, shippingFeePkr: Number(e.target.value) })}
                      placeholder="Shipping Fee PKR"
                      className={`${inputCls} w-full font-mono-tabular`}
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-medium text-[#64748B] block mb-1">
                      Free Shipping Threshold (PKR)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={cmsForm.freeShippingThresholdPkr}
                      onChange={(e) =>
                        setCmsForm({ ...cmsForm, freeShippingThresholdPkr: Number(e.target.value) })
                      }
                      placeholder="Free Shipping Threshold PKR"
                      className={`${inputCls} w-full font-mono-tabular`}
                    />
                  </div>
                </div>
                <div>
                  <label className="text-[11px] font-medium text-[#64748B] block mb-1">
                    Manual Courier Options for Checkout &amp; Order Dispatch (comma-separated)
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
                  placeholder="About Us (EN)"
                  className={`${inputCls} w-full`}
                />
                <div className="flex flex-wrap items-center gap-3">
                  <button type="submit" className={primaryBtnCls}>
                    Save Storefront &amp; Shipping Settings
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('categories')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-white/15 hover:border-[#6366F1] text-[#1E242B] dark:text-white transition-colors"
                  >
                    <Layers className="w-3.5 h-3.5 text-[#F06A28]" />
                    <span>Manage Pinned Homepage Categories</span>
                  </button>
                </div>
              </form>
            </div>
          )}

          {tab === 'support' && (
            <div className="space-y-4">
              <h2 className="text-lg font-semibold text-[#1E242B] dark:text-white">
                Customer Support Tickets
              </h2>
              {tickets.length === 0 ? (
                <div className={`${cardCls} p-8 text-xs text-[#64748B]`}>
                  No support tickets submitted yet.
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
                        <option value="open">Open</option>
                        <option value="in_progress">In Progress</option>
                        <option value="resolved">Resolved</option>
                        <option value="closed">Closed</option>
                      </select>
                    </div>
                    <div className="flex gap-2">
                      <input
                        value={ticketReplyText[tk.id] || ''}
                        onChange={(e) => setTicketReplyText({ ...ticketReplyText, [tk.id]: e.target.value })}
                        placeholder="Reply as NikZorah Support..."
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
                          showToast('Support reply sent.', 'success');
                        }}
                        className={primaryBtnCls}
                      >
                        Send Reply
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'finance' && (
            <div className="space-y-6">
              <h2 className="text-lg font-semibold text-[#1E242B] dark:text-white">
                Financial Accounting &amp; P&amp;L
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                <div className={`${cardCls} p-4`}>
                  <p className="text-xs text-[#64748B]">Order Value (Excl. Cancelled)</p>
                  <p className="font-mono-tabular text-lg font-bold mt-1">
                    PKR {metrics.orderValueTotal.toLocaleString()}
                  </p>
                </div>
                <div className={`${cardCls} p-4`}>
                  <p className="text-xs text-[#64748B]">Actual Payments Collected</p>
                  <p className="font-mono-tabular text-lg font-bold text-emerald-600 mt-1">
                    PKR {metrics.collectedRevenue.toLocaleString()}
                  </p>
                </div>
                <div className={`${cardCls} p-4`}>
                  <p className="text-xs text-[#64748B]">COD Pending Collection</p>
                  <p className="font-mono-tabular text-lg font-bold text-[#6366F1] mt-1">
                    PKR {metrics.codPending.toLocaleString()}
                  </p>
                </div>
                <div className={`${cardCls} p-4`}>
                  <p className="text-xs text-[#64748B]">Refunds Issued</p>
                  <p className="font-mono-tabular text-lg font-bold mt-1">
                    PKR {metrics.refundedTotal.toLocaleString()}
                  </p>
                </div>
                <div className={`${cardCls} p-4`}>
                  <p className="text-xs text-[#64748B]">Total Expenses</p>
                  <p className="font-mono-tabular text-lg font-bold text-red-600 mt-1">
                    PKR {metrics.expensesTotal.toLocaleString()}
                  </p>
                </div>
                <div className={`${cardCls} p-4`}>
                  <p className="text-xs text-[#64748B]">Net Collected Profit</p>
                  <p className="font-mono-tabular text-lg font-bold mt-1">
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
                  showToast('Expense recorded.', 'success');
                }}
                className={`${cardCls} p-6 space-y-3.5`}
              >
                <h3 className="text-base font-semibold text-[#1E242B] dark:text-white">
                  Record Business Expense
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                  <select
                    value={newExpense.category}
                    onChange={(e) => setNewExpense({ ...newExpense, category: e.target.value })}
                    className={inputCls}
                  >
                    {[
                      'Product Purchase',
                      'Packaging',
                      'Courier',
                      'Advertising',
                      'Marketing',
                      'Staff Expenses',
                      'Operating Expenses',
                      'Other Expenses',
                    ].map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <input
                    required
                    value={newExpense.description}
                    onChange={(e) => setNewExpense({ ...newExpense, description: e.target.value })}
                    placeholder="Description"
                    className={`${inputCls} sm:col-span-2`}
                  />
                  <input
                    type="number"
                    required
                    min={0}
                    value={newExpense.amount}
                    onChange={(e) => setNewExpense({ ...newExpense, amount: Number(e.target.value) })}
                    placeholder="Amount PKR"
                    className={`${inputCls} font-mono-tabular`}
                  />
                </div>
                <button type="submit" className={primaryBtnCls}>
                  Save Expense
                </button>
              </form>
            </div>
          )}

          {tab === 'integrations' && (
            <div className="space-y-6">
              <div className={`${cardCls} p-6 space-y-4 border-l-4 border-l-emerald-500`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                      Current Mode: Cash on Delivery (COD) &amp; Manual Fulfillment
                    </span>
                    <h2 className="text-lg font-semibold text-[#1E242B] dark:text-white mt-1.5">
                      Payment Gateway &amp; Courier Feature Flags
                    </h2>
                    <p className="text-xs text-[#64748B] mt-1 max-w-2xl">
                      Enable or disable each payment gateway and courier API independently without requiring API keys, merchant IDs, or bank credentials during development.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={savingFlags}
                    onClick={handleResetCodOnlyMode}
                    className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#E5E7EB] dark:border-white/15 hover:border-emerald-500 transition-colors disabled:opacity-50"
                  >
                    Reset to COD-Only Mode
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {(
                    [
                      {
                        key: 'cod' as keyof IntegrationFeatureFlags,
                        title: 'Cash on Delivery (COD)',
                        note: 'Primary active payment method',
                      },
                      {
                        key: 'jazzcash' as keyof IntegrationFeatureFlags,
                        title: 'JazzCash Gateway',
                        note: 'External gateway (Optional)',
                      },
                      {
                        key: 'easypaisa' as keyof IntegrationFeatureFlags,
                        title: 'Easypaisa Online',
                        note: 'External gateway (Optional)',
                      },
                      {
                        key: 'stripe' as keyof IntegrationFeatureFlags,
                        title: 'Stripe Card Checkout',
                        note: 'External gateway (Optional)',
                      },
                      {
                        key: 'raast' as keyof IntegrationFeatureFlags,
                        title: 'Raast Instant Pay',
                        note: 'External bank rail (Optional)',
                      },
                      {
                        key: 'tcsCourier' as keyof IntegrationFeatureFlags,
                        title: 'TCS Courier Live API',
                        note: 'Manual dispatch used when OFF',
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
                    Server Integration Registry (No Required Third-Party Keys)
                  </h3>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    Firebase Auth, Firestore, COD Checkout, and WhatsApp Support (03065257564) operate with zero external payment or courier credentials.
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
                          ? 'Active'
                          : info.mode === 'live'
                          ? 'Connected'
                          : info.mode === 'disabled'
                          ? 'Disabled (Manual / COD Mode)'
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
                          <p className="text-[#64748B] font-mono-tabular">
                            {(info.requiredEnv || []).length > 0
                              ? `Optional Env Keys: ${(info.requiredEnv || []).join(', ')}`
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
                Security &amp; Admin Audit Logs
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
                  <p className="p-6 text-center text-[#64748B]">No admin audit entries recorded yet.</p>
                )}
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
};
