import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Trash2,
  Plus,
  Minus,
  ShoppingBag,
  CheckCircle2,
  Printer,
  Tag,
  Bookmark,
  Banknote,
  ArrowLeft,
  Check,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';
import { sendEmailVerification } from 'firebase/auth';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { useApp } from '../contexts/AppContext';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { SafeImage } from '../components/SafeImage';
import type { CouponDoc, OrderDoc, PaymentMethod } from '../types/nikzorah';

export const WishlistPage: React.FC = () => {
  const { products, wishlistIds, toggleWishlist, addToCart, getEffectivePrice, t, language } = useApp();
  const wishlistedProducts = products.filter((p) => wishlistIds.includes(p.id));

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 space-y-8">
      <div className="border-b border-[#E5E7EB] dark:border-[#26313E] pb-4">
        <h1 className="font-display text-3xl sm:text-4xl font-semibold">{t('wishlist')}</h1>
        <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-1">
          Saved favorites ({wishlistedProducts.length} items)
        </p>
      </div>

      {wishlistedProducts.length === 0 ? (
        <div className="p-12 text-center rounded-2xl bg-[#F8F9FB] dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-4">
          <p className="text-sm text-[#64748B] dark:text-[#94A3B8]">Your wishlist is empty.</p>
          <Link
            to="/shop"
            className="inline-block px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white"
          >
            {t('shopNow')}
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {wishlistedProducts.map((p) => {
            const eff = getEffectivePrice(p);
            const isOut = p.stockQuantity <= 0 && !p.isPreOrder;
            return (
              <div
                key={p.id}
                className="rounded-xl overflow-hidden bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] flex flex-col"
              >
                <Link to={`/product/${p.id}`} className="aspect-[4/4] bg-[#F4F2EE] dark:bg-[#1A222B]">
                  <SafeImage src={p.images?.[0]} alt={p.nameEn} className="w-full h-full object-cover" />
                </Link>
                <div className="p-4 space-y-3">
                  <div>
                    <p className="text-xs font-mono-tabular text-[#64748B]">{p.code}</p>
                    <h3 className="text-sm font-semibold mt-0.5 truncate">
                      {language === 'ur' && p.nameUr ? p.nameUr : p.nameEn}
                    </h3>
                    <p className="font-mono-tabular text-sm font-bold text-[#1E242B] dark:text-white mt-1">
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
                      className="flex-1 py-2 text-xs font-semibold rounded-lg bg-[#1E242B] text-white hover:bg-[#F06A28] disabled:opacity-40 transition-colors"
                    >
                      {isOut ? t('outOfStock') : t('moveToBag')}
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleWishlist(p.id)}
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
  );
};

export const CartPage: React.FC = () => {
  const {
    cart,
    savedForLater,
    updateCartQty,
    removeFromCart,
    saveForLater,
    moveSavedToCart,
    removeSavedForLater,
    publicSettings,
    t,
    language,
  } = useApp();

  const subtotal = cart.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0);
  const freeThreshold = publicSettings.freeShippingThresholdPkr || 10000;
  const delivery = subtotal >= freeThreshold || subtotal === 0 ? 0 : publicSettings.shippingFeePkr || 250;
  const total = subtotal + delivery;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 space-y-10">
      <h1 className="font-display text-3xl sm:text-4xl font-semibold border-b border-[#E5E7EB] dark:border-[#26313E] pb-4">
        Shopping Cart
      </h1>

      {cart.length === 0 ? (
        <div className="p-12 text-center rounded-2xl bg-[#F8F9FB] dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-4">
          <ShoppingBag className="w-10 h-10 mx-auto text-[#94A3B8]" />
          <p className="text-sm text-[#64748B] dark:text-[#94A3B8]">Your shopping cart is empty.</p>
          <Link
            to="/shop"
            className="inline-block px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white"
          >
            {t('shopNow')}
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-8 space-y-4">
            {cart.map((item) => (
              <div
                key={`${item.productId}-${item.variant || ''}-${item.color || ''}`}
                className="flex gap-4 p-4 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E]"
              >
                <Link to={`/product/${item.productId}`} className="shrink-0">
                  <SafeImage src={item.imageUrl} alt={item.nameEn} className="w-24 h-28 object-cover rounded-lg" />
                </Link>
                <div className="flex-1 flex flex-col justify-between">
                  <div className="flex justify-between gap-2">
                    <div>
                      <p className="text-xs font-mono-tabular text-[#64748B]">{item.code}</p>
                      <Link to={`/product/${item.productId}`} className="text-base font-semibold hover:text-[#F06A28]">
                        {language === 'ur' && item.nameUr ? item.nameUr : item.nameEn}
                      </Link>
                      <p className="text-xs text-[#64748B]">
                        {[item.color, item.variant].filter(Boolean).join(' · ') || 'Standard'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeFromCart(item.productId, item.variant, item.color)}
                      aria-label="Remove item"
                      className="text-[#64748B] hover:text-red-600 h-fit"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                    <div className="flex items-center gap-3">
                      <div className="inline-flex items-center border border-[#E5E7EB] dark:border-[#26313E] rounded-lg">
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.productId, item.variant, item.color, item.quantity - 1)}
                          className="p-1.5"
                          aria-label="Decrease quantity"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="px-3 text-xs font-mono-tabular">{item.quantity}</span>
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.productId, item.variant, item.color, item.quantity + 1)}
                          className="p-1.5"
                          aria-label="Increase quantity"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => saveForLater(item)}
                        className="inline-flex items-center gap-1 text-xs text-[#64748B] hover:text-[#F06A28]"
                      >
                        <Bookmark className="w-3.5 h-3.5" />
                        <span>{t('saveForLater')}</span>
                      </button>
                    </div>
                    <span className="font-mono-tabular text-sm font-bold text-[#1E242B] dark:text-white">
                      {t('pkr')} {(item.unitPrice * item.quantity).toLocaleString()}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="lg:col-span-4 p-6 rounded-xl bg-[#F8F9FB] dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] h-fit space-y-4">
            <h2 className="font-display text-2xl font-semibold">Summary</h2>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-[#64748B]">{t('subtotal')}</span>
                <span className="font-mono-tabular">{t('pkr')} {subtotal.toLocaleString()}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#64748B]">{t('delivery')}</span>
                <span className="font-mono-tabular">{delivery === 0 ? 'Free' : `${t('pkr')} ${delivery}`}</span>
              </div>
              <div className="flex justify-between text-sm font-semibold pt-3 border-t border-[#E5E7EB] dark:border-[#26313E]">
                <span>{t('total')}</span>
                <span className="font-mono-tabular text-[#1E242B] dark:text-white">
                  {t('pkr')} {total.toLocaleString()}
                </span>
              </div>
            </div>
            <Link
              to="/checkout"
              className="block w-full py-3 text-center text-xs font-semibold rounded-full bg-[#3B5BDB] text-white hover:bg-[#2F4BC4] transition-colors"
            >
              {t('checkout')}
            </Link>
          </div>
        </div>
      )}

      {savedForLater.length > 0 && (
        <section className="space-y-4 pt-6 border-t border-[#E5E7EB] dark:border-[#26313E]">
          <h2 className="font-display text-2xl font-semibold">
            {t('saveForLater')} ({savedForLater.length})
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {savedForLater.map((item) => (
              <div
                key={`saved-${item.productId}-${item.variant || ''}-${item.color || ''}`}
                className="flex gap-3 p-4 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E]"
              >
                <Link to={`/product/${item.productId}`} className="shrink-0">
                  <SafeImage src={item.imageUrl} alt={item.nameEn} className="w-16 h-20 object-cover rounded-lg" />
                </Link>
                <div className="flex-1 min-w-0 flex flex-col justify-between">
                  <div>
                    <p className="text-[11px] font-mono-tabular text-[#64748B]">{item.code}</p>
                    <p className="text-sm font-semibold truncate">
                      {language === 'ur' && item.nameUr ? item.nameUr : item.nameEn}
                    </p>
                    <p className="text-xs font-mono-tabular font-bold">
                      {t('pkr')} {item.unitPrice.toLocaleString()}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => moveSavedToCart(item)}
                      className="px-3 py-1.5 text-[11px] font-semibold rounded-lg bg-[#1E242B] text-white"
                    >
                      {t('moveToBag')}
                    </button>
                    <button
                      type="button"
                      onClick={() => removeSavedForLater(item.productId, item.variant, item.color)}
                      className="p-1.5 text-[#64748B] hover:text-red-600"
                      aria-label="Remove saved item"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};

export const CheckoutPage: React.FC = () => {
  const {
    cart,
    clearCart,
    user,
    userAccount,
    privateProfile,
    products,
    getEffectivePrice,
    publicSettings,
    featureFlags,
    showToast,
    t,
  } = useApp();
  const navigate = useNavigate();

  const savedAddresses = privateProfile?.addresses || [];
  const defaultAddr = savedAddresses.find((a) => a.isDefault) || savedAddresses[0];

  const availableCourierOptions = (
    publicSettings.manualCourierOptions && publicSettings.manualCourierOptions.length > 0
      ? publicSettings.manualCourierOptions
      : ['Standard Nationwide Delivery', 'TCS Express (Manual Dispatch)']
  ).slice(0, 8);

  const [selectedAddressId, setSelectedAddressId] = useState<string>(defaultAddr?.id || 'new');
  const [showNewAddressForm, setShowNewAddressForm] = useState<boolean>(savedAddresses.length === 0);

  const [customerName, setCustomerName] = useState(defaultAddr?.fullName || userAccount?.displayName || '');
  const [phone, setPhone] = useState(defaultAddr?.phone || privateProfile?.phone || '');
  const [email, setEmail] = useState(privateProfile?.email || user?.email || '');
  const [city, setCity] = useState(defaultAddr?.city || '');
  const [address, setAddress] = useState(defaultAddr?.address || '');
  const [postalCode, setPostalCode] = useState(defaultAddr?.postalCode || '');
  const [deliveryInstructions, setDeliveryInstructions] = useState('');
  const [courier, setCourier] = useState<string>(availableCourierOptions[0] || 'Standard Nationwide Delivery');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('COD');
  const [paymentReference, setPaymentReference] = useState('');

  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<CouponDoc | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [resendingEmail, setResendingEmail] = useState(false);
  const [idempotencyKey] = useState(() => `nz_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);

  useEffect(() => {
    if (savedAddresses.length > 0 && selectedAddressId === 'new' && !showNewAddressForm) {
      const first = savedAddresses[0];
      setSelectedAddressId(first.id);
      setCustomerName(first.fullName);
      setPhone(first.phone);
      setCity(first.city);
      setAddress(first.address);
      setPostalCode(first.postalCode || '');
    }
  }, [savedAddresses.length]);

  const selectSavedAddress = (addrId: string) => {
    const found = savedAddresses.find((a) => a.id === addrId);
    if (!found) return;
    setSelectedAddressId(found.id);
    setShowNewAddressForm(false);
    setCustomerName(found.fullName);
    setPhone(found.phone);
    setCity(found.city);
    setAddress(found.address);
    setPostalCode(found.postalCode || '');
  };

  if (!user) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="font-display text-3xl font-semibold">Sign In Required for Checkout</h1>
        <p className="text-sm text-[#64748B] dark:text-[#94A3B8]">
          Please sign in with your verified NikZorah account to place and manage your order securely.
        </p>
        <Link
          to="/login?redirect=/checkout"
          className="inline-block px-6 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white"
        >
          Sign In / Register
        </Link>
      </div>
    );
  }

  if (cart.length === 0) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="font-display text-3xl font-semibold">Your Cart Is Empty</h1>
        <Link to="/shop" className="inline-block px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white">
          Return to Shop
        </Link>
      </div>
    );
  }

  const revalidatedItems = cart.map((item) => {
    const liveProd = products.find((p) => p.id === item.productId);
    if (!liveProd) return item;
    const eff = getEffectivePrice(liveProd);
    return { ...item, unitPrice: eff.price, pricingTier: eff.tier };
  });

  const subtotal = revalidatedItems.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0);
  const couponDiscount = appliedCoupon
    ? appliedCoupon.discountType === 'percentage'
      ? Math.round((subtotal * appliedCoupon.value) / 100)
      : appliedCoupon.value
    : 0;
  const freeThreshold = publicSettings.freeShippingThresholdPkr || 10000;
  const deliveryCharges = subtotal >= freeThreshold ? 0 : publicSettings.shippingFeePkr || 250;
  const finalTotal = Math.max(0, subtotal - couponDiscount + deliveryCharges);

  const handleApplyCoupon = async () => {
    const code = couponInput.trim().toUpperCase();
    if (!code) return;
    try {
      const snap = await getDocs(
        query(collection(db, 'coupons'), where('code', '==', code), where('active', '==', true))
      );
      if (snap.empty) {
        showToast('Invalid or inactive coupon code.', 'error');
        return;
      }
      const c = { id: snap.docs[0].id, ...(snap.docs[0].data() as Omit<CouponDoc, 'id'>) };
      if (c.minOrderAmount && subtotal < c.minOrderAmount) {
        showToast(`Minimum order PKR ${c.minOrderAmount.toLocaleString()} required for this coupon.`, 'error');
        return;
      }
      setAppliedCoupon(c);
      showToast(`Coupon ${c.code} applied.`, 'success');
    } catch {
      showToast('Could not verify coupon right now.', 'error');
    }
  };

  const handleSaveAddressToProfile = async () => {
    if (!customerName.trim() || !phone.trim() || !city.trim() || !address.trim()) {
      showToast('Please fill full name, phone, city, and address first.', 'error');
      return;
    }
    try {
      const newId = `addr_${Date.now()}`;
      const list = [
        ...savedAddresses,
        {
          id: newId,
          label: 'Home',
          fullName: customerName.trim(),
          phone: phone.trim(),
          city: city.trim(),
          address: address.trim(),
          postalCode: postalCode.trim(),
          isDefault: savedAddresses.length === 0,
        },
      ].slice(0, 10);
      await setDoc(
        doc(db, 'users', user.uid, 'private', 'profile'),
        {
          userId: user.uid,
          addresses: list,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      setSelectedAddressId(newId);
      setShowNewAddressForm(false);
      showToast('Address saved to your NikZorah profile.', 'success');
    } catch {
      showToast('Verify your email first to save addresses.', 'error');
    }
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (user.email && !user.emailVerified) {
      showToast('Please verify your email address first so we can confirm your order.', 'error');
      return;
    }
    setSubmitting(true);

    try {
      for (const item of revalidatedItems) {
        const liveProd = products.find((p) => p.id === item.productId);
        if (!liveProd) {
          throw new Error(`Product ${item.nameEn} is no longer available.`);
        }
        if (!liveProd.isPreOrder && liveProd.stockQuantity < item.quantity) {
          throw new Error(`Insufficient stock for ${item.nameEn}. Available: ${liveProd.stockQuantity}`);
        }
      }

      const valRes = await fetch('/api/orders/validate-checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idempotencyKey,
          items: revalidatedItems.map((i) => ({
            productId: i.productId,
            unitPrice: i.unitPrice,
            quantity: i.quantity,
          })),
          discountAmount: couponDiscount,
          deliveryCharges,
        }),
      });
      const valData = await valRes.json();
      if (!valRes.ok) {
        throw new Error(valData.error || 'Checkout validation failed.');
      }

      const orderNumber = `NZ-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;

      const initRes = await fetch('/api/payments/initiate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paymentMethod,
          orderNumber,
          amount: valData.total,
        }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);

      const resolvedMethod: PaymentMethod =
        initRes?.codFallback ? 'COD' : paymentMethod;
      const initialPaymentStatus =
        resolvedMethod === 'COD' ? 'Unpaid' : 'PendingVerification';

      const docRef = await addDoc(collection(db, 'orders'), {
        orderNumber,
        userId: user.uid,
        orderType: 'retail',
        customerName: customerName.trim(),
        phone: phone.trim(),
        email: email.trim(),
        city: city.trim(),
        address: address.trim(),
        postalCode: postalCode.trim(),
        deliveryInstructions: deliveryInstructions.trim(),
        courier: courier.slice(0, 60),
        items: revalidatedItems,
        subtotal: valData.subtotal,
        discount: valData.discount,
        couponCode: appliedCoupon?.code || '',
        deliveryCharges: valData.deliveryCharges,
        total: valData.total,
        paymentMethod: resolvedMethod,
        paymentStatus: initialPaymentStatus,
        paymentReference: paymentReference.trim().slice(0, 120),
        bankProofUrl: '',
        orderStatus: 'Pending',
        trackingHistory: [
          {
            status: 'Pending',
            location: 'NikZorah Order Desk',
            note: 'Order received and awaiting confirmation.',
            timestamp: new Date().toISOString(),
          },
        ],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      clearCart();
      showToast(`Order ${orderNumber} placed!`, 'success');
      navigate(`/order-confirmation/${docRef.id}`);
    } catch (err: any) {
      if (err?.message?.includes('Missing or insufficient permissions')) {
        handleFirestoreError(err, OperationType.CREATE, 'orders');
      }
      showToast(err?.message || 'Unable to place order.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="bg-[#F8F9FB] dark:bg-[#0F1419] min-h-[82vh]">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 space-y-6">
        <div className="space-y-3">
          <Link
            to="/cart"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-full bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] hover:border-[#1E242B]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Cart</span>
          </Link>
          <h1 className="text-3xl font-semibold text-[#1E242B] dark:text-white tracking-tight">Checkout</h1>
        </div>

        {user.email && !user.emailVerified && (
          <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-start gap-2.5 text-amber-900 dark:text-amber-200">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Verify Your Email Before Placing Order</p>
                <p>Click the verification link sent to {user.email}, then click Refresh.</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={resendingEmail}
                onClick={async () => {
                  setResendingEmail(true);
                  try {
                    await sendEmailVerification(user);
                    showToast('Verification link resent.', 'success');
                  } catch {
                    showToast('Please wait a moment before resending.', 'error');
                  } finally {
                    setResendingEmail(false);
                  }
                }}
                className="px-3 py-1.5 rounded-lg bg-[#F06A28] text-white font-semibold"
              >
                {resendingEmail ? 'Sending...' : 'Resend Email'}
              </button>
              <button
                type="button"
                onClick={async () => {
                  await user.reload();
                  if (auth.currentUser?.emailVerified) {
                    showToast('Email verified! You can place your order now.', 'success');
                  } else {
                    showToast('Still unverified — please check your inbox.', 'info');
                  }
                }}
                className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white dark:bg-[#161D24] inline-flex items-center gap-1"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Refresh
              </button>
            </div>
          </div>
        )}

        <form onSubmit={handlePlaceOrder} className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column (Screenshot 4) */}
          <div className="lg:col-span-7 space-y-5">
            {/* 1. Shipping Address */}
            <div className="p-6 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-[#1E242B] dark:text-white">Shipping Address</h2>
                <button
                  type="button"
                  onClick={() => {
                    setShowNewAddressForm(!showNewAddressForm);
                    setSelectedAddressId('new');
                  }}
                  className="text-xs font-semibold text-[#3B5BDB] hover:underline"
                >
                  {showNewAddressForm && savedAddresses.length > 0 ? 'Use Saved Address' : '+ Add to Address'}
                </button>
              </div>

              {savedAddresses.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {savedAddresses.map((addr) => {
                    const active = selectedAddressId === addr.id && !showNewAddressForm;
                    return (
                      <button
                        key={addr.id}
                        type="button"
                        onClick={() => selectSavedAddress(addr.id)}
                        className={`text-start p-3.5 rounded-xl border transition-all text-xs space-y-1 ${
                          active
                            ? 'border-[#3B5BDB] bg-[#EEF2FF] dark:bg-[#1E293B] ring-1 ring-[#3B5BDB]'
                            : 'border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] hover:border-[#94A3B8]'
                        }`}
                      >
                        <p className="font-semibold text-[#1E242B] dark:text-white">{addr.label || 'Home'}</p>
                        <p className="font-mono-tabular text-[#475569] dark:text-[#94A3B8]">{addr.phone}</p>
                        <p className="text-[#475569] dark:text-[#94A3B8] line-clamp-2">
                          {addr.address}, {addr.city}
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}

              {(showNewAddressForm || savedAddresses.length === 0) && (
                <div className="space-y-3 pt-2">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      required
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="Full Name *"
                      className="px-3.5 py-2.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                    />
                    <input
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="Phone Number (0300...) *"
                      className="px-3.5 py-2.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent font-mono-tabular"
                    />
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Email Address"
                      className="px-3.5 py-2.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                    />
                    <input
                      type="text"
                      required
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder="City (Lahore, Karachi, Islamabad...) *"
                      className="px-3.5 py-2.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <input
                      type="text"
                      required
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="Complete Street Address *"
                      className="sm:col-span-2 px-3.5 py-2.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                    />
                    <input
                      type="text"
                      value={postalCode}
                      onChange={(e) => setPostalCode(e.target.value)}
                      placeholder="Postal Code"
                      className="px-3.5 py-2.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent font-mono-tabular"
                    />
                  </div>
                  <input
                    type="text"
                    value={deliveryInstructions}
                    onChange={(e) => setDeliveryInstructions(e.target.value)}
                    placeholder="Delivery instructions (optional)"
                    className="w-full px-3.5 py-2.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                  />
                  <button
                    type="button"
                    onClick={handleSaveAddressToProfile}
                    className="text-xs font-semibold text-[#3B5BDB] hover:underline"
                  >
                    Save this address to my profile
                  </button>
                </div>
              )}
            </div>

            {/* 2. Shipping & Courier Method (Admin-managed manual couriers) */}
            <div className="p-6 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-[#1E242B] dark:text-white">Shipping Method</h2>
                <span className="text-[11px] text-[#64748B]">
                  {featureFlags.tcsCourier ? 'API + Manual Dispatch' : 'Manual Courier Dispatch'}
                </span>
              </div>
              <div className="space-y-2.5 text-xs">
                {availableCourierOptions.map((optLabel) => (
                  <label
                    key={optLabel}
                    className={`flex items-center justify-between p-3.5 rounded-xl border cursor-pointer transition-colors ${
                      courier === optLabel
                        ? 'border-[#3B5BDB] bg-[#EEF2FF]/60 dark:bg-[#1E293B]'
                        : 'border-[#E5E7EB] dark:border-[#26313E]'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5 font-medium">
                      <input
                        type="radio"
                        name="courier"
                        checked={courier === optLabel}
                        onChange={() => setCourier(optLabel)}
                        className="accent-[#3B5BDB]"
                      />
                      <span>{optLabel}</span>
                    </span>
                    <span className="font-mono-tabular font-semibold">
                      {deliveryCharges === 0 ? 'Free' : `${t('pkr')} ${deliveryCharges}`}
                    </span>
                  </label>
                ))}
              </div>
            </div>

            {/* 3. Payment Method (Cash on Delivery primary; gateways gated by featureFlags) */}
            <div className="p-6 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-3">
              <h2 className="text-base font-semibold text-[#1E242B] dark:text-white">Payment</h2>
              <div className="space-y-2.5">
                {[
                  {
                    id: 'COD' as PaymentMethod,
                    enabled: featureFlags.cod,
                    title: 'Cash on Delivery (COD)',
                    desc: 'Pay in cash directly to the courier upon parcel arrival anywhere in Pakistan. Zero online prepayment needed.',
                  },
                  {
                    id: 'JazzCash' as PaymentMethod,
                    enabled: featureFlags.jazzcash,
                    title: 'JazzCash Mobile Wallet',
                    desc: 'Pay via JazzCash merchant gateway when enabled.',
                  },
                  {
                    id: 'Easypaisa' as PaymentMethod,
                    enabled: featureFlags.easypaisa,
                    title: 'Easypaisa Mobile Account',
                    desc: 'Pay via Easypaisa online checkout when enabled.',
                  },
                  {
                    id: 'Card' as PaymentMethod,
                    enabled: featureFlags.stripe,
                    title: 'Debit / Credit Card (Stripe)',
                    desc: 'Visa / Mastercard checkout when enabled.',
                  },
                  {
                    id: 'Raast' as PaymentMethod,
                    enabled: featureFlags.raast,
                    title: 'Raast Instant Payment',
                    desc: 'Instant IBAN bank payment via Raast when enabled.',
                  },
                ]
                  .filter((m) => m.enabled)
                  .map((m) => {
                    const selected = paymentMethod === m.id;
                    return (
                      <label
                        key={m.id}
                        className={`p-4 rounded-xl border-2 flex items-start gap-3 cursor-pointer transition-colors ${
                          selected
                            ? 'border-[#3B5BDB] bg-[#EEF2FF] dark:bg-[#1E293B]'
                            : 'border-[#E5E7EB] dark:border-[#26313E]'
                        }`}
                      >
                        <input
                          type="radio"
                          name="paymentMethod"
                          checked={selected}
                          onChange={() => setPaymentMethod(m.id)}
                          className="mt-1 accent-[#3B5BDB]"
                        />
                        <Banknote className="w-5 h-5 text-[#3B5BDB] shrink-0 mt-0.5" />
                        <div className="space-y-1">
                          <p className="text-sm font-semibold text-[#1E242B] dark:text-white">{m.title}</p>
                          <p className="text-xs text-[#475569] dark:text-[#94A3B8]">{m.desc}</p>
                        </div>
                      </label>
                    );
                  })}
              </div>

              {paymentMethod !== 'COD' && (
                <input
                  type="text"
                  value={paymentReference}
                  onChange={(e) => setPaymentReference(e.target.value)}
                  placeholder="Optional transaction / payment reference for admin verification"
                  className="w-full px-3.5 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent font-mono-tabular"
                />
              )}

              <p className="text-[11px] text-[#64748B]">
                Cash on Delivery (COD) is active for all nationwide orders with manual order confirmation by the NikZorah team.
              </p>
            </div>
          </div>

          {/* Right Column: Order Summary & Trust Box (Screenshot 4) */}
          <div className="lg:col-span-5 space-y-5">
            <div className="p-6 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-5">
              <h2 className="text-base font-semibold text-[#1E242B] dark:text-white">Order Summary</h2>
              <div className="space-y-3 max-h-64 overflow-y-auto">
                {revalidatedItems.map((i, idx) => (
                  <div key={idx} className="flex items-center justify-between gap-3 text-xs pb-2.5 border-b border-[#E5E7EB] dark:border-[#26313E]">
                    <div className="flex items-center gap-3 min-w-0">
                      <SafeImage src={i.imageUrl} alt={i.nameEn} className="w-11 h-11 rounded-lg object-cover shrink-0 border border-[#E5E7EB]" />
                      <div className="min-w-0">
                        <p className="font-semibold truncate">{i.nameEn}</p>
                        <p className="text-[#64748B] font-mono-tabular">Qty: {i.quantity}</p>
                      </div>
                    </div>
                    <span className="font-mono-tabular font-semibold shrink-0">
                      {t('pkr')} {(i.unitPrice * i.quantity).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>

              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Tag className="w-3.5 h-3.5 absolute start-3 top-2.5 text-[#64748B]" />
                  <input
                    type="text"
                    value={couponInput}
                    onChange={(e) => setCouponInput(e.target.value)}
                    placeholder="Coupon code"
                    className="w-full ps-8 pe-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent uppercase"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleApplyCoupon}
                  className="px-4 py-2 text-xs font-semibold rounded-lg border border-[#3B5BDB] text-[#3B5BDB] hover:bg-[#EEF2FF]"
                >
                  Apply
                </button>
              </div>

              <div className="space-y-2 text-xs pt-2 border-t border-[#E5E7EB] dark:border-[#26313E]">
                <div className="flex justify-between">
                  <span className="text-[#64748B]">{t('subtotal')}</span>
                  <span className="font-mono-tabular">{t('pkr')} {subtotal.toLocaleString()}</span>
                </div>
                {couponDiscount > 0 && (
                  <div className="flex justify-between text-emerald-600">
                    <span>{t('discount')} ({appliedCoupon?.code})</span>
                    <span className="font-mono-tabular">-{t('pkr')} {couponDiscount.toLocaleString()}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-[#64748B]">{t('delivery')}</span>
                  <span className="font-mono-tabular">{deliveryCharges === 0 ? 'Free' : `${t('pkr')} ${deliveryCharges}`}</span>
                </div>
                <div className="flex items-center justify-between px-3 py-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 text-sm font-semibold">
                  <span>{t('total')}</span>
                  <span className="font-mono-tabular text-emerald-700 dark:text-emerald-400">
                    {t('pkr')} {finalTotal.toLocaleString()}
                  </span>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3 text-xs font-semibold rounded-full bg-[#3B5BDB] text-white hover:bg-[#2F4BC4] disabled:opacity-50 transition-colors"
              >
                {submitting ? 'Validating & Placing Order...' : t('placeOrder')}
              </button>
            </div>

            <div className="p-5 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-2.5 text-xs text-[#475569] dark:text-[#94A3B8]">
              <p className="flex items-center gap-2"><Check className="w-3.5 h-3.5 text-[#3B5BDB]" /> Fair price guarantee in PKR</p>
              <p className="flex items-center gap-2"><Check className="w-3.5 h-3.5 text-[#3B5BDB]" /> 100% authentic NikZorah products</p>
              <p className="flex items-center gap-2"><Check className="w-3.5 h-3.5 text-[#3B5BDB]" /> Verified nationwide Cash on Delivery</p>
              <Link to="/contact" className="block pt-1 text-[#3B5BDB] font-semibold hover:underline">
                Need help? Contact WhatsApp 03065257564
              </Link>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};

export const OrderConfirmationPage: React.FC = () => {
  const { orderId } = useParams();
  const [order, setOrder] = useState<OrderDoc | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!orderId) return;
    getDoc(doc(db, 'orders', orderId))
      .then((snap) => {
        if (snap.exists()) setOrder({ id: snap.id, ...(snap.data() as Omit<OrderDoc, 'id'>) });
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [orderId]);

  if (loading) {
    return <div className="max-w-3xl mx-auto px-4 py-16 text-sm">Loading order confirmation...</div>;
  }

  if (!order) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="font-display text-3xl font-semibold">Order Record Unavailable</h1>
        <Link to="/account/orders" className="text-xs underline">
          View My Orders
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-14 space-y-6">
      <div className="p-8 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-6">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="w-8 h-8 text-emerald-600" />
            <div>
              <p className="text-xs uppercase tracking-widest text-[#F06A28] font-semibold">Order Confirmed</p>
              <h1 className="font-display text-3xl font-semibold font-mono-tabular">{order.orderNumber}</h1>
            </div>
          </div>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E]"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print Invoice</span>
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs py-4 border-y border-[#E5E7EB] dark:border-[#26313E]">
          <div><p className="text-[#64748B]">Status</p><p className="font-semibold">{order.orderStatus}</p></div>
          <div><p className="text-[#64748B]">Payment</p><p className="font-semibold">{order.paymentMethod} ({order.paymentStatus})</p></div>
          <div><p className="text-[#64748B]">City</p><p className="font-semibold">{order.city}</p></div>
          <div><p className="text-[#64748B]">Total</p><p className="font-semibold font-mono-tabular">PKR {order.total.toLocaleString()}</p></div>
        </div>

        <div className="space-y-2 text-xs">
          {order.items.map((it, i) => (
            <div key={i} className="flex justify-between">
              <span>{it.nameEn} ({it.code}) × {it.quantity}</span>
              <span className="font-mono-tabular">PKR {(it.unitPrice * it.quantity).toLocaleString()}</span>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap gap-3 pt-4">
          <Link
            to="/account/orders"
            className="px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white"
          >
            View My Orders
          </Link>
          <Link
            to="/shop"
            className="px-5 py-2.5 text-xs font-semibold rounded-lg border border-[#E5E7EB] dark:border-[#26313E]"
          >
            Continue Shopping
          </Link>
        </div>
      </div>
    </div>
  );
};
