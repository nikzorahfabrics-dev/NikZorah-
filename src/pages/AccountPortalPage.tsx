import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  User as UserIcon,
  Package,
  MapPin,
  Headphones,
  Settings,
  LogOut,
  Bell,
  Send,
  Heart,
  RotateCcw,
  Star,
  Trash2,
  CheckCircle2,
  Truck,
  AlertCircle,
  RefreshCw,
  Search,
  Copy,
  Clock,
  XCircle,
} from 'lucide-react';
import { sendEmailVerification } from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { useApp } from '../contexts/AppContext';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { SafeImage } from '../components/SafeImage';
import type {
  BackInStockAlertDoc,
  OrderDoc,
  ReviewDoc,
  SavedAddress,
  SupportTicketDoc,
  TicketMessageDoc,
} from '../types/nikzorah';

export type AccountSection =
  | 'profile'
  | 'orders'
  | 'wishlist'
  | 'addresses'
  | 'returns'
  | 'reviews'
  | 'notifications'
  | 'support'
  | 'settings';

const PROGRESS_STEPS = ['Pending', 'Confirmed', 'Processing', 'Shipped', 'Delivered'] as const;

function getProgressStepIndex(status: string): number {
  if (status === 'Pending') return 0;
  if (status === 'Confirmed') return 1;
  if (status === 'Processing' || status === 'Packed') return 2;
  if (status === 'Dispatched' || status === 'Shipped' || status === 'Out for Delivery') return 3;
  if (status === 'Delivered') return 4;
  return -1;
}

export const AccountPortalPage: React.FC<{
  initialSection?: AccountSection;
}> = ({ initialSection = 'profile' }) => {
  const {
    user,
    userAccount,
    privateProfile,
    products,
    wishlistIds,
    toggleWishlist,
    addToCart,
    getEffectivePrice,
    logout,
    language,
    setLanguage,
    theme,
    setTheme,
    showToast,
    t,
  } = useApp();
  const navigate = useNavigate();
  const location = useLocation();

  const [section, setSection] = useState<AccountSection>(initialSection);
  const [orders, setOrders] = useState<OrderDoc[]>([]);
  const [tickets, setTickets] = useState<SupportTicketDoc[]>([]);
  const [myReviews, setMyReviews] = useState<ReviewDoc[]>([]);
  const [stockAlerts, setStockAlerts] = useState<BackInStockAlertDoc[]>([]);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [ticketMessages, setTicketMessages] = useState<TicketMessageDoc[]>([]);

  const [trackingQuery, setTrackingQuery] = useState('');
  const [trackedOrder, setTrackedOrder] = useState<OrderDoc | null>(null);
  const [trackingLookupLoading, setTrackingLookupLoading] = useState(false);
  const [trackingLookupError, setTrackingLookupError] = useState<string | null>(null);

  const [displayName, setDisplayName] = useState(userAccount?.displayName || '');
  const [phone, setPhone] = useState(privateProfile?.phone || '');
  const [newAddress, setNewAddress] = useState<Omit<SavedAddress, 'id'>>({
    label: 'Home',
    fullName: '',
    phone: '',
    city: '',
    address: '',
    postalCode: '',
    isDefault: true,
  });

  const [activeActionOrder, setActiveActionOrder] = useState<{
    id: string;
    type: 'cancel' | 'return';
  } | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [submittingAction, setSubmittingAction] = useState(false);

  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketOrderNum, setTicketOrderNum] = useState('');
  const [ticketReply, setTicketReply] = useState('');
  const [resendingVerification, setResendingVerification] = useState(false);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    setDisplayName(userAccount?.displayName || user?.displayName || '');
    setPhone(privateProfile?.phone || '');
  }, [userAccount, privateProfile, user]);

  useEffect(() => {
    if (!user) return;
    const unsubOrders = onSnapshot(
      query(collection(db, 'orders'), where('userId', '==', user.uid)),
      (snap) => {
        setOrders(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<OrderDoc, 'id'>) })));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'orders')
    );

    const unsubTickets = onSnapshot(
      query(collection(db, 'supportTickets'), where('userId', '==', user.uid)),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SupportTicketDoc, 'id'>) }));
        setTickets(list);
        if (!selectedTicketId && list[0]) setSelectedTicketId(list[0].id);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'supportTickets')
    );

    const unsubReviews = onSnapshot(
      query(collection(db, 'reviews'), where('userId', '==', user.uid)),
      (snap) => {
        setMyReviews(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ReviewDoc, 'id'>) })));
      },
      () => {}
    );

    const unsubAlerts = onSnapshot(
      query(collection(db, 'backInStockAlerts'), where('userId', '==', user.uid)),
      (snap) => {
        setStockAlerts(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BackInStockAlertDoc, 'id'>) })));
      },
      () => {}
    );

    return () => {
      unsubOrders();
      unsubTickets();
      unsubReviews();
      unsubAlerts();
    };
  }, [user]);

  useEffect(() => {
    if (!selectedTicketId) return;
    const unsub = onSnapshot(
      query(collection(db, 'supportTickets', selectedTicketId, 'messages'), orderBy('createdAt', 'asc')),
      (snap) => {
        setTicketMessages(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TicketMessageDoc, 'id'>) })));
      },
      () => {}
    );
    return () => unsub();
  }, [selectedTicketId]);

  const lookupOrderById = async (rawOrderId: string) => {
    const clean = rawOrderId.trim();
    if (!clean || !user) return;
    setTrackingLookupError(null);

    const localMatch = orders.find(
      (o) => o.id === clean || o.orderNumber.toLowerCase() === clean.toLowerCase()
    );
    if (localMatch) {
      setTrackedOrder(localMatch);
      return;
    }

    setTrackingLookupLoading(true);
    try {
      if (/^[a-zA-Z0-9_-]{1,128}$/.test(clean)) {
        try {
          const snap = await getDoc(doc(db, 'orders', clean));
          if (snap.exists()) {
            setTrackedOrder({ id: snap.id, ...(snap.data() as Omit<OrderDoc, 'id'>) });
            return;
          }
        } catch {
          // Non-existent document ID or restricted doc: continue to orderNumber lookup
        }
      }

      const numSnap = await getDocs(
        query(
          collection(db, 'orders'),
          where('userId', '==', user.uid),
          where('orderNumber', '==', clean.toUpperCase())
        )
      );
      if (!numSnap.empty) {
        const d = numSnap.docs[0];
        setTrackedOrder({ id: d.id, ...(d.data() as Omit<OrderDoc, 'id'>) });
        return;
      }

      setTrackedOrder(null);
      setTrackingLookupError(`No shipment found for order ID "${clean}". Check your order_id and try again.`);
    } catch {
      setTrackedOrder(null);
      setTrackingLookupError('Unable to access that order ID. You can only track orders belonging to your account.');
    } finally {
      setTrackingLookupLoading(false);
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const paramOrderId = params.get('order_id');
    if (paramOrderId && user) {
      setSection('orders');
      setTrackingQuery(paramOrderId);
      void lookupOrderById(paramOrderId);
    }
  }, [location.search, user]);

  useEffect(() => {
    if (!trackedOrder) return;
    const synced = orders.find((o) => o.id === trackedOrder.id);
    if (synced) setTrackedOrder(synced);
  }, [orders]);

  if (!user) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="font-display text-3xl font-semibold">Sign In to Your Account</h1>
        <p className="text-sm text-[#64748B] dark:text-[#94A3B8]">
          Access your orders, wishlist, saved addresses, and support tickets.
        </p>
        <Link
          to="/login"
          className="inline-block px-6 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white hover:bg-[#D9581A]"
        >
          Sign In / Register
        </Link>
      </div>
    );
  }

  const wishlistedProducts = products.filter((p) => wishlistIds.includes(p.id));
  const returnRelatedOrders = orders.filter(
    (o) =>
      o.orderStatus === 'Delivered' ||
      o.orderStatus === 'Returned' ||
      o.orderStatus === 'Refunded' ||
      o.returnRequested ||
      o.cancellationRequested
  );

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await setDoc(
        doc(db, 'users', user.uid),
        {
          uid: user.uid,
          displayName: displayName.trim(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      await setDoc(
        doc(db, 'users', user.uid, 'private', 'profile'),
        {
          userId: user.uid,
          phone: phone.trim(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      showToast('Profile saved.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
    }
  };

  const handleAddAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    const list = [...(privateProfile?.addresses || [])];
    list.push({ ...newAddress, id: `addr_${Date.now()}` });
    try {
      await setDoc(
        doc(db, 'users', user.uid, 'private', 'profile'),
        {
          userId: user.uid,
          addresses: list.slice(0, 10),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      setNewAddress({ label: 'Home', fullName: '', phone: '', city: '', address: '', postalCode: '' });
      showToast('Address saved.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}/private/profile`);
    }
  };

  const handleSubmitOrderAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeActionOrder || !actionReason.trim() || submittingAction) return;
    setSubmittingAction(true);
    try {
      const reasonText = actionReason.trim().slice(0, 400);
      await updateDoc(doc(db, 'orders', activeActionOrder.id), {
        ...(activeActionOrder.type === 'cancel'
          ? { cancellationRequested: true, cancellationReason: reasonText }
          : { returnRequested: true, returnReason: reasonText }),
        updatedAt: serverTimestamp(),
      });
      showToast(
        `${activeActionOrder.type === 'cancel' ? 'Cancellation' : 'Return'} request sent to NikZorah support.`,
        'success'
      );
      setActiveActionOrder(null);
      setActionReason('');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${activeActionOrder.id}`);
    } finally {
      setSubmittingAction(false);
    }
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticketSubject.trim()) return;
    try {
      const ref = await addDoc(collection(db, 'supportTickets'), {
        userId: user.uid,
        customerName: userAccount?.displayName || user.email || 'Customer',
        subject: ticketSubject.trim(),
        orderNumber: ticketOrderNum.trim(),
        priority: 'medium',
        status: 'open',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setTicketSubject('');
      setTicketOrderNum('');
      setSelectedTicketId(ref.id);
      showToast('Support ticket created.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'supportTickets');
    }
  };

  const handleSendTicketMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicketId || !ticketReply.trim()) return;
    try {
      await addDoc(collection(db, 'supportTickets', selectedTicketId, 'messages'), {
        senderId: user.uid,
        senderRole: 'customer',
        text: ticketReply.trim(),
        createdAt: serverTimestamp(),
      });
      setTicketReply('');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `supportTickets/${selectedTicketId}/messages`);
    }
  };

  const handleNotificationToggle = async () => {
    if ('Notification' in window) {
      const perm = await Notification.requestPermission();
      await setDoc(
        doc(db, 'users', user.uid, 'private', 'profile'),
        {
          userId: user.uid,
          notificationsEnabled: perm === 'granted',
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      showToast(perm === 'granted' ? 'Notifications enabled.' : 'Notification permission declined.', 'info');
    }
  };

  const handleMarketingConsentToggle = async () => {
    const nextValue = !privateProfile?.marketingConsent;
    await setDoc(
      doc(db, 'users', user.uid, 'private', 'profile'),
      {
        userId: user.uid,
        marketingConsent: nextValue,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    showToast(nextValue ? 'Subscribed to NikZorah updates.' : 'Marketing updates paused.', 'success');
  };

  const navItems: Array<{ id: AccountSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'profile', label: 'My Profile', icon: UserIcon },
    { id: 'orders', label: `My Orders (${orders.length})`, icon: Package },
    { id: 'wishlist', label: `Wishlist (${wishlistedProducts.length})`, icon: Heart },
    { id: 'addresses', label: 'Saved Addresses', icon: MapPin },
    { id: 'returns', label: 'Returns & Refunds', icon: RotateCcw },
    { id: 'reviews', label: `My Reviews (${myReviews.length})`, icon: Star },
    { id: 'notifications', label: `Alerts (${stockAlerts.length})`, icon: Bell },
    { id: 'support', label: 'Support Tickets', icon: Headphones },
    { id: 'settings', label: 'Preferences & Privacy', icon: Settings },
  ];

  const renderOrderActionForm = (orderId: string) => {
    if (!activeActionOrder || activeActionOrder.id !== orderId) return null;
    return (
      <form
        onSubmit={handleSubmitOrderAction}
        className="mt-3 p-3.5 rounded-lg bg-[#F8F9FB] dark:bg-[#1A222B] border border-[#E5E7EB] dark:border-[#26313E] space-y-2.5"
      >
        <p className="text-xs font-semibold">
          {activeActionOrder.type === 'cancel' ? 'Reason for Cancellation Request' : 'Reason for Return / Refund Request'}
        </p>
        <textarea
          required
          rows={2}
          value={actionReason}
          onChange={(e) => setActionReason(e.target.value)}
          placeholder={
            activeActionOrder.type === 'cancel'
              ? 'Please share why you want to cancel this order before dispatch...'
              : 'Describe product condition, issue, or reason for return...'
          }
          className="w-full px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419]"
        />
        <div className="flex items-center gap-2">
          <button
            type="submit"
            disabled={submittingAction}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white disabled:opacity-50"
          >
            {submittingAction ? 'Submitting...' : 'Submit Request'}
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveActionOrder(null);
              setActionReason('');
            }}
            className="px-3 py-1.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E]"
          >
            Cancel
          </button>
        </div>
      </form>
    );
  };

  return (
    <div className="bg-[#F8F9FB] dark:bg-[#0F1419] min-h-[75vh]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 grid grid-cols-1 lg:grid-cols-12 gap-8">
        <aside className="lg:col-span-3 space-y-1.5 bg-white dark:bg-[#161D24] p-4 rounded-xl border border-[#E5E7EB] dark:border-[#26313E] h-fit">
          <div className="pb-3 mb-3 border-b border-[#E5E7EB] dark:border-[#26313E]">
            <p className="font-semibold text-base truncate">{userAccount?.displayName || user.displayName || user.email}</p>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8] truncate">{user.email || user.phoneNumber}</p>
          </div>

          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors ${
                  section === item.id
                    ? 'bg-[#1E242B] text-white dark:bg-[#F06A28] dark:text-white'
                    : 'text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F2EE] dark:hover:bg-[#1A222B]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={async () => {
              await logout();
              navigate('/');
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/20"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span>Sign Out</span>
          </button>
        </aside>

        <main className="lg:col-span-9 space-y-6">
          {user.email && !user.emailVerified && (
            <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-start gap-2.5 text-amber-900 dark:text-amber-200">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">Email Verification Needed for Checkout</p>
                  <p>Check your inbox ({user.email}) and verify your account before placing an order.</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={resendingVerification}
                  onClick={async () => {
                    setResendingVerification(true);
                    try {
                      await sendEmailVerification(user);
                      showToast('Verification link sent.', 'success');
                    } catch {
                      showToast('Wait a moment before resending.', 'error');
                    } finally {
                      setResendingVerification(false);
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#F06A28] text-white font-medium"
                >
                  {resendingVerification ? 'Sending...' : 'Resend Link'}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await user.reload();
                    if (auth.currentUser?.emailVerified) {
                      showToast('Email verified!', 'success');
                    } else {
                      showToast('Still unverified — check your email inbox.', 'info');
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white dark:bg-[#161D24] inline-flex items-center gap-1"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Refresh
                </button>
              </div>
            </div>
          )}

          {section === 'profile' && (
            <form
              onSubmit={handleSaveProfile}
              className="p-6 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-4"
            >
              <h1 className="font-display text-2xl font-semibold">Profile Details</h1>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-medium block mb-1">Full Name</label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium block mb-1">Email</label>
                  <input
                    type="text"
                    disabled
                    value={user.email || ''}
                    className="w-full px-3.5 py-2 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-[#F8F9FB] dark:bg-[#1A222B] opacity-75"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium block mb-1">Phone Number</label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="0300..."
                    className="w-full px-3.5 py-2 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white hover:bg-[#D9581A]"
              >
                Save Changes
              </button>
            </form>
          )}

          {section === 'orders' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h1 className="font-display text-2xl font-semibold">My Orders &amp; Shipment Tracking</h1>
                {orders.length > 0 && (
                  <span className="text-xs text-[#64748B] dark:text-[#94A3B8] font-mono-tabular">
                    {orders.length} order{orders.length === 1 ? '' : 's'}
                  </span>
                )}
              </div>

              {/* Order ID Shipment Status Tracker */}
              <div className="p-5 sm:p-6 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-[#1E242B] dark:text-white flex items-center gap-2">
                      <Truck className="w-4 h-4 text-[#F06A28]" />
                      <span>Track Shipment by Order ID</span>
                    </h2>
                    <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5">
                      Enter your database <span className="font-mono-tabular">order_id</span> or order number (e.g. NZ-...) to view live shipment progress.
                    </p>
                  </div>
                  {trackedOrder && (
                    <button
                      type="button"
                      onClick={() => {
                        setTrackedOrder(null);
                        setTrackingQuery('');
                        setTrackingLookupError(null);
                      }}
                      className="text-xs text-[#64748B] hover:text-[#1E242B] dark:hover:text-white"
                    >
                      Clear view
                    </button>
                  )}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void lookupOrderById(trackingQuery);
                  }}
                  className="flex flex-col sm:flex-row gap-2.5"
                >
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-[#64748B] absolute start-3 top-2.5" />
                    <input
                      type="text"
                      value={trackingQuery}
                      onChange={(e) => setTrackingQuery(e.target.value)}
                      placeholder="Paste order_id or Order # (e.g. NZ-...)"
                      className="w-full ps-9 pe-3 py-2 text-xs font-mono-tabular rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={trackingLookupLoading || !trackingQuery.trim()}
                    className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#F06A28] text-white hover:bg-[#D9581A] disabled:opacity-50 transition-colors"
                  >
                    {trackingLookupLoading ? 'Checking...' : 'Track Shipment'}
                  </button>
                </form>

                {orders.length > 0 && !trackedOrder && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="text-[#64748B] dark:text-[#94A3B8]">Quick select:</span>
                    {orders.slice(0, 4).map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => {
                          setTrackingQuery(o.id);
                          setTrackedOrder(o);
                          setTrackingLookupError(null);
                        }}
                        className="px-2 py-1 rounded border border-[#E5E7EB] dark:border-[#26313E] font-mono-tabular hover:border-[#F06A28] hover:text-[#F06A28] transition-colors"
                      >
                        {o.orderNumber}
                      </button>
                    ))}
                  </div>
                )}

                {trackingLookupError && (
                  <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{trackingLookupError}</span>
                  </div>
                )}

                {trackedOrder && (() => {
                  const activeStep = getProgressStepIndex(trackedOrder.orderStatus);
                  const isTerminalException = ['Cancelled', 'Returned', 'Refunded'].includes(
                    trackedOrder.orderStatus
                  );
                  const historyEvents = [...(trackedOrder.trackingHistory || [])].reverse();
                  const pct =
                    activeStep >= 0
                      ? Math.round((activeStep / (PROGRESS_STEPS.length - 1)) * 100)
                      : 0;

                  return (
                    <div className="p-4 sm:p-5 rounded-xl bg-[#F8F9FB] dark:bg-[#0F1419] border border-[#E5E7EB] dark:border-[#26313E] space-y-5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono-tabular text-sm font-bold text-[#1E242B] dark:text-white">
                              {trackedOrder.orderNumber}
                            </span>
                            <span
                              className={`px-2 py-0.5 text-[11px] font-semibold rounded-md ${
                                isTerminalException
                                  ? 'bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300'
                                  : trackedOrder.orderStatus === 'Delivered'
                                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                                  : 'bg-[#FFF3EC] text-[#D9581A] dark:bg-[#F06A28]/20 dark:text-[#F59E0B]'
                              }`}
                            >
                              {trackedOrder.orderStatus}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#64748B] dark:text-[#94A3B8] font-mono-tabular">
                            <span>order_id: {trackedOrder.id}</span>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard?.writeText(trackedOrder.id);
                                showToast('Order ID copied.', 'info');
                              }}
                              aria-label="Copy order_id"
                              className="hover:text-[#F06A28]"
                            >
                              <Copy className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                        <div className="text-end text-xs">
                          <p className="font-mono-tabular font-bold text-[#1E242B] dark:text-white">
                            PKR {trackedOrder.total.toLocaleString()}
                          </p>
                          <p className="text-[#64748B] dark:text-[#94A3B8]">
                            {trackedOrder.city} · {trackedOrder.courier || 'NikZorah Dispatch'}
                          </p>
                        </div>
                      </div>

                      {isTerminalException ? (
                        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900 flex items-center gap-2.5 text-xs text-red-700 dark:text-red-300">
                          <XCircle className="w-4 h-4 shrink-0" />
                          <span>
                            This shipment is marked as <strong>{trackedOrder.orderStatus}</strong>.
                            {trackedOrder.cancellationReason
                              ? ` Reason: ${trackedOrder.cancellationReason}`
                              : trackedOrder.returnReason
                              ? ` Reason: ${trackedOrder.returnReason}`
                              : ''}
                          </span>
                        </div>
                      ) : (
                        <div className="space-y-3">
                          <div className="relative pt-1">
                            <div className="h-1.5 w-full rounded-full bg-[#E5E7EB] dark:bg-[#26313E] overflow-hidden">
                              <div
                                className="h-full bg-[#F06A28] transition-all duration-500"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                          <div className="grid grid-cols-5 gap-2">
                            {PROGRESS_STEPS.map((label, idx) => {
                              const done = activeStep >= idx;
                              const current = activeStep === idx;
                              return (
                                <div key={label} className="space-y-1">
                                  <div className="flex items-center gap-1">
                                    <span
                                      className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold ${
                                        done
                                          ? 'bg-[#F06A28] text-white'
                                          : 'bg-[#E5E7EB] dark:bg-[#26313E] text-[#64748B]'
                                      }`}
                                    >
                                      {done ? '✓' : idx + 1}
                                    </span>
                                    <span
                                      className={`text-[11px] truncate ${
                                        current
                                          ? 'font-bold text-[#F06A28]'
                                          : done
                                          ? 'font-semibold text-[#1E242B] dark:text-white'
                                          : 'text-[#64748B] dark:text-[#94A3B8]'
                                      }`}
                                    >
                                      {label}
                                    </span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {trackedOrder.tcsConsignmentNumber && (
                        <div className="p-3 rounded-lg bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="inline-flex items-center gap-1.5 font-mono-tabular">
                            <Truck className="w-3.5 h-3.5 text-[#3B5BDB]" />
                            TCS Consignment #: <strong>{trackedOrder.tcsConsignmentNumber}</strong>
                          </span>
                          <span className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                            Courier: {trackedOrder.courier || 'TCS'}
                          </span>
                        </div>
                      )}

                      <div className="space-y-2.5">
                        <p className="text-xs font-semibold text-[#1E242B] dark:text-white flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 text-[#F06A28]" />
                          <span>Shipment Updates Timeline</span>
                        </p>
                        {historyEvents.length === 0 ? (
                          <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                            Order recorded in database ({trackedOrder.orderStatus}). Further courier scan updates will appear here.
                          </p>
                        ) : (
                          <div className="space-y-2 border-s-2 border-[#E5E7EB] dark:border-[#26313E] ms-2 ps-4">
                            {historyEvents.map((ev, idx) => (
                              <div key={`${ev.timestamp}-${idx}`} className="relative text-xs">
                                <span
                                  className={`w-2 h-2 rounded-full absolute -start-[21px] top-1.5 ${
                                    idx === 0 ? 'bg-[#F06A28]' : 'bg-[#94A3B8]'
                                  }`}
                                />
                                <p className="font-semibold text-[#1E242B] dark:text-white">
                                  {ev.status}{' '}
                                  <span className="font-normal text-[#64748B] dark:text-[#94A3B8]">
                                    — {ev.location}
                                  </span>
                                </p>
                                <p className="text-[#64748B] dark:text-[#94A3B8]">{ev.note}</p>
                                <p className="text-[10px] font-mono-tabular text-[#94A3B8]">
                                  {ev.timestamp}
                                </p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}
              </div>

              {orders.length === 0 ? (
                <div className="p-8 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] text-sm text-[#64748B] dark:text-[#94A3B8]">
                  You have not placed any orders yet.
                </div>
              ) : (
                orders.map((o) => {
                  const stepIdx = getProgressStepIndex(o.orderStatus);
                  const latestEvent =
                    o.trackingHistory && o.trackingHistory.length > 0
                      ? o.trackingHistory[o.trackingHistory.length - 1]
                      : null;

                  return (
                    <div
                      key={o.id}
                      className="p-6 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="font-mono-tabular font-semibold">{o.orderNumber}</p>
                          <p className="text-[11px] font-mono-tabular text-[#94A3B8]">
                            order_id: {o.id}
                          </p>
                          <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5">
                            {o.paymentMethod} · Payment: {o.paymentStatus} · Status: {o.orderStatus}
                          </p>
                        </div>
                        <span className="font-mono-tabular text-sm font-bold text-[#1E242B] dark:text-white">
                          PKR {o.total.toLocaleString()}
                        </span>
                      </div>

                      {stepIdx >= 0 && (
                        <div className="space-y-2 pt-1">
                          <div className="grid grid-cols-5 gap-1.5">
                            {PROGRESS_STEPS.map((label, i) => {
                              const reached = i <= stepIdx;
                              return (
                                <div key={label} className="space-y-1">
                                  <div
                                    className={`h-1.5 rounded-full transition-colors ${
                                      reached
                                        ? 'bg-[#F06A28]'
                                        : 'bg-[#E5E7EB] dark:bg-[#26313E]'
                                    }`}
                                  />
                                  <p
                                    className={`text-[10px] truncate ${
                                      reached
                                        ? 'font-semibold text-[#F06A28]'
                                        : 'text-[#64748B] dark:text-[#94A3B8]'
                                    }`}
                                  >
                                    {label}
                                  </p>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {o.tcsConsignmentNumber && (
                        <p className="text-xs font-mono-tabular flex items-center gap-1.5">
                          <Truck className="w-3.5 h-3.5 text-[#3B5BDB]" />
                          <span>TCS Consignment #: {o.tcsConsignmentNumber}</span>
                        </p>
                      )}

                      {latestEvent && (
                        <p className="text-xs text-[#64748B] dark:text-[#94A3B8] flex items-start gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                          <span>
                            {latestEvent.status} — {latestEvent.note} ({latestEvent.location})
                          </span>
                        </p>
                      )}

                      {o.cancellationRequested && (
                        <p className="text-xs text-red-600 dark:text-red-400">
                          Cancellation requested: {o.cancellationReason}
                        </p>
                      )}
                      {o.returnRequested && (
                        <p className="text-xs text-amber-600 dark:text-amber-400">
                          Return requested: {o.returnReason}
                        </p>
                      )}

                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setTrackingQuery(o.id);
                            setTrackedOrder(o);
                            setTrackingLookupError(null);
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                          className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#FFF3EC] dark:bg-[#F06A28]/15 text-[#D9581A] dark:text-[#F59E0B] hover:bg-[#F06A28] hover:text-white transition-colors inline-flex items-center gap-1.5"
                        >
                          <Truck className="w-3.5 h-3.5" />
                          <span>Track Progress</span>
                        </button>
                        <Link
                          to={`/order-confirmation/${o.id}`}
                          className="px-3 py-1.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] hover:border-[#1E242B]"
                        >
                          View Invoice / Details
                        </Link>
                        {!['Delivered', 'Cancelled', 'Returned', 'Refunded'].includes(o.orderStatus) &&
                          !o.cancellationRequested && (
                            <button
                              type="button"
                              onClick={() => {
                                setActiveActionOrder({ id: o.id, type: 'cancel' });
                                setActionReason('');
                              }}
                              className="px-3 py-1.5 text-xs rounded-lg border border-red-200 text-red-600 dark:border-red-900 dark:text-red-400"
                            >
                              Request Cancellation
                            </button>
                          )}
                        {o.orderStatus === 'Delivered' && !o.returnRequested && (
                          <button
                            type="button"
                            onClick={() => {
                              setActiveActionOrder({ id: o.id, type: 'return' });
                              setActionReason('');
                            }}
                            className="px-3 py-1.5 text-xs rounded-lg border border-amber-300 text-amber-700 dark:text-amber-400"
                          >
                            Request Return
                          </button>
                        )}
                      </div>

                      {renderOrderActionForm(o.id)}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {section === 'wishlist' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h1 className="font-display text-2xl font-semibold">Saved Wishlist ({wishlistedProducts.length})</h1>
                <Link to="/cart" className="text-xs font-semibold text-[#F06A28] hover:underline">
                  Open Cart
                </Link>
              </div>

              {wishlistedProducts.length === 0 ? (
                <div className="p-8 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] text-sm text-[#64748B] dark:text-[#94A3B8] space-y-3">
                  <p>No items in your wishlist yet.</p>
                  <Link
                    to="/shop"
                    className="inline-block px-4 py-2 text-xs font-semibold rounded-lg bg-[#F06A28] text-white"
                  >
                    {t('shopNow')}
                  </Link>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                  {wishlistedProducts.map((p) => {
                    const eff = getEffectivePrice(p);
                    const isOut = p.stockQuantity <= 0 && !p.isPreOrder;
                    return (
                      <div
                        key={p.id}
                        className="rounded-xl overflow-hidden bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] flex flex-col"
                      >
                        <Link to={`/product/${p.id}`} className="aspect-[3/4] bg-[#F4F2EE] dark:bg-[#1A222B]">
                          <SafeImage src={p.images?.[0]} alt={p.nameEn} className="w-full h-full object-cover" />
                        </Link>
                        <div className="p-4 space-y-2.5 flex-1 flex flex-col justify-between">
                          <div>
                            <p className="text-[11px] font-mono-tabular text-[#64748B] dark:text-[#94A3B8]">{p.code}</p>
                            <Link to={`/product/${p.id}`} className="text-sm font-semibold hover:underline">
                              {language === 'ur' && p.nameUr ? p.nameUr : p.nameEn}
                            </Link>
                            <p className="font-mono-tabular text-xs font-bold text-[#1E242B] dark:text-white mt-1">
                              {t('pkr')} {eff.price.toLocaleString()}
                            </p>
                          </div>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={isOut}
                              onClick={() =>
                                addToCart({
                                  productId: p.id,
                                  code: p.code,
                                  nameEn: p.nameEn,
                                  nameUr: p.nameUr,
                                  imageUrl: p.images?.[0],
                                  quantity: 1,
                                  unitPrice: eff.price,
                                  pricingTier: eff.tier,
                                })
                              }
                              className="flex-1 py-2 text-xs font-semibold rounded-lg bg-[#1E242B] text-white dark:bg-[#F06A28] disabled:opacity-40"
                            >
                              {isOut ? t('outOfStock') : t('moveToBag')}
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleWishlist(p.id)}
                              aria-label="Remove from wishlist"
                              className="p-2 rounded-lg border border-[#E5E7EB] dark:border-[#26313E] hover:text-red-600"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {section === 'addresses' && (
            <div className="space-y-6">
              <h1 className="font-display text-2xl font-semibold">Saved Addresses</h1>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {(privateProfile?.addresses || []).map((a) => (
                  <div key={a.id} className="p-4 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] text-xs space-y-1">
                    <p className="font-semibold">{a.label} — {a.fullName}</p>
                    <p className="text-[#64748B] dark:text-[#94A3B8]">{a.address}, {a.city} {a.postalCode}</p>
                    <p className="font-mono-tabular text-[#64748B] dark:text-[#94A3B8]">{a.phone}</p>
                  </div>
                ))}
              </div>
              <form
                onSubmit={handleAddAddress}
                className="p-6 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-3"
              >
                <h2 className="font-display text-xl font-semibold">Add New Address</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    required
                    placeholder="Label (Home / Office)"
                    value={newAddress.label}
                    onChange={(e) => setNewAddress({ ...newAddress, label: e.target.value })}
                    className="px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                  />
                  <input
                    required
                    placeholder="Recipient Name"
                    value={newAddress.fullName}
                    onChange={(e) => setNewAddress({ ...newAddress, fullName: e.target.value })}
                    className="px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                  />
                  <input
                    required
                    placeholder="Phone"
                    value={newAddress.phone}
                    onChange={(e) => setNewAddress({ ...newAddress, phone: e.target.value })}
                    className="px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                  />
                  <input
                    required
                    placeholder="City"
                    value={newAddress.city}
                    onChange={(e) => setNewAddress({ ...newAddress, city: e.target.value })}
                    className="px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                  />
                </div>
                <input
                  required
                  placeholder="Complete Street Address"
                  value={newAddress.address}
                  onChange={(e) => setNewAddress({ ...newAddress, address: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                />
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#F06A28] text-white"
                >
                  Save Address
                </button>
              </form>
            </div>
          )}

          {section === 'returns' && (
            <div className="space-y-5">
              <div className="p-6 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-2">
                <h1 className="font-display text-2xl font-semibold">Returns &amp; Refunds</h1>
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8] leading-relaxed">
                  Unstitched fabrics and watches are eligible for return or exchange when unused, unworn, and in original packaging with tags/seals intact. Select a delivered order below to submit a return request.
                </p>
              </div>

              {returnRelatedOrders.length === 0 ? (
                <div className="p-8 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] text-xs text-[#64748B] dark:text-[#94A3B8]">
                  No delivered orders or active return requests yet.
                </div>
              ) : (
                <div className="space-y-3">
                  {returnRelatedOrders.map((o) => (
                    <div
                      key={o.id}
                      className="p-5 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="font-mono-tabular text-sm font-semibold">{o.orderNumber}</p>
                          <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                            Order Status: {o.orderStatus} · Payment: {o.paymentStatus}
                          </p>
                        </div>
                        <span className="font-mono-tabular text-sm font-bold">
                          PKR {o.total.toLocaleString()}
                        </span>
                      </div>

                      {o.returnRequested && (
                        <p className="text-xs text-amber-600 dark:text-amber-400">
                          Return Requested: {o.returnReason}
                        </p>
                      )}
                      {o.cancellationRequested && (
                        <p className="text-xs text-red-600 dark:text-red-400">
                          Cancellation Requested: {o.cancellationReason}
                        </p>
                      )}

                      {o.orderStatus === 'Delivered' && !o.returnRequested && (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveActionOrder({ id: o.id, type: 'return' });
                            setActionReason('');
                          }}
                          className="px-3.5 py-1.5 text-xs font-medium rounded-lg border border-[#F06A28] text-[#F06A28]"
                        >
                          Request Return / Refund
                        </button>
                      )}

                      {renderOrderActionForm(o.id)}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {section === 'reviews' && (
            <div className="space-y-4">
              <h1 className="font-display text-2xl font-semibold">My Verified Reviews</h1>
              {myReviews.length === 0 ? (
                <div className="p-8 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] text-xs text-[#64748B] dark:text-[#94A3B8]">
                  You have not submitted any product reviews yet. Visit a purchased product page to leave a verified review.
                </div>
              ) : (
                <div className="space-y-3">
                  {myReviews.map((r) => {
                    const prod = products.find((p) => p.id === r.productId);
                    return (
                      <div
                        key={r.id}
                        className="p-5 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Link
                            to={`/product/${r.productId}`}
                            className="font-semibold text-base hover:underline"
                          >
                            {prod ? prod.nameEn : `Product ${r.productId}`}
                          </Link>
                          <span
                            className={`text-[11px] font-semibold ${
                              r.approved ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {r.approved ? 'Published' : 'Pending Moderation'}
                          </span>
                        </div>
                        <p className="text-xs font-mono-tabular text-amber-500">{'★'.repeat(r.rating)}</p>
                        <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">{r.comment}</p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {section === 'notifications' && (
            <div className="space-y-6">
              <div className="p-6 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-4">
                <h1 className="font-display text-2xl font-semibold">Alerts &amp; Notification Settings</h1>
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={handleNotificationToggle}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-[#26313E]"
                  >
                    <Bell className="w-4 h-4" />
                    <span>
                      Browser Push Alerts: {privateProfile?.notificationsEnabled ? 'Enabled' : 'Enable Now'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={handleMarketingConsentToggle}
                    className="px-4 py-2 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-[#26313E]"
                  >
                    Collection Updates: {privateProfile?.marketingConsent ? 'Subscribed' : 'Paused'}
                  </button>
                </div>
              </div>

              <div className="p-6 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-4">
                <h2 className="font-display text-xl font-semibold">
                  Back-in-Stock Alerts ({stockAlerts.length})
                </h2>
                {stockAlerts.length === 0 ? (
                  <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                    You have no active Back-in-Stock alerts. Out-of-stock product pages let you request an alert when restocked.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {stockAlerts.map((al) => {
                      const prod = products.find((p) => p.id === al.productId);
                      return (
                        <div
                          key={al.id}
                          className="flex items-center justify-between gap-3 p-3.5 rounded-lg bg-[#F8F9FB] dark:bg-[#1A222B] border border-[#E5E7EB] dark:border-[#26313E] text-xs"
                        >
                          <div>
                            <Link to={`/product/${al.productId}`} className="font-semibold hover:underline">
                              {prod ? `${prod.nameEn} (${prod.code})` : al.productId}
                            </Link>
                            <p className="text-[#64748B] dark:text-[#94A3B8]">
                              {al.notified
                                ? 'Restocked & Notified'
                                : prod && prod.stockQuantity > 0
                                ? 'Now Back in Stock!'
                                : 'Waiting for restock'}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await deleteDoc(doc(db, 'backInStockAlerts', al.id));
                                showToast('Alert removed.', 'info');
                              } catch (err) {
                                handleFirestoreError(err, OperationType.DELETE, `backInStockAlerts/${al.id}`);
                              }
                            }}
                            className="p-1.5 text-[#64748B] hover:text-red-600"
                            aria-label="Remove stock alert"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {section === 'support' && (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
              <div className="md:col-span-5 space-y-4">
                <form
                  onSubmit={handleCreateTicket}
                  className="p-5 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-3"
                >
                  <h2 className="font-display text-xl font-semibold">Open Support Ticket</h2>
                  <input
                    required
                    value={ticketSubject}
                    onChange={(e) => setTicketSubject(e.target.value)}
                    placeholder="Subject (Order, Sizing, Watch Warranty...)"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                  />
                  <input
                    value={ticketOrderNum}
                    onChange={(e) => setTicketOrderNum(e.target.value)}
                    placeholder="Order Number (optional)"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent font-mono-tabular"
                  />
                  <button
                    type="submit"
                    className="w-full py-2 text-xs font-semibold rounded-lg bg-[#F06A28] text-white"
                  >
                    Create Ticket
                  </button>
                </form>

                <div className="space-y-2">
                  {tickets.map((tk) => (
                    <button
                      key={tk.id}
                      type="button"
                      onClick={() => setSelectedTicketId(tk.id)}
                      className={`w-full text-start p-3 rounded-lg border text-xs ${
                        selectedTicketId === tk.id
                          ? 'border-[#3B5BDB] bg-[#EEF2FF] dark:bg-[#1E293B]'
                          : 'border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#161D24]'
                      }`}
                    >
                      <p className="font-semibold">{tk.subject}</p>
                      <p className="text-[#64748B] dark:text-[#94A3B8] capitalize">{tk.status} · {tk.priority}</p>
                    </button>
                  ))}
                </div>
              </div>

              <div className="md:col-span-7 p-5 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] flex flex-col h-[420px]">
                <h2 className="font-display text-xl font-semibold pb-3 border-b border-[#E5E7EB] dark:border-[#26313E]">
                  Live Support Conversation
                </h2>
                <div className="flex-1 overflow-y-auto py-3 space-y-2">
                  {ticketMessages.map((m) => (
                    <div
                      key={m.id}
                      className={`p-2.5 rounded-lg text-xs max-w-[85%] ${
                        m.senderRole === 'customer'
                          ? 'ms-auto bg-[#1E242B] text-white'
                          : 'bg-[#F4F2EE] dark:bg-[#1A222B]'
                      }`}
                    >
                      <p>{m.text}</p>
                    </div>
                  ))}
                </div>
                {selectedTicketId && (
                  <form onSubmit={handleSendTicketMessage} className="flex gap-2 pt-2 border-t border-[#E5E7EB] dark:border-[#26313E]">
                    <input
                      value={ticketReply}
                      onChange={(e) => setTicketReply(e.target.value)}
                      placeholder="Type message to NikZorah support..."
                      className="flex-1 px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                    />
                    <button type="submit" className="p-2 rounded-lg bg-[#F06A28] text-white">
                      <Send className="w-4 h-4" />
                    </button>
                  </form>
                )}
              </div>
            </div>
          )}

          {section === 'settings' && (
            <div className="p-6 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-5">
              <h1 className="font-display text-2xl font-semibold">Language, Theme &amp; Notifications</h1>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => setLanguage(language === 'en' ? 'ur' : 'en')}
                  className="px-4 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E]"
                >
                  Language: {language === 'en' ? 'English (LTR)' : 'اردو (RTL)'}
                </button>
                <button
                  type="button"
                  onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
                  className="px-4 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E]"
                >
                  Theme: {theme === 'dark' ? 'Dark Mode' : 'Light Mode'}
                </button>
                <button
                  type="button"
                  onClick={handleNotificationToggle}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E]"
                >
                  <Bell className="w-4 h-4" />
                  <span>Enable Browser Push Notifications</span>
                </button>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
};
