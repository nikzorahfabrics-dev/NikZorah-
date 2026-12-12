import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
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
  History,
  ShieldCheck,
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
  where,
} from 'firebase/firestore';
import { useApp } from '../contexts/AppContext';
import { db, handleFirestoreError, OperationType, resolveFirebaseUserEmail } from '../lib/firebase';
import { apiFetch } from '../lib/apiClient';
import { getLocalizedProductTitle, getProductCardThumbUrl } from '../lib/i18nHelpers';
import { resolveCartProductNameEn } from '../lib/cartUtils';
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
  | 'activity'
  | 'settings';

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
    logoutCustomerAllSessions,
    language,
    setLanguage,
    theme,
    setTheme,
    showToast,
    t,
  } = useApp();
  const isUr = language === 'ur';
  const navigate = useNavigate();

  const authResolvedEmail = resolveFirebaseUserEmail(user);
  const firestoreProfileEmail =
    typeof privateProfile?.email === 'string' ? privateProfile.email.trim() : '';
  const resolvedProfileEmail = authResolvedEmail || firestoreProfileEmail;

  const [section, setSection] = useState<AccountSection>(initialSection);
  const [orders, setOrders] = useState<OrderDoc[]>([]);
  const [tickets, setTickets] = useState<SupportTicketDoc[]>([]);
  const [myReviews, setMyReviews] = useState<ReviewDoc[]>([]);
  const [stockAlerts, setStockAlerts] = useState<BackInStockAlertDoc[]>([]);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [ticketMessages, setTicketMessages] = useState<TicketMessageDoc[]>([]);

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

  const [editingOrder, setEditingOrder] = useState<OrderDoc | null>(null);
  const [editOrderForm, setEditOrderForm] = useState<{
    customerName: string;
    phone: string;
    city: string;
    address: string;
    postalCode: string;
    deliveryInstructions: string;
    quantities: number[];
  } | null>(null);
  const [savingOrderEdit, setSavingOrderEdit] = useState(false);

  const [deletionRequestInfo, setDeletionRequestInfo] = useState<{
    id: string;
    status: string;
    reason?: string;
    createdAt?: string;
    decisionNote?: string;
  } | null>(null);
  const [deletionReason, setDeletionReason] = useState('');
  const [submittingDeletion, setSubmittingDeletion] = useState(false);

  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketOrderNum, setTicketOrderNum] = useState('');
  const [ticketReply, setTicketReply] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [loggingOutAll, setLoggingOutAll] = useState(false);
  const [activityLogs, setActivityLogs] = useState<
    Array<{
      logId: string;
      eventType: string;
      method?: string;
      summary: string;
      phoneMasked?: string;
      orderNumber?: string;
      createdAtIso: string;
    }>
  >([]);
  const [activityLoading, setActivityLoading] = useState(false);

  const getOptionalAuthHeaders = async (includeJson = false): Promise<Record<string, string>> => {
    const headers: Record<string, string> = {};
    if (includeJson) headers['Content-Type'] = 'application/json';
    if (user && typeof user.getIdToken === 'function') {
      try {
        const token = await user.getIdToken();
        if (token) headers.Authorization = `Bearer ${token}`;
      } catch {
        // Fallback to HttpOnly persistent session cookie
      }
    }
    return headers;
  };

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    setDisplayName(userAccount?.displayName || user?.displayName || '');
    setPhone(privateProfile?.phone || user?.phoneNumber || '');
  }, [userAccount, privateProfile, user]);

  useEffect(() => {
    if (!user || !privateProfile) return;
    const existingEmail =
      typeof privateProfile.email === 'string' ? privateProfile.email.trim() : '';
    if (!existingEmail && authResolvedEmail) {
      setDoc(
        doc(db, 'users', user.uid, 'private', 'profile'),
        {
          userId: user.uid,
          email: authResolvedEmail,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      ).catch(() => {});
    }
  }, [user, privateProfile, authResolvedEmail]);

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

  useEffect(() => {
    if (!user || section !== 'activity') return;
    let cancelled = false;
    setActivityLoading(true);
    (async () => {
      try {
        const headers = await getOptionalAuthHeaders(false);
        const resp = await apiFetch('/api/customer/activity?limit=60', {
          method: 'GET',
          headers,
          credentials: 'same-origin',
          cache: 'no-store',
        });
        const data = (await resp.json().catch(() => ({}))) as {
          ok?: boolean;
          logs?: Array<{
            logId: string;
            eventType: string;
            method?: string;
            summary: string;
            phoneMasked?: string;
            orderNumber?: string;
            createdAtIso: string;
          }>;
        };
        if (!cancelled && resp.ok && Array.isArray(data.logs)) {
          setActivityLogs(data.logs);
        }
      } catch {
        // Non-blocking
      } finally {
        if (!cancelled) setActivityLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, section]);

  useEffect(() => {
    if (!user || section !== 'settings') return;
    let cancelled = false;
    (async () => {
      try {
        const headers = await getOptionalAuthHeaders(false);
        const resp = await apiFetch('/api/account/deletion-request', {
          method: 'GET',
          headers,
          credentials: 'same-origin',
        });
        const data = (await resp.json().catch(() => ({}))) as {
          request?: {
            id: string;
            status: string;
            reason?: string;
            createdAt?: string;
            decisionNote?: string;
          } | null;
        };
        if (!cancelled && resp.ok && data.request) {
          setDeletionRequestInfo(data.request);
        }
      } catch {
        // non-blocking
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, section]);

  if (!user) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="font-display text-3xl font-semibold">
          {isUr ? 'اپنے اکاؤنٹ میں سائن ان کریں' : 'Sign In to Your Account'}
        </h1>
        <p className="text-sm text-[#64748B] dark:text-[#94A3B8]">
          {isUr
            ? 'اپنے آرڈرز، وش لسٹ، محفوظ پتے اور سپورٹ ٹکٹس تک رسائی حاصل کریں۔'
            : 'Access your orders, wishlist, saved addresses, and support tickets.'}
        </p>
        <Link
          to="/login"
          className="inline-block px-6 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white hover:bg-[#D9581A]"
        >
          {isUr ? 'سائن ان / رجسٹر کریں' : 'Sign In / Register'}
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
    if (savingProfile) return;
    setSavingProfile(true);
    try {
      const headers = await getOptionalAuthHeaders(true);
      const resp = await apiFetch('/api/customer/profile', {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify({
          fullName: displayName.trim(),
          phoneNumber: phone.trim(),
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        user?: { displayName?: string; phoneNumber?: string; email?: string };
      };
      if (!resp.ok || !data.ok) {
        showToast(data.error || (isUr ? 'پروفائل محفوظ نہیں ہو سکا۔' : 'Unable to save profile.'), 'error');
        return;
      }

      const cleanName = data.user?.displayName || displayName.trim();
      const cleanPhone = data.user?.phoneNumber || phone.trim();

      if (typeof user.getIdToken === 'function') {
        await setDoc(
          doc(db, 'users', user.uid),
          {
            uid: user.uid,
            displayName: cleanName,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ).catch(() => {});
        await setDoc(
          doc(db, 'users', user.uid, 'private', 'profile'),
          {
            userId: user.uid,
            phone: cleanPhone,
            ...(resolvedProfileEmail ? { email: resolvedProfileEmail } : {}),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ).catch(() => {});
      }
      setDisplayName(cleanName);
      setPhone(cleanPhone);
      showToast(isUr ? 'پروفائل محفوظ ہو گیا۔' : 'Profile saved.', 'success');
    } catch {
      showToast(isUr ? 'پروفائل محفوظ کرتے وقت خرابی آئی۔' : 'Failed to save profile.', 'error');
    } finally {
      setSavingProfile(false);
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
      setNewAddress({ label: isUr ? 'گھر' : 'Home', fullName: '', phone: '', city: '', address: '', postalCode: '' });
      showToast(isUr ? 'پتہ محفوظ ہو گیا۔' : 'Address saved.', 'success');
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
      if (activeActionOrder.type === 'cancel') {
        const headers = await getOptionalAuthHeaders(true);
        const resp = await apiFetch(`/api/orders/${encodeURIComponent(activeActionOrder.id)}/customer-cancel`, {
          method: 'POST',
          headers,
          credentials: 'same-origin',
          body: JSON.stringify({ reason: reasonText }),
        });
        const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; error?: string };
        if (!resp.ok || !data.ok) {
          showToast(data.error || 'Unable to cancel order.', 'error');
          return;
        }
        showToast(
          isUr ? 'آرڈر کامیابی سے منسوخ کر دیا گیا۔' : 'Order cancelled successfully.',
          'success'
        );
      } else {
        await updateDoc(doc(db, 'orders', activeActionOrder.id), {
          returnRequested: true,
          returnReason: reasonText,
          updatedAt: serverTimestamp(),
        });
        showToast(
          isUr ? 'واپسی کی درخواست نک زورا سپورٹ کو بھیج دی گئی۔' : 'Return request sent to NikZorah support.',
          'success'
        );
      }
      setActiveActionOrder(null);
      setActionReason('');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${activeActionOrder.id}`);
    } finally {
      setSubmittingAction(false);
    }
  };

  const openOrderEditor = (order: OrderDoc) => {
    setEditingOrder(order);
    setEditOrderForm({
      customerName: order.customerName || '',
      phone: order.phone || '',
      city: order.city || '',
      address: order.address || '',
      postalCode: order.postalCode || '',
      deliveryInstructions: order.deliveryInstructions || '',
      quantities: (order.items || []).map((i) => Math.max(1, Number(i.quantity) || 1)),
    });
  };

  const handleSaveOrderEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingOrder || !editOrderForm || savingOrderEdit) return;
    setSavingOrderEdit(true);
    try {
      const headers = await getOptionalAuthHeaders(true);
      const resp = await apiFetch(`/api/orders/${encodeURIComponent(editingOrder.id)}/customer-update`, {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify({
          customerName: editOrderForm.customerName.trim(),
          phone: editOrderForm.phone.trim(),
          city: editOrderForm.city.trim(),
          address: editOrderForm.address.trim(),
          postalCode: editOrderForm.postalCode.trim(),
          deliveryInstructions: editOrderForm.deliveryInstructions.trim(),
          items: (editingOrder.items || []).map((item, idx) => ({
            productId: item.productId,
            variant: item.variant || (item as any).selectedVariant || '',
            color: item.color || '',
            quantity: Math.max(1, Math.floor(editOrderForm.quantities[idx] || 1)),
          })),
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        showToast(data.error || 'Unable to update order.', 'error');
        return;
      }
      showToast(isUr ? 'آرڈر کی تفصیلات اپ ڈیٹ ہو گئیں۔' : 'Order updated successfully.', 'success');
      setEditingOrder(null);
      setEditOrderForm(null);
    } catch {
      showToast('Network error while updating order.', 'error');
    } finally {
      setSavingOrderEdit(false);
    }
  };

  const handleSubmitDeletionRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deletionReason.trim() || submittingDeletion) return;
    setSubmittingDeletion(true);
    try {
      const headers = await getOptionalAuthHeaders(true);
      const resp = await apiFetch('/api/account/deletion-request', {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify({ reason: deletionReason.trim() }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        request?: { id: string; status: string; reason?: string; createdAt?: string };
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        showToast(data.error || 'Unable to submit account deletion request.', 'error');
        return;
      }
      if (data.request) setDeletionRequestInfo(data.request);
      setDeletionReason('');
      showToast(
        isUr ? 'اکاؤنٹ حذف کرنے کی درخواست محفوظ کر لی گئی۔' : 'Account deletion request submitted for Admin review.',
        'success'
      );
    } catch {
      showToast('Failed to submit account deletion request.', 'error');
    } finally {
      setSubmittingDeletion(false);
    }
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticketSubject.trim()) return;
    try {
      const ref = await addDoc(collection(db, 'supportTickets'), {
        userId: user.uid,
        customerName: userAccount?.displayName || resolvedProfileEmail || 'Customer',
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
      showToast(isUr ? 'سپورٹ ٹکٹ بنا دیا گیا۔' : 'Support ticket created.', 'success');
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
      showToast(
        perm === 'granted'
          ? isUr
            ? 'اطلاعات فعال کر دی گئیں۔'
            : 'Notifications enabled.'
          : isUr
          ? 'اطلاعات کی اجازت مسترد کر دی گئی۔'
          : 'Notification permission declined.',
        'info'
      );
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
    showToast(
      nextValue
        ? isUr
          ? 'نک زورا اپ ڈیٹس کی سبسکرپشن فعال ہو گئی۔'
          : 'Subscribed to NikZorah updates.'
        : isUr
        ? 'مارکیٹنگ اپ ڈیٹس روک دی گئیں۔'
        : 'Marketing updates paused.',
      'success'
    );
  };

  const navItems: Array<{ id: AccountSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'profile', label: isUr ? 'میرا پروفائل' : 'My Profile', icon: UserIcon },
    { id: 'orders', label: isUr ? `میرے آرڈرز (${orders.length})` : `My Orders (${orders.length})`, icon: Package },
    { id: 'wishlist', label: isUr ? `وش لسٹ (${wishlistedProducts.length})` : `Wishlist (${wishlistedProducts.length})`, icon: Heart },
    { id: 'addresses', label: isUr ? 'محفوظ پتے' : 'Saved Addresses', icon: MapPin },
    { id: 'returns', label: isUr ? 'واپسی اور رقم کی واپسی' : 'Returns & Refunds', icon: RotateCcw },
    { id: 'reviews', label: isUr ? `میرے تبصرے (${myReviews.length})` : `My Reviews (${myReviews.length})`, icon: Star },
    { id: 'notifications', label: isUr ? `الرٹس (${stockAlerts.length})` : `Alerts (${stockAlerts.length})`, icon: Bell },
    { id: 'support', label: isUr ? 'سپورٹ ٹکٹس' : 'Support Tickets', icon: Headphones },
    { id: 'activity', label: isUr ? 'اکاؤنٹ لاگز' : 'Activity Logs', icon: History },
    { id: 'settings', label: isUr ? 'ترجیحات اور رازداری' : 'Preferences & Privacy', icon: Settings },
  ];

  const renderOrderActionForm = (orderId: string) => {
    if (!activeActionOrder || activeActionOrder.id !== orderId) return null;
    return (
      <form
        onSubmit={handleSubmitOrderAction}
        className="mt-3 p-3.5 rounded-lg bg-[#F8F9FB] dark:bg-[#1A222B] border border-[#E5E7EB] dark:border-[#26313E] space-y-2.5"
      >
        <p className="text-xs font-semibold">
          {activeActionOrder.type === 'cancel'
            ? isUr
              ? 'منسوخی کی درخواست کی وجہ'
              : 'Reason for Cancellation Request'
            : isUr
            ? 'واپسی / رقم کی واپسی کی وجہ'
            : 'Reason for Return / Refund Request'}
        </p>
        <textarea
          required
          rows={2}
          value={actionReason}
          onChange={(e) => setActionReason(e.target.value)}
          placeholder={
            activeActionOrder.type === 'cancel'
              ? isUr
                ? 'برائے مہربانی ڈسپیچ سے پہلے آرڈر منسوخ کرنے کی وجہ بیان کریں...'
                : 'Please share why you want to cancel this order before dispatch...'
              : isUr
              ? 'پروڈکٹ کی حالت، مسئلہ یا واپسی کی وجہ بیان کریں...'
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
            {submittingAction ? (isUr ? 'بھیجا جا رہا ہے...' : 'Submitting...') : isUr ? 'درخواست جمع کریں' : 'Submit Request'}
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveActionOrder(null);
              setActionReason('');
            }}
            className="px-3 py-1.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E]"
          >
            {t('cancel')}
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
            <p className="font-semibold text-base truncate">{userAccount?.displayName || user?.displayName || resolvedProfileEmail || 'Customer'}</p>
            <p dir="ltr" className="text-xs text-[#64748B] dark:text-[#94A3B8] truncate">{resolvedProfileEmail || user?.phoneNumber || 'Email not available'}</p>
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
            <span>{t('signOut')}</span>
          </button>

          <button
            type="button"
            disabled={loggingOutAll}
            onClick={async () => {
              setLoggingOutAll(true);
              const ok = await logoutCustomerAllSessions();
              setLoggingOutAll(false);
              showToast(
                ok
                  ? isUr
                    ? 'تمام ڈیوائسز سے سیشن ختم کر دیا گیا۔'
                    : 'Logged out from all active sessions.'
                  : isUr
                  ? 'لاگ آؤٹ مکمل ہو گیا۔'
                  : 'Signed out.',
                'info'
              );
              navigate('/login');
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/20 disabled:opacity-50"
          >
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>{isUr ? 'تمام سیشنز سے لاگ آؤٹ' : 'Logout All Sessions'}</span>
          </button>
        </aside>

        <main className="lg:col-span-9 space-y-6">

          {section === 'profile' && (
            <form
              onSubmit={handleSaveProfile}
              className="p-6 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-4"
            >
              <h1 className="font-display text-2xl font-semibold">
                {isUr ? 'پروفائل کی تفصیلات' : 'Profile Details'}
              </h1>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-medium block mb-1">
                    {isUr ? 'مکمل نام' : 'Full Name'}
                  </label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium block mb-1">
                    {isUr ? 'ای میل' : 'Email'}
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    disabled
                    value={resolvedProfileEmail || 'Email not available'}
                    className="w-full px-3.5 py-2 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-[#F8F9FB] dark:bg-[#1A222B] opacity-75 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium block mb-1">
                    {isUr ? 'فون نمبر' : 'Phone Number'}
                  </label>
                  <input
                    type="tel"
                    dir="ltr"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="0300..."
                    className="w-full px-3.5 py-2 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent font-mono-tabular"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={savingProfile}
                className="px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white hover:bg-[#D9581A] disabled:opacity-50"
              >
                {savingProfile
                  ? isUr
                    ? 'محفوظ ہو رہا ہے...'
                    : 'Saving...'
                  : isUr
                  ? 'تبدیلیاں محفوظ کریں'
                  : 'Save Changes'}
              </button>
            </form>
          )}

          {section === 'orders' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h1 className="font-display text-2xl font-semibold">
                  {isUr ? 'میرے آرڈرز' : 'My Orders'}
                </h1>
                {orders.length > 0 && (
                  <span dir="ltr" className="text-xs text-[#64748B] dark:text-[#94A3B8] font-mono-tabular">
                    {isUr ? `${orders.length} آرڈرز` : `${orders.length} order${orders.length === 1 ? '' : 's'}`}
                  </span>
                )}
              </div>

              {orders.length === 0 ? (
                <div className="p-8 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] text-sm text-[#64748B] dark:text-[#94A3B8]">
                  {isUr ? 'آپ نے ابھی تک کوئی آرڈر نہیں دیا۔' : 'You have not placed any orders yet.'}
                </div>
              ) : (
                orders.map((o) => (
                  <div
                    key={o.id}
                    className="p-6 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p dir="ltr" className="font-mono-tabular font-semibold">{o.orderNumber}</p>
                        <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5">
                          {isUr
                            ? `${o.paymentMethod} · ادائیگی: ${o.paymentStatus} · اسٹیٹس: ${o.orderStatus}`
                            : `${o.paymentMethod} · Payment: ${o.paymentStatus} · Status: ${o.orderStatus}`}
                        </p>
                      </div>
                      <span dir="ltr" className="font-mono-tabular text-sm font-bold text-[#1E242B] dark:text-white">
                        {t('pkr')} {o.total.toLocaleString()}
                      </span>
                    </div>

                    {o.cancellationRequested && (
                      <p className="text-xs text-red-600 dark:text-red-400">
                        {isUr ? 'منسوخی کی درخواست:' : 'Cancellation requested:'} {o.cancellationReason}
                      </p>
                    )}
                    {o.returnRequested && (
                      <p className="text-xs text-amber-600 dark:text-amber-400">
                        {isUr ? 'واپسی کی درخواست:' : 'Return requested:'} {o.returnReason}
                      </p>
                    )}

                      <div className="flex flex-wrap gap-2 pt-1">
                        <Link
                          to={`/order-confirmation/${o.id}`}
                          className="px-3 py-1.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] hover:border-[#1E242B]"
                        >
                          {isUr ? 'رسید / تفصیلات دیکھیں' : 'View Invoice / Details'}
                        </Link>
                        {['Pending', 'Confirmed'].includes(o.orderStatus) &&
                          !o.cancellationRequested && (
                            <>
                              <button
                                type="button"
                                onClick={() => openOrderEditor(o)}
                                className="px-3 py-1.5 text-xs rounded-lg border border-[#3B5BDB]/40 text-[#3B5BDB] hover:bg-[#EEF2FF] dark:hover:bg-[#1E293B]"
                              >
                                {isUr ? 'آرڈر میں ترمیم کریں' : 'Edit Order'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveActionOrder({ id: o.id, type: 'cancel' });
                                  setActionReason('');
                                }}
                                className="px-3 py-1.5 text-xs rounded-lg border border-red-200 text-red-600 dark:border-red-900 dark:text-red-400"
                              >
                                {isUr ? 'آرڈر منسوخ کریں (پروسیسنگ سے پہلے)' : 'Cancel Order (Pre-Processing)'}
                              </button>
                            </>
                          )}
                        {['Processing', 'Packed'].includes(o.orderStatus) && (
                          <span className="px-3 py-1.5 text-xs rounded-lg bg-[#F4F2EE] dark:bg-[#1A222B] text-[#64748B] dark:text-[#94A3B8]">
                            {isUr
                              ? 'پروسیسنگ شروع ہو چکی — اب ترمیم یا منسوخی ممکن نہیں'
                              : 'Locked — Processing started (cannot edit or cancel)'}
                          </span>
                        )}
                        {['Dispatched', 'Shipped', 'Out for Delivery'].includes(o.orderStatus) && (
                          <Link
                            to="/cancellation-policy"
                            className="px-3 py-1.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] text-[#64748B]"
                          >
                            {isUr ? 'ڈسپیچ ہو چکا — منسوخی کی پالیسی دیکھیں' : 'Dispatched — View Cancellation Policy'}
                          </Link>
                        )}
                        {o.orderStatus === 'Delivered' && !o.returnRequested && (
                          <Link
                            to="/return-policy#return-request-form"
                            className="px-3 py-1.5 text-xs rounded-lg border border-amber-300 text-amber-700 dark:text-amber-400"
                          >
                            {isUr ? 'واپسی / تصویر ثبوت جمع کریں (24 گھنٹے)' : 'Submit Return / Photo Evidence (24h)'}
                          </Link>
                        )}
                      </div>

                      {editingOrder?.id === o.id && editOrderForm && (
                        <form
                          onSubmit={handleSaveOrderEdit}
                          className="mt-3 p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#1A222B] border border-[#E5E7EB] dark:border-[#26313E] space-y-3 text-xs"
                        >
                          <p className="font-semibold text-[#1E242B] dark:text-white">
                            {isUr ? 'آرڈر کی تفصیلات اور مقدار میں ترمیم کریں' : 'Edit Delivery Details & Quantities'}
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <input
                              required
                              value={editOrderForm.customerName}
                              onChange={(e) => setEditOrderForm({ ...editOrderForm, customerName: e.target.value })}
                              placeholder={isUr ? 'نام' : 'Recipient Name'}
                              className="px-3 py-2 rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419]"
                            />
                            <input
                              required
                              dir="ltr"
                              value={editOrderForm.phone}
                              onChange={(e) => setEditOrderForm({ ...editOrderForm, phone: e.target.value })}
                              placeholder={isUr ? 'فون نمبر' : 'Phone'}
                              className="px-3 py-2 rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] font-mono-tabular"
                            />
                            <input
                              required
                              value={editOrderForm.city}
                              onChange={(e) => setEditOrderForm({ ...editOrderForm, city: e.target.value })}
                              placeholder={isUr ? 'شہر' : 'City'}
                              className="px-3 py-2 rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419]"
                            />
                            <input
                              dir="ltr"
                              value={editOrderForm.postalCode}
                              onChange={(e) => setEditOrderForm({ ...editOrderForm, postalCode: e.target.value })}
                              placeholder={isUr ? 'پوسٹل کوڈ' : 'Postal Code'}
                              className="px-3 py-2 rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] font-mono-tabular"
                            />
                          </div>
                          <input
                            required
                            value={editOrderForm.address}
                            onChange={(e) => setEditOrderForm({ ...editOrderForm, address: e.target.value })}
                            placeholder={isUr ? 'مکمل پتہ' : 'Street Address'}
                            className="w-full px-3 py-2 rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419]"
                          />
                          <input
                            value={editOrderForm.deliveryInstructions}
                            onChange={(e) => setEditOrderForm({ ...editOrderForm, deliveryInstructions: e.target.value })}
                            placeholder={isUr ? 'ڈلیوری ہدایات' : 'Delivery Instructions'}
                            className="w-full px-3 py-2 rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419]"
                          />
                          <div className="space-y-1.5">
                            {(o.items || []).map((it, idx) => (
                              <div key={idx} className="flex items-center justify-between gap-2">
                                <span className="truncate">{isUr && it.nameUr ? it.nameUr : it.nameEn}</span>
                                <input
                                  type="number"
                                  min={1}
                                  max={25}
                                  dir="ltr"
                                  value={editOrderForm.quantities[idx] ?? 1}
                                  onChange={(e) => {
                                    const val = Math.max(1, Math.floor(Number(e.target.value) || 1));
                                    const nextQ = [...editOrderForm.quantities];
                                    nextQ[idx] = val;
                                    setEditOrderForm({ ...editOrderForm, quantities: nextQ });
                                  }}
                                  className="w-20 px-2 py-1 rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] font-mono-tabular"
                                />
                              </div>
                            ))}
                          </div>
                          <div className="flex gap-2">
                            <button
                              type="submit"
                              disabled={savingOrderEdit}
                              className="px-4 py-1.5 rounded-lg bg-[#3B5BDB] text-white font-semibold disabled:opacity-50"
                            >
                              {savingOrderEdit ? (isUr ? 'محفوظ ہو رہا ہے...' : 'Saving...') : isUr ? 'تبدیلیاں محفوظ کریں' : 'Save Order Changes'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingOrder(null);
                                setEditOrderForm(null);
                              }}
                              className="px-3 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-[#26313E]"
                            >
                              {t('cancel')}
                            </button>
                          </div>
                        </form>
                      )}

                      {renderOrderActionForm(o.id)}
                  </div>
                ))
              )}
            </div>
          )}

          {section === 'wishlist' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h1 className="font-display text-2xl font-semibold">
                  {isUr ? `محفوظ وش لسٹ (${wishlistedProducts.length})` : `Saved Wishlist (${wishlistedProducts.length})`}
                </h1>
                <Link to="/cart" className="text-xs font-semibold text-[#F06A28] hover:underline">
                  {isUr ? 'کارٹ کھولیں' : 'Open Cart'}
                </Link>
              </div>

              {wishlistedProducts.length === 0 ? (
                <div className="p-8 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] text-sm text-[#64748B] dark:text-[#94A3B8] space-y-3">
                  <p>{isUr ? 'آپ کی وش لسٹ ابھی خالی ہے۔' : 'No items in your wishlist yet.'}</p>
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
                    const isOut =
                      typeof p.stockQuantity === 'number' && p.stockQuantity <= 0 && !p.isPreOrder;
                    const displayTitle = getLocalizedProductTitle(p, language);
                    const thumbSrc = getProductCardThumbUrl(p);
                    return (
                      <div
                        key={p.id}
                        className="rounded-xl overflow-hidden bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] flex flex-col"
                      >
                        <Link to={`/product/${p.id}`} className="aspect-[3/4] bg-[#F4F2EE] dark:bg-[#1A222B]">
                          <SafeImage src={thumbSrc} alt={displayTitle} className="w-full h-full object-cover" />
                        </Link>
                        <div className="p-4 space-y-2.5 flex-1 flex flex-col justify-between">
                          <div>
                            {p.code && (
                              <p dir="ltr" className="text-[11px] font-mono-tabular text-[#64748B] dark:text-[#94A3B8]">{p.code}</p>
                            )}
                            <Link to={`/product/${p.id}`} className="text-sm font-semibold hover:underline">
                              {displayTitle}
                            </Link>
                            <p dir="ltr" className="font-mono-tabular text-xs font-bold text-[#1E242B] dark:text-white mt-1">
                              {eff.price > 0
                                ? `${t('pkr')} ${eff.price.toLocaleString()}`
                                : isUr
                                ? 'قیمت کے لیے رابطہ کریں'
                                : 'Price on Request'}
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
                                  nameEn: resolveCartProductNameEn(p),
                                  nameUr: p.title?.ur || p.nameUr,
                                  imageUrl: getProductCardThumbUrl(p) || p.images?.[0],
                                  variant: p.variants?.[0],
                                  color: p.colors?.[0],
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
                              aria-label={isUr ? 'وش لسٹ سے ہٹائیں' : 'Remove from wishlist'}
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
              <h1 className="font-display text-2xl font-semibold">
                {isUr ? 'محفوظ پتے' : 'Saved Addresses'}
              </h1>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {(privateProfile?.addresses || []).map((a) => (
                  <div key={a.id} className="p-4 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] text-xs space-y-1">
                    <p className="font-semibold">{a.label} — {a.fullName}</p>
                    <p className="text-[#64748B] dark:text-[#94A3B8]">{a.address}, {a.city} {a.postalCode}</p>
                    <p dir="ltr" className="font-mono-tabular text-[#64748B] dark:text-[#94A3B8]">{a.phone}</p>
                  </div>
                ))}
              </div>
              <form
                onSubmit={handleAddAddress}
                className="p-6 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-3"
              >
                <h2 className="font-display text-xl font-semibold">
                  {isUr ? 'نیا پتہ شامل کریں' : 'Add New Address'}
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    required
                    placeholder={isUr ? 'لیبل (گھر / دفتر)' : 'Label (Home / Office)'}
                    value={newAddress.label}
                    onChange={(e) => setNewAddress({ ...newAddress, label: e.target.value })}
                    className="px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                  />
                  <input
                    required
                    placeholder={isUr ? 'وصول کنندہ کا نام' : 'Recipient Name'}
                    value={newAddress.fullName}
                    onChange={(e) => setNewAddress({ ...newAddress, fullName: e.target.value })}
                    className="px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                  />
                  <input
                    required
                    dir="ltr"
                    placeholder={isUr ? 'فون نمبر' : 'Phone'}
                    value={newAddress.phone}
                    onChange={(e) => setNewAddress({ ...newAddress, phone: e.target.value })}
                    className="px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent font-mono-tabular"
                  />
                  <input
                    required
                    placeholder={isUr ? 'شہر' : 'City'}
                    value={newAddress.city}
                    onChange={(e) => setNewAddress({ ...newAddress, city: e.target.value })}
                    className="px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                  />
                </div>
                <input
                  required
                  placeholder={isUr ? 'مکمل گلی / مکان کا پتہ' : 'Complete Street Address'}
                  value={newAddress.address}
                  onChange={(e) => setNewAddress({ ...newAddress, address: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                />
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#F06A28] text-white"
                >
                  {isUr ? 'پتہ محفوظ کریں' : 'Save Address'}
                </button>
              </form>
            </div>
          )}

          {section === 'returns' && (
            <div className="space-y-5">
              <div className="p-6 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-3">
                <h1 className="font-display text-2xl font-semibold">
                  {isUr ? 'واپسی اور رقم کی واپسی' : 'Returns & Refunds'}
                </h1>
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8] leading-relaxed">
                  {isUr
                    ? 'غیر سلے ہوئے کپڑے صرف خراب، ناقص یا غلط ہونے کی صورت میں واپسی کے اہل ہیں، بشرطیکہ ڈیلیوری کے 24 گھنٹوں کے اندر تصاویر/ویڈیو کے ساتھ اور غیر استعمال شدہ حالت میں رپورٹ کیا جائے۔ ذاتی پسند کی تبدیلی پر استثنائی واپسی کی صورت میں کورئیر چارجز صارف ادا کرے گا، جبکہ نک زورا کی غلطی ثابت ہونے پر واپسی کے کورئیر چارجز نک زورا برداشت کرے گا۔ منظور شدہ ریفنڈ تصدیق کے بعد 3 تا 5 کاروباری دنوں میں بینک ٹرانسفر کے ذریعے ادا کیے جاتے ہیں۔'
                    : 'Unstitched fabrics are eligible for return only when damaged, defective, or incorrect, reported within 24 hours of delivery with photos/video and unused condition. Customers cover return courier for approved change-of-mind exceptions, while NikZorah covers return courier charges for verified store mistakes. Approved COD refunds are processed via bank transfer within 3–5 working days after verification.'}
                </p>
                <div className="flex flex-wrap gap-3">
                  <Link
                    to="/return-policy#return-request-form"
                    className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#F06A28] text-white"
                  >
                    {isUr ? 'تصویر/ویڈیو اپ لوڈ کے ساتھ واپسی فارم کھولیں' : 'Open Return Form with Photo/Video Upload'}
                  </Link>
                  <Link
                    to="/cancellation-policy"
                    className="px-4 py-2 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-[#26313E]"
                  >
                    {isUr ? 'ڈسپیچ سے پہلے منسوخی' : 'Pre-Dispatch Cancellation'}
                  </Link>
                </div>
              </div>

              {returnRelatedOrders.length === 0 ? (
                <div className="p-8 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] text-xs text-[#64748B] dark:text-[#94A3B8]">
                  {isUr ? 'ابھی کوئی مکمل آرڈر یا فعال واپسی کی درخواست موجود نہیں۔' : 'No delivered orders or active return requests yet.'}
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
                          <p dir="ltr" className="font-mono-tabular text-sm font-semibold">{o.orderNumber}</p>
                          <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                            {isUr
                              ? `آرڈر اسٹیٹس: ${o.orderStatus} · ادائیگی: ${o.paymentStatus}`
                              : `Order Status: ${o.orderStatus} · Payment: ${o.paymentStatus}`}
                          </p>
                        </div>
                        <span dir="ltr" className="font-mono-tabular text-sm font-bold">
                          {t('pkr')} {o.total.toLocaleString()}
                        </span>
                      </div>

                      {o.returnRequested && (
                        <p className="text-xs text-amber-600 dark:text-amber-400">
                          {isUr ? 'واپسی کی درخواست:' : 'Return Requested:'} {o.returnReason}
                        </p>
                      )}
                      {o.cancellationRequested && (
                        <p className="text-xs text-red-600 dark:text-red-400">
                          {isUr ? 'منسوخی کی درخواست:' : 'Cancellation Requested:'} {o.cancellationReason}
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
                          {isUr ? 'واپسی / رقم واپسی کی درخواست کریں' : 'Request Return / Refund'}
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
              <h1 className="font-display text-2xl font-semibold">
                {isUr ? 'میرے تصدیق شدہ تبصرے' : 'My Verified Reviews'}
              </h1>
              {myReviews.length === 0 ? (
                <div className="p-8 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] text-xs text-[#64748B] dark:text-[#94A3B8]">
                  {isUr
                    ? 'آپ نے ابھی تک کوئی پروڈکٹ ریویو جمع نہیں کروایا۔ تصدیق شدہ ریویو لکھنے کے لیے خریدی گئی پروڈکٹ کے صفحے پر جائیں۔'
                    : 'You have not submitted any product reviews yet. Visit a purchased product page to leave a verified review.'}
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
                            {prod ? getLocalizedProductTitle(prod, language) : `${isUr ? 'پروڈکٹ' : 'Product'} ${r.productId}`}
                          </Link>
                          <span
                            className={`text-[11px] font-semibold ${
                              r.approved ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {r.approved ? (isUr ? 'شائع شدہ' : 'Published') : isUr ? 'منظوری کا منتظر' : 'Pending Moderation'}
                          </span>
                        </div>
                        <p dir="ltr" className="text-xs font-mono-tabular text-amber-500">{'★'.repeat(r.rating)}</p>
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
                <h1 className="font-display text-2xl font-semibold">
                  {isUr ? 'الرٹس اور اطلاعات کی ترتیبات' : 'Alerts & Notification Settings'}
                </h1>
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={handleNotificationToggle}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-[#26313E]"
                  >
                    <Bell className="w-4 h-4" />
                    <span>
                      {isUr ? 'براؤزر پش الرٹس:' : 'Browser Push Alerts:'}{' '}
                      {privateProfile?.notificationsEnabled
                        ? isUr
                          ? 'فعال'
                          : 'Enabled'
                        : isUr
                        ? 'ابھی فعال کریں'
                        : 'Enable Now'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={handleMarketingConsentToggle}
                    className="px-4 py-2 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-[#26313E]"
                  >
                    {isUr ? 'کلیکشن اپ ڈیٹس:' : 'Collection Updates:'}{' '}
                    {privateProfile?.marketingConsent
                      ? isUr
                        ? 'سبسکرائب شدہ'
                        : 'Subscribed'
                      : isUr
                      ? 'موقوف'
                      : 'Paused'}
                  </button>
                </div>
              </div>

              <div className="p-6 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-4">
                <h2 className="font-display text-xl font-semibold">
                  {isUr ? `بیک اِن اسٹاک الرٹس (${stockAlerts.length})` : `Back-in-Stock Alerts (${stockAlerts.length})`}
                </h2>
                {stockAlerts.length === 0 ? (
                  <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                    {isUr
                      ? 'آپ کے پاس کوئی فعال بیک اِن اسٹاک الرٹ نہیں ہے۔ اسٹاک ختم ہونے والی پروڈکٹ کے صفحے پر آپ دوبارہ دستیابی کا الرٹ لگا سکتے ہیں۔'
                      : 'You have no active Back-in-Stock alerts. Out-of-stock product pages let you request an alert when restocked.'}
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
                              {prod
                                ? `${getLocalizedProductTitle(prod, language)}${prod.code ? ` (${prod.code})` : ''}`
                                : al.productId}
                            </Link>
                            <p className="text-[#64748B] dark:text-[#94A3B8]">
                              {al.notified
                                ? isUr
                                  ? 'اسٹاک بحال اور مطلع کر دیا گیا'
                                  : 'Restocked & Notified'
                                : prod && (typeof prod.stockQuantity !== 'number' || prod.stockQuantity > 0)
                                ? isUr
                                  ? 'اب اسٹاک میں دستیاب ہے!'
                                  : 'Now Back in Stock!'
                                : isUr
                                ? 'اسٹاک کی بحالی کا انتظار'
                                : 'Waiting for restock'}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await deleteDoc(doc(db, 'backInStockAlerts', al.id));
                                showToast(isUr ? 'الرٹ ہٹا دیا گیا۔' : 'Alert removed.', 'info');
                              } catch (err) {
                                handleFirestoreError(err, OperationType.DELETE, `backInStockAlerts/${al.id}`);
                              }
                            }}
                            className="p-1.5 text-[#64748B] hover:text-red-600"
                            aria-label={isUr ? 'اسٹاک الرٹ ہٹائیں' : 'Remove stock alert'}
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
                  <h2 className="font-display text-xl font-semibold">
                    {isUr ? 'سپورٹ ٹکٹ کھولیں' : 'Open Support Ticket'}
                  </h2>
                  <input
                    required
                    value={ticketSubject}
                    onChange={(e) => setTicketSubject(e.target.value)}
                    placeholder={isUr ? 'موضوع (آرڈر، سائز، گھڑی وارنٹی...)' : 'Subject (Order, Sizing, Watch Warranty...)'}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                  />
                  <input
                    dir="ltr"
                    value={ticketOrderNum}
                    onChange={(e) => setTicketOrderNum(e.target.value)}
                    placeholder={isUr ? 'آرڈر نمبر (اختیاری)' : 'Order Number (optional)'}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent font-mono-tabular"
                  />
                  <button
                    type="submit"
                    className="w-full py-2 text-xs font-semibold rounded-lg bg-[#F06A28] text-white"
                  >
                    {isUr ? 'ٹکٹ بنائیں' : 'Create Ticket'}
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
                  {isUr ? 'لائیو سپورٹ گفتگو' : 'Live Support Conversation'}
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
                      placeholder={isUr ? 'نک زورا سپورٹ کو پیغام لکھیں...' : 'Type message to NikZorah support...'}
                      className="flex-1 px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                    />
                    <button type="submit" className="p-2 rounded-lg bg-[#F06A28] text-white" aria-label={isUr ? 'پیغام بھیجیں' : 'Send message'}>
                      <Send className="w-4 h-4" />
                    </button>
                  </form>
                )}
              </div>
            </div>
          )}

          {section === 'activity' && (
            <div className="p-6 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h1 className="font-display text-2xl font-semibold">
                    {isUr ? 'اکاؤنٹ سرگرمی لاگز' : 'Account Activity Logs'}
                  </h1>
                  <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5">
                    {isUr
                      ? 'آپ کے سائن اپ، لاگ ان، پاس ورڈ ری سیٹ، پروفائل اور آرڈر کی ناقابلِ تبدیلی تاریخ۔'
                      : 'Permanent, read-only history of signups, logins, resets, profile updates, orders, and logouts.'}
                  </p>
                </div>
                <span className="text-[11px] font-medium px-2.5 py-1 rounded-md bg-[#F8F9FB] dark:bg-[#1A222B] border border-[#E5E7EB] dark:border-[#26313E]">
                  {isUr ? 'ناقابلِ تبدیلی' : 'Immutable'}
                </span>
              </div>

              {activityLoading ? (
                <p className="text-xs text-[#64748B] py-4">
                  {isUr ? 'لاگز لوڈ ہو رہے ہیں...' : 'Loading activity logs...'}
                </p>
              ) : activityLogs.length === 0 ? (
                <p className="text-xs text-[#64748B] py-4">
                  {isUr ? 'ابھی تک کوئی سرگرمی ریکارڈ نہیں ہوئی۔' : 'No activity events recorded yet.'}
                </p>
              ) : (
                <div className="divide-y divide-[#E5E7EB] dark:divide-[#26313E] text-xs">
                  {activityLogs.map((entry) => (
                    <div key={entry.logId} className="py-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono-tabular text-[11px] font-semibold px-2 py-0.5 rounded bg-[#EEF2FF] text-[#3B5BDB] dark:bg-[#3B5BDB]/20 dark:text-[#A5B4FC]">
                            {entry.eventType}
                          </span>
                          {entry.method && (
                            <span className="text-[11px] text-[#64748B] capitalize">{entry.method}</span>
                          )}
                          {entry.orderNumber && (
                            <span dir="ltr" className="font-mono-tabular text-[11px] font-semibold">
                              #{entry.orderNumber}
                            </span>
                          )}
                        </div>
                        <p className="text-[#1E242B] dark:text-white">{entry.summary}</p>
                      </div>
                      <span dir="ltr" className="font-mono-tabular text-[11px] text-[#64748B]">
                        {entry.createdAtIso ? new Date(entry.createdAtIso).toLocaleString() : '—'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {section === 'settings' && (
            <div className="space-y-6">
              <div className="p-6 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-5">
                <h1 className="font-display text-2xl font-semibold">
                  {isUr ? 'زبان، تھیم اور اطلاعات' : 'Language, Theme & Notifications'}
                </h1>
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => setLanguage(language === 'en' ? 'ur' : 'en')}
                    className="px-4 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E]"
                  >
                    {isUr ? 'زبان:' : 'Language:'} {language === 'en' ? 'English (LTR)' : 'اردو (RTL)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
                    className="px-4 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E]"
                  >
                    {isUr ? 'تھیم:' : 'Theme:'}{' '}
                    {theme === 'dark'
                      ? isUr
                        ? 'ڈارک موڈ'
                        : 'Dark Mode'
                      : isUr
                      ? 'لائٹ موڈ'
                      : 'Light Mode'}
                  </button>
                  <button
                    type="button"
                    onClick={handleNotificationToggle}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E]"
                  >
                    <Bell className="w-4 h-4" />
                    <span>{isUr ? 'براؤزر پش اطلاعات فعال کریں' : 'Enable Browser Push Notifications'}</span>
                  </button>
                </div>
                <div className="pt-4 border-t border-[#E5E7EB] dark:border-[#26313E] flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-[#1E242B] dark:text-white">
                      {isUr ? 'تمام ڈیوائسز سے محفوظ لاگ آؤٹ' : 'Session Security'}
                    </p>
                    <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                      {isUr
                        ? 'اپنے اکاؤنٹ کے تمام فعال براؤزر اور موبائل سیشنز فوری طور پر بند کریں۔'
                        : 'Invalidate every active browser and device session for this account.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={loggingOutAll}
                    onClick={async () => {
                      setLoggingOutAll(true);
                      await logoutCustomerAllSessions();
                      setLoggingOutAll(false);
                      showToast(
                        isUr ? 'تمام سیشنز سے لاگ آؤٹ کر دیا گیا۔' : 'Logged out from all active sessions.',
                        'info'
                      );
                      navigate('/login');
                    }}
                    className="px-4 py-2 text-xs font-semibold rounded-lg border border-red-300 text-red-600 hover:bg-red-50 dark:border-red-900 dark:text-red-400 disabled:opacity-50"
                  >
                    {isUr ? 'تمام سیشنز سے لاگ آؤٹ کریں' : 'Logout from All Sessions'}
                  </button>
                </div>
              </div>

              <div className="p-6 rounded-xl bg-white dark:bg-[#161D24] border border-red-200 dark:border-red-900/50 space-y-4">
                <div>
                  <h2 className="font-display text-xl font-semibold text-red-700 dark:text-red-400">
                    {isUr ? 'مستقل اکاؤنٹ حذف کرنے کی درخواست' : 'Permanent Account Deletion Request'}
                  </h2>
                  <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-1 leading-relaxed">
                    {isUr
                      ? 'آپ اپنے اکاؤنٹ کو مستقل حذف کرنے کی درخواست جمع کروا سکتے ہیں۔ حتمی منظوری کے بعد آپ کی ذاتی شناخت اور رابطہ کی تفصیلات ہٹا دی جاتی ہیں جبکہ مالیاتی حساب کتاب کے لیے پرانے آرڈرز کا گمنام ریکارڈ محفوظ رہتا ہے۔'
                      : 'Request permanent account deletion. Personal profile data is removed while historical order records are retained in de-identified form for financial accounting and never transferred to another account.'}
                  </p>
                </div>

                {deletionRequestInfo ? (
                  <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#1A222B] border border-[#E5E7EB] dark:border-[#26313E] text-xs space-y-1">
                    <p className="font-semibold">
                      {isUr ? 'موجودہ درخواست کا اسٹیٹس:' : 'Current Request Status:'}{' '}
                      <span className="uppercase text-[#F06A28]">{deletionRequestInfo.status}</span>
                    </p>
                    {deletionRequestInfo.reason && (
                      <p className="text-[#64748B]">Reason: {deletionRequestInfo.reason}</p>
                    )}
                    {deletionRequestInfo.decisionNote && (
                      <p className="text-[#64748B]">Admin Note: {deletionRequestInfo.decisionNote}</p>
                    )}
                  </div>
                ) : (
                  <form onSubmit={handleSubmitDeletionRequest} className="space-y-3">
                    <textarea
                      required
                      rows={3}
                      maxLength={600}
                      value={deletionReason}
                      onChange={(e) => setDeletionReason(e.target.value)}
                      placeholder={
                        isUr
                          ? 'براہ کرم اکاؤنٹ حذف کرنے کی وجہ بیان کریں...'
                          : 'Please explain your reason for requesting permanent account deletion...'
                      }
                      className="w-full px-3.5 py-2.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                    />
                    <button
                      type="submit"
                      disabled={submittingDeletion}
                      className="px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-700 text-white disabled:opacity-50"
                    >
                      {submittingDeletion
                        ? isUr
                          ? 'درخواست جمع ہو رہی ہے...'
                          : 'Submitting Request...'
                        : isUr
                        ? 'اکاؤنٹ حذف کرنے کی درخواست بھیجیں'
                        : 'Submit Account Deletion Request'}
                    </button>
                  </form>
                )}
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
};
