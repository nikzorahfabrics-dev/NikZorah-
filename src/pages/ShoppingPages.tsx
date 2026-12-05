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
import { getLocalizedProductTitle, getProductCardThumbUrl } from '../lib/i18nHelpers';
import { resolveCartProductNameEn } from '../lib/cartUtils';
import { SafeImage } from '../components/SafeImage';
import {
  ADVANCE_DELIVERY_CONFIRMATION_NOTE,
  calculateCheckoutBreakdown,
  FREE_DELIVERY_MIN_TOTAL_UNITS,
  STANDARD_DELIVERY_CHARGE_PKR,
} from '../../shared/businessPolicy';
import type { CouponDoc, OrderDoc, PaymentMethod } from '../types/nikzorah';

export const WishlistPage: React.FC = () => {
  const { products, wishlistIds, toggleWishlist, addToCart, getEffectivePrice, t, language } = useApp();
  const isUr = language === 'ur';
  const wishlistedProducts = products.filter((p) => wishlistIds.includes(p.id));

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 space-y-8">
      <div className="border-b border-[#E5E7EB] dark:border-[#26313E] pb-4">
        <h1 className="font-display text-3xl sm:text-4xl font-semibold">{t('wishlist')}</h1>
        <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-1">
          {isUr ? (
            <>محفوظ کردہ پسندیدہ آئٹمز (<span dir="ltr" className="font-mono-tabular">{wishlistedProducts.length}</span>)</>
          ) : (
            <>Saved favorites ({wishlistedProducts.length} items)</>
          )}
        </p>
      </div>

      {wishlistedProducts.length === 0 ? (
        <div className="p-12 text-center rounded-2xl bg-[#F8F9FB] dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-4">
          <p className="text-sm text-[#64748B] dark:text-[#94A3B8]">
            {isUr ? 'آپ کی پسندیدہ فہرست خالی ہے۔' : 'Your wishlist is empty.'}
          </p>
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
            const isOut =
              typeof p.stockQuantity === 'number' && p.stockQuantity <= 0 && !p.isPreOrder;
            const pTitle = getLocalizedProductTitle(p, language);
            const thumbUrl = getProductCardThumbUrl(p);
            return (
              <div
                key={p.id}
                className="rounded-xl overflow-hidden bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] flex flex-col"
              >
                <Link to={`/product/${p.id}`} className="aspect-[4/4] bg-[#F4F2EE] dark:bg-[#1A222B]">
                  <SafeImage src={thumbUrl} alt={pTitle} className="w-full h-full object-cover" />
                </Link>
                <div className="p-4 space-y-3">
                  <div>
                    {p.code && (
                      <p dir="ltr" className="text-xs font-mono-tabular text-[#64748B] inline-block">{p.code}</p>
                    )}
                    <h3 className="text-sm font-semibold mt-0.5 truncate">{pTitle}</h3>
                    <p dir="ltr" className="font-mono-tabular text-sm font-bold text-[#1E242B] dark:text-white mt-1 inline-block">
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
                          imageUrl: thumbUrl,
                          variant: p.variants?.[0],
                          color: p.colors?.[0],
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
                      aria-label={isUr ? 'پسندیدہ سے ہٹائیں' : 'Remove from wishlist'}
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
    user,
    customerVerifiedSession,
    cart,
    savedForLater,
    updateCartQty,
    removeFromCart,
    saveForLater,
    moveSavedToCart,
    removeSavedForLater,
    t,
    language,
  } = useApp();

  const isUr = language === 'ur';
  const breakdown = calculateCheckoutBreakdown(cart);
  const subtotal = breakdown.productTotal;
  const delivery = breakdown.deliveryCharges;
  const total = breakdown.grandTotal;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 space-y-10">
      <h1 className="font-display text-3xl sm:text-4xl font-semibold border-b border-[#E5E7EB] dark:border-[#26313E] pb-4">
        {isUr ? 'شاپنگ کارٹ' : 'Shopping Cart'}
      </h1>

      {cart.length === 0 ? (
        <div className="p-12 text-center rounded-2xl bg-[#F8F9FB] dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-4">
          <ShoppingBag className="w-10 h-10 mx-auto text-[#94A3B8]" />
          <p className="text-sm text-[#64748B] dark:text-[#94A3B8]">{t('emptyCart')}</p>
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
                      {item.code && (
                        <p dir="ltr" className="text-xs font-mono-tabular text-[#64748B] inline-block">{item.code}</p>
                      )}
                      <Link to={`/product/${item.productId}`} className="block text-base font-semibold hover:text-[#F06A28]">
                        {isUr && item.nameUr ? item.nameUr : item.nameEn}
                      </Link>
                      <p className="text-xs text-[#64748B]">
                        {[item.color, item.variant].filter(Boolean).join(' · ') || (isUr ? 'معیاری' : 'Standard')}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeFromCart(item.productId, item.variant, item.color)}
                      aria-label={isUr ? 'آئٹم ہٹائیں' : 'Remove item'}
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
                          aria-label={isUr ? 'تعداد کم کریں' : 'Decrease quantity'}
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span dir="ltr" className="px-3 text-xs font-mono-tabular">{item.quantity}</span>
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.productId, item.variant, item.color, item.quantity + 1)}
                          className="p-1.5"
                          aria-label={isUr ? 'تعداد بڑھائیں' : 'Increase quantity'}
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
                    <span dir="ltr" className="font-mono-tabular text-sm font-bold text-[#1E242B] dark:text-white">
                      {t('pkr')} {((Number(item.unitPrice) || 0) * (Number(item.quantity) || 1)).toLocaleString()}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="lg:col-span-4 p-6 rounded-xl bg-[#F8F9FB] dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] h-fit space-y-4">
            <h2 className="font-display text-2xl font-semibold">{isUr ? 'خلاصہ' : 'Summary'}</h2>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-[#64748B]">
                  {isUr ? 'پروڈکٹ کل رقم' : 'Product Total'} ({breakdown.totalUnits} {isUr ? 'آئٹمز' : 'items'})
                </span>
                <span dir="ltr" className="font-mono-tabular">{t('pkr')} {subtotal.toLocaleString()}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#64748B]">{isUr ? 'ڈیلیوری چارجز' : 'Delivery Charges'}</span>
                <span dir="ltr" className="font-mono-tabular">
                  {delivery === 0 ? (isUr ? 'مفت' : 'Free') : `${t('pkr')} ${delivery}`}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#64748B]">{isUr ? 'ایڈوانس ڈیلیوری ادائیگی' : 'Advance Delivery Payment'}</span>
                <span dir="ltr" className="font-mono-tabular">
                  {t('pkr')} {breakdown.advanceDeliveryPayment.toLocaleString()}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#64748B]">{isUr ? 'بقیہ کیش آن ڈیلیوری رقم' : 'Remaining COD Amount'}</span>
                <span dir="ltr" className="font-mono-tabular">
                  {t('pkr')} {breakdown.remainingCodAmount.toLocaleString()}
                </span>
              </div>
              <p className="text-[11px] text-[#64748B] pt-1">
                {breakdown.qualifiesForFreeDelivery
                  ? isUr
                    ? `مفت ڈیلیوری فعال ہو گئی ہے (${FREE_DELIVERY_MIN_TOTAL_UNITS} یا زیادہ آئٹمز پر، آرڈر کی قیمت سے قطع نظر)۔`
                    : `Free nationwide delivery unlocked (${FREE_DELIVERY_MIN_TOTAL_UNITS}+ items total, regardless of order total).`
                  : isUr
                  ? `مفت ڈیلیوری کے لیے مزید ${breakdown.unitsNeededForFreeDelivery} آئٹم شامل کریں (${FREE_DELIVERY_MIN_TOTAL_UNITS}+ آئٹمز پر مفت، ورنہ PKR ${STANDARD_DELIVERY_CHARGE_PKR})۔`
                  : `Add ${breakdown.unitsNeededForFreeDelivery} more item(s) for Free Delivery (${FREE_DELIVERY_MIN_TOTAL_UNITS}+ items total; PKR ${STANDARD_DELIVERY_CHARGE_PKR} standard below ${FREE_DELIVERY_MIN_TOTAL_UNITS} items).`}
              </p>
              <div className="flex justify-between text-sm font-semibold pt-3 border-t border-[#E5E7EB] dark:border-[#26313E]">
                <span>{t('total')}</span>
                <span dir="ltr" className="font-mono-tabular text-[#1E242B] dark:text-white">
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
            {(!user || !customerVerifiedSession.verified) && (
              <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8] text-center leading-relaxed">
                {isUr
                  ? 'آرڈر مکمل کرنے کے لیے تصدیق شدہ کسٹمر سائن ان ضروری ہے (گیسٹ چیک آؤٹ دستیاب نہیں) — آپ کا کارٹ محفوظ رہے گا۔'
                  : 'Verified customer sign-in required at checkout (guest checkout is disabled). Your cart stays saved.'}
              </p>
            )}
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
                    {item.code && (
                      <p dir="ltr" className="text-[11px] font-mono-tabular text-[#64748B]">{item.code}</p>
                    )}
                    <p className="text-sm font-semibold truncate">
                      {language === 'ur' && item.nameUr ? item.nameUr : item.nameEn}
                    </p>
                    <p dir="ltr" className="text-xs font-mono-tabular font-bold">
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
                      aria-label={isUr ? 'محفوظ آئٹم ہٹائیں' : 'Remove saved item'}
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
    customerVerifiedSession,
    userAccount,
    privateProfile,
    products,
    getEffectivePrice,
    publicSettings,
    featureFlags,
    language,
    showToast,
    t,
  } = useApp();
  const isUr = language === 'ur';
  const navigate = useNavigate();

  const savedAddresses = Array.isArray(privateProfile?.addresses) ? privateProfile.addresses : [];
  const defaultAddr = savedAddresses.find((a) => a.isDefault) || savedAddresses[0];

  const availableCourierOptions = (
    publicSettings.manualCourierOptions && publicSettings.manualCourierOptions.length > 0
      ? publicSettings.manualCourierOptions
      : ['TCS Courier (Standard Nationwide Delivery — 3–5 Working Days)']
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
  const [courier, setCourier] = useState<string>(availableCourierOptions[0] || 'TCS Courier (Standard Nationwide Delivery)');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('COD');
  const [paymentReference, setPaymentReference] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [marketingConsent, setMarketingConsent] = useState<boolean>(Boolean(privateProfile?.marketingConsent));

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

  useEffect(() => {
    if (typeof privateProfile?.marketingConsent === 'boolean') {
      setMarketingConsent(privateProfile.marketingConsent);
    }
  }, [privateProfile?.marketingConsent]);

  useEffect(() => {
    const enabledMap: Record<PaymentMethod, boolean> = {
      COD: featureFlags.cod,
      JazzCash: featureFlags.jazzcash,
      Easypaisa: featureFlags.easypaisa,
      Card: featureFlags.stripe,
      Raast: featureFlags.raast,
      BankTransfer: false,
    };
    if (!enabledMap[paymentMethod]) {
      setPaymentMethod('COD');
    }
  }, [featureFlags, paymentMethod]);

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

  if (!user || (customerVerifiedSession.checked && !customerVerifiedSession.verified)) {
    const needsStep2 = Boolean(user && !customerVerifiedSession.verified);
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="font-display text-3xl font-semibold">
          {needsStep2
            ? isUr
              ? 'چیک آؤٹ سے پہلے دوسرا تصدیقی مرحلہ مکمل کریں'
              : 'Second-Step Verification Required for Checkout'
            : isUr
            ? 'چیک آؤٹ کے لیے تصدیق شدہ سائن ان ضروری ہے'
            : 'Verified Sign-In Required for Checkout'}
        </h1>
        <p className="text-sm text-[#64748B] dark:text-[#94A3B8]">
          {needsStep2
            ? isUr
              ? 'آپ سائن ان ہیں، لیکن آرڈر دینے کے لیے کسٹمر سیکیورٹی کا دوسرا مرحلہ مکمل کرنا ضروری ہے۔ آپ کے کارٹ کے آئٹمز محفوظ ہیں۔'
              : 'You are signed in, but must complete second-step customer verification before placing an order. Your cart items remain saved.'
            : isUr
            ? 'محفوظ آرڈر دینے کے لیے برائے مہربانی تصدیق شدہ نک زورا کسٹمر اکاؤنٹ میں سائن ان کریں۔ گیسٹ چیک آؤٹ دستیاب نہیں، لیکن آپ کا کارٹ محفوظ رہے گا۔'
            : 'Please sign in and verify your NikZorah customer account to place your order securely. Guest checkout is disabled, and your cart remains saved.'}
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          <Link
            to="/login?redirect=/checkout"
            className="inline-block px-6 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white"
          >
            {needsStep2
              ? isUr
                ? 'تصدیق مکمل کریں'
                : 'Complete Verification'
              : isUr
              ? 'سائن ان / رجسٹر کریں'
              : 'Sign In / Register'}
          </Link>
          <Link
            to="/cart"
            className="inline-block px-6 py-2.5 text-xs font-semibold rounded-lg border border-[#E5E7EB] dark:border-[#26313E]"
          >
            {isUr ? 'کارٹ پر واپس جائیں' : 'Return to Cart'}
          </Link>
        </div>
      </div>
    );
  }

  if (cart.length === 0) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="font-display text-3xl font-semibold">
          {isUr ? 'آپ کا کارٹ خالی ہے' : 'Your Cart Is Empty'}
        </h1>
        <Link to="/shop" className="inline-block px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white">
          {isUr ? 'دکان پر واپس جائیں' : 'Return to Shop'}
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

  const rawSubtotal = revalidatedItems.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0);
  const couponDiscount = appliedCoupon
    ? appliedCoupon.discountType === 'percentage'
      ? Math.round((rawSubtotal * appliedCoupon.value) / 100)
      : appliedCoupon.value
    : 0;
  const checkoutBreakdown = calculateCheckoutBreakdown(revalidatedItems, couponDiscount);
  const subtotal = checkoutBreakdown.productTotal;
  const deliveryCharges = checkoutBreakdown.deliveryCharges;
  const finalTotal = checkoutBreakdown.grandTotal;

  const handleApplyCoupon = async () => {
    const code = couponInput.trim().toUpperCase();
    if (!code) return;
    try {
      const snap = await getDocs(
        query(collection(db, 'coupons'), where('code', '==', code), where('active', '==', true))
      );
      if (snap.empty) {
        showToast(isUr ? 'غلط یا غیر فعال کوپن کوڈ۔' : 'Invalid or inactive coupon code.', 'error');
        return;
      }
      const c = { id: snap.docs[0].id, ...(snap.docs[0].data() as Omit<CouponDoc, 'id'>) };
      if (c.minOrderAmount && subtotal < c.minOrderAmount) {
        showToast(
          isUr
            ? `اس کوپن کے لیے کم از کم آرڈر PKR ${c.minOrderAmount.toLocaleString()} ضروری ہے۔`
            : `Minimum order PKR ${c.minOrderAmount.toLocaleString()} required for this coupon.`,
          'error'
        );
        return;
      }
      setAppliedCoupon(c);
      showToast(isUr ? `کوپن ${c.code} لاگو ہو گیا۔` : `Coupon ${c.code} applied.`, 'success');
    } catch {
      showToast(isUr ? 'اس وقت کوپن کی تصدیق نہیں ہو سکی۔' : 'Could not verify coupon right now.', 'error');
    }
  };

  const handleSaveAddressToProfile = async () => {
    if (!customerName.trim() || !phone.trim() || !city.trim() || !address.trim()) {
      showToast(
        isUr ? 'پہلے مکمل نام، فون نمبر، شہر اور پتہ درج کریں۔' : 'Please fill full name, phone, city, and address first.',
        'error'
      );
      return;
    }
    try {
      const newId = `addr_${Date.now()}`;
      const list = [
        ...savedAddresses,
        {
          id: newId,
          label: isUr ? 'گھر' : 'Home',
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
      showToast(isUr ? 'پتہ آپ کے نک زورا پروفائل میں محفوظ ہو گیا۔' : 'Address saved to your NikZorah profile.', 'success');
    } catch {
      showToast(isUr ? 'پتہ محفوظ کرنے کے لیے پہلے ای میل کی تصدیق کریں۔' : 'Verify your email first to save addresses.', 'error');
    }
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!customerVerifiedSession.verified) {
      showToast(
        isUr
          ? 'آرڈر دینے سے پہلے کسٹمر سیکیورٹی کا دوسرا تصدیقی مرحلہ مکمل کریں۔'
          : 'Please complete second-step customer verification before placing your order.',
        'error'
      );
      navigate('/login?redirect=/checkout');
      return;
    }
    if (!acceptedTerms) {
      showToast(
        isUr
          ? 'آرڈر دینے سے پہلے برائے مہربانی شرائط و ضوابط اور پرائیویسی پالیسی قبول کریں۔'
          : 'Please accept the Terms & Conditions and Privacy Policy before placing your order.',
        'error'
      );
      return;
    }
    setSubmitting(true);

    try {
      for (const item of revalidatedItems) {
        const liveProd = products.find((p) => p.id === item.productId);
        const itemLabel = isUr && item.nameUr ? item.nameUr : item.nameEn;
        if (!liveProd) {
          throw new Error(isUr ? `پروڈکٹ ${itemLabel} اب دستیاب نہیں ہے۔` : `Product ${item.nameEn} is no longer available.`);
        }
        if (!liveProd.isPreOrder && typeof liveProd.stockQuantity === 'number' && liveProd.stockQuantity < item.quantity) {
          throw new Error(
            isUr
              ? `${itemLabel} کا کافی اسٹاک موجود نہیں۔ دستیاب: ${liveProd.stockQuantity}`
              : `Insufficient stock for ${item.nameEn}. Available: ${liveProd.stockQuantity}`
          );
        }
      }

      const idToken = await user.getIdToken();
      const valRes = await fetch('/api/orders/validate-checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        credentials: 'same-origin',
        body: JSON.stringify({
          idempotencyKey,
          items: revalidatedItems.map((i) => ({
            productId: i.productId,
            unitPrice: i.unitPrice,
            quantity: i.quantity,
          })),
          couponCode: appliedCoupon?.code || '',
          discountAmount: couponDiscount,
          deliveryCharges,
        }),
      });
      const valData = await valRes.json();
      if (!valRes.ok) {
        throw new Error(valData.error || (isUr ? 'چیک آؤٹ کی تصدیق ناکام ہو گئی۔' : 'Checkout validation failed.'));
      }

      const orderNumber = `NZ-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;

      const initRes = await fetch('/api/payments/initiate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        credentials: 'same-origin',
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
        totalUnits: valData.totalUnits ?? checkoutBreakdown.totalUnits,
        subtotal: valData.subtotal,
        discount: valData.discount,
        couponCode: appliedCoupon?.code || '',
        deliveryCharges: valData.deliveryCharges,
        advanceDeliveryPayment: valData.advanceDeliveryPayment ?? checkoutBreakdown.advanceDeliveryPayment,
        remainingCodAmount: valData.remainingCodAmount ?? checkoutBreakdown.remainingCodAmount,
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

      if (marketingConsent !== Boolean(privateProfile?.marketingConsent)) {
        await setDoc(
          doc(db, 'users', user.uid, 'private', 'profile'),
          {
            userId: user.uid,
            marketingConsent,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ).catch(() => {});
      }

      if (marketingConsent && email.trim().length >= 5) {
        await addDoc(collection(db, 'newsletterSubscribers'), {
          email: email.trim().slice(0, 200),
          consent: true,
          language: language === 'ur' ? 'ur' : 'en',
          createdAt: serverTimestamp(),
        }).catch(() => {});
      }

      clearCart();
      showToast(isUr ? `آرڈر ${orderNumber} کامیابی سے دے دیا گیا!` : `Order ${orderNumber} placed!`, 'success');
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
            <span>{isUr ? 'کارٹ پر واپس جائیں' : 'Back to Cart'}</span>
          </Link>
          <h1 className="text-3xl font-semibold text-[#1E242B] dark:text-white tracking-tight">
            {isUr ? 'چیک آؤٹ' : 'Checkout'}
          </h1>
        </div>

        {user.email && !user.emailVerified && (
          <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-start gap-2.5 text-amber-900 dark:text-amber-200">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">
                  {isUr ? 'آرڈر دینے سے پہلے ای میل تصدیق کریں' : 'Verify Your Email Before Placing Order'}
                </p>
                <p>
                  {isUr
                    ? `${user.email} پر بھیجے گئے تصدیقی لنک پر کلک کریں اور پھر ریفریش دبائیں۔`
                    : `Click the verification link sent to ${user.email}, then click Refresh.`}
                </p>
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
                    showToast(isUr ? 'تصدیقی لنک دوبارہ بھیج دیا گیا۔' : 'Verification link resent.', 'success');
                  } catch {
                    showToast(isUr ? 'دوبارہ بھیجنے سے پہلے کچھ دیر انتظار کریں۔' : 'Please wait a moment before resending.', 'error');
                  } finally {
                    setResendingEmail(false);
                  }
                }}
                className="px-3 py-1.5 rounded-lg bg-[#F06A28] text-white font-semibold"
              >
                {resendingEmail
                  ? isUr
                    ? 'بھیجا جا رہا ہے...'
                    : 'Sending...'
                  : isUr
                  ? 'ای میل دوبارہ بھیجیں'
                  : 'Resend Email'}
              </button>
              <button
                type="button"
                onClick={async () => {
                  await user.reload();
                  if (auth.currentUser?.emailVerified) {
                    showToast(isUr ? 'ای میل تصدیق ہو گیا! اب آپ آرڈر دے سکتے ہیں۔' : 'Email verified! You can place your order now.', 'success');
                  } else {
                    showToast(isUr ? 'ابھی تصدیق نہیں ہوئی — اپنا ان باکس چیک کریں۔' : 'Still unverified — please check your inbox.', 'info');
                  }
                }}
                className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white dark:bg-[#161D24] inline-flex items-center gap-1"
              >
                <RefreshCw className="w-3.5 h-3.5" /> {isUr ? 'ریفریش' : 'Refresh'}
              </button>
            </div>
          </div>
        )}

        <form onSubmit={handlePlaceOrder} className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column */}
          <div className="lg:col-span-7 space-y-5">
            {/* 1. Shipping Address */}
            <div className="p-6 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-[#1E242B] dark:text-white">
                  {isUr ? 'ڈلیوری کا پتہ' : 'Delivery Address'}
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    setShowNewAddressForm(!showNewAddressForm);
                    setSelectedAddressId('new');
                  }}
                  className="text-xs font-semibold text-[#3B5BDB] hover:underline"
                >
                  {showNewAddressForm && savedAddresses.length > 0
                    ? isUr
                      ? 'محفوظ پتہ استعمال کریں'
                      : 'Use Saved Address'
                    : isUr
                    ? '+ نیا پتہ شامل کریں'
                    : '+ Add to Address'}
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
                        <p className="font-semibold text-[#1E242B] dark:text-white">{addr.label || (isUr ? 'گھر' : 'Home')}</p>
                        <p dir="ltr" className="font-mono-tabular text-[#475569] dark:text-[#94A3B8] inline-block">{addr.phone}</p>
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
                      placeholder={isUr ? 'مکمل نام *' : 'Full Name *'}
                      className="px-3.5 py-2.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                    />
                    <input
                      type="tel"
                      required
                      dir="ltr"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder={isUr ? 'فون نمبر (0300...) *' : 'Phone Number (0300...) *'}
                      className="px-3.5 py-2.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent font-mono-tabular"
                    />
                    <input
                      type="email"
                      dir="ltr"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={isUr ? 'ای میل ایڈریس' : 'Email Address'}
                      className="px-3.5 py-2.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                    />
                    <input
                      type="text"
                      required
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder={isUr ? 'شہر (لاہور، کراچی، اسلام آباد...) *' : 'City (Lahore, Karachi, Islamabad...) *'}
                      className="px-3.5 py-2.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <input
                      type="text"
                      required
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder={isUr ? 'مکمل گھر / گلی کا پتہ *' : 'Complete Street Address *'}
                      className="sm:col-span-2 px-3.5 py-2.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                    />
                    <input
                      type="text"
                      dir="ltr"
                      value={postalCode}
                      onChange={(e) => setPostalCode(e.target.value)}
                      placeholder={isUr ? 'پوسٹل کوڈ' : 'Postal Code'}
                      className="px-3.5 py-2.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent font-mono-tabular"
                    />
                  </div>
                  <input
                    type="text"
                    value={deliveryInstructions}
                    onChange={(e) => setDeliveryInstructions(e.target.value)}
                    placeholder={isUr ? 'ڈلیوری ہدایات (اختیاری)' : 'Delivery instructions (optional)'}
                    className="w-full px-3.5 py-2.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                  />
                  <button
                    type="button"
                    onClick={handleSaveAddressToProfile}
                    className="text-xs font-semibold text-[#3B5BDB] hover:underline"
                  >
                    {isUr ? 'یہ پتہ پروفائل میں محفوظ کریں' : 'Save this address to my profile'}
                  </button>
                </div>
              )}
            </div>

            {/* 2. Shipping & Courier Method */}
            <div className="p-6 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-[#1E242B] dark:text-white">
                  {isUr ? 'شپنگ کا طریقہ' : 'Shipping Method'}
                </h2>
                <span className="text-[11px] text-[#64748B]">
                  {isUr ? 'ٹی سی ایس کوریئر · متوقع 3–5 کاروباری دن' : 'TCS Courier · Est. 3–5 Working Days'}
                </span>
              </div>
              <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                {isUr
                  ? `${FREE_DELIVERY_MIN_TOTAL_UNITS} سے کم آئٹمز پر معیاری ڈیلیوری چارجز PKR ${STANDARD_DELIVERY_CHARGE_PKR} (آرڈر کنفرمیشن پر ایڈوانس) · ${FREE_DELIVERY_MIN_TOTAL_UNITS} یا زیادہ آئٹمز پر مفت ڈیلیوری۔`
                  : `Orders under ${FREE_DELIVERY_MIN_TOTAL_UNITS} items: PKR ${STANDARD_DELIVERY_CHARGE_PKR} standard delivery (paid in advance after confirmation) · ${FREE_DELIVERY_MIN_TOTAL_UNITS}+ total items: Free Delivery regardless of PKR order total.`}
              </p>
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
                    <span dir="ltr" className="font-mono-tabular font-semibold">
                      {deliveryCharges === 0 ? (isUr ? 'مفت' : 'Free') : `${t('pkr')} ${deliveryCharges}`}
                    </span>
                  </label>
                ))}
              </div>
            </div>

            {/* 3. Payment Method */}
            <div className="p-6 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-[#1E242B] dark:text-white">
                  {isUr ? 'ادائیگی کا طریقہ' : 'Payment'}
                </h2>
                <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                  {!featureFlags.jazzcash && !featureFlags.easypaisa && !featureFlags.stripe && !featureFlags.raast
                    ? isUr
                      ? 'فعال طریقہ: صرف کیش آن ڈلیوری (COD)'
                      : 'Active Method: Cash on Delivery (COD) Only'
                    : isUr
                    ? 'کیش آن ڈلیوری (COD) بنیادی طریقہ'
                    : 'Cash on Delivery (COD) Primary'}
                </span>
              </div>
              <div className="space-y-2.5">
                {[
                  {
                    id: 'COD' as PaymentMethod,
                    enabled: featureFlags.cod,
                    title: isUr
                      ? 'ایڈوانس ڈیلیوری چارجز + کیش آن ڈلیوری (COD)'
                      : 'Advance Delivery + Cash on Delivery (COD)',
                    desc: isUr
                      ? `آرڈر کنفرمیشن کے بعد صرف ڈیلیوری چارجز (PKR ${checkoutBreakdown.advanceDeliveryPayment.toLocaleString()}) ایڈوانس ادا کیے جاتے ہیں اور پروڈکٹ کی بقیہ رقم (PKR ${checkoutBreakdown.remainingCodAmount.toLocaleString()}) پارسل وصول کرتے وقت کیش آن ڈیلیوری ادا کی جاتی ہے۔`
                      : `Delivery charges (PKR ${checkoutBreakdown.advanceDeliveryPayment.toLocaleString()}) are paid in advance after order confirmation; the remaining product balance (PKR ${checkoutBreakdown.remainingCodAmount.toLocaleString()}) is paid via Cash on Delivery when you receive your parcel.`,
                  },
                  {
                    id: 'JazzCash' as PaymentMethod,
                    enabled: featureFlags.jazzcash,
                    title: isUr ? 'جاز کیش موبائل والٹ' : 'JazzCash Mobile Wallet',
                    desc: isUr ? 'جاز کیش مرچنٹ گیٹ وے کے ذریعے ادائیگی کریں۔' : 'Pay via JazzCash merchant gateway when enabled.',
                  },
                  {
                    id: 'Easypaisa' as PaymentMethod,
                    enabled: featureFlags.easypaisa,
                    title: isUr ? 'ایزی پیسہ موبائل اکاؤنٹ' : 'Easypaisa Mobile Account',
                    desc: isUr ? 'ایزی پیسہ آن لائن چیک آؤٹ کے ذریعے ادائیگی کریں۔' : 'Pay via Easypaisa online checkout when enabled.',
                  },
                  {
                    id: 'Card' as PaymentMethod,
                    enabled: featureFlags.stripe,
                    title: isUr ? 'ڈیبٹ / کریڈٹ کارڈ (Stripe)' : 'Debit / Credit Card (Stripe)',
                    desc: isUr ? 'ویزا / ماسٹر کارڈ چیک آؤٹ۔' : 'Visa / Mastercard checkout when enabled.',
                  },
                  {
                    id: 'Raast' as PaymentMethod,
                    enabled: featureFlags.raast,
                    title: isUr ? 'راست فوری ادائیگی' : 'Raast Instant Payment',
                    desc: isUr ? 'راست بینک ریل کے ذریعے فوری ادائیگی۔' : 'Instant IBAN bank payment via Raast when enabled.',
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

              {/* JazzCash Advance Delivery Payment Instructions Box */}
              <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded bg-[#F06A28] text-white">
                    {isUr ? 'جاز کیش ایڈوانس ادائیگی' : 'JazzCash Advance Payment'}
                  </span>
                  <span className="text-xs font-bold text-[#1E242B] dark:text-white font-mono-tabular">
                    Account: 03065257564 · NikZorah Group of Companies
                  </span>
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {isUr
                    ? `براہ کرم ڈلیوری چارجز (PKR ${checkoutBreakdown.advanceDeliveryPayment.toLocaleString()}) یا پیشگی رقم جاز کیش اکاؤنٹ 03065257564 پر منتقل کریں اور نیچے اپنا ٹرانزیکشن آئی ڈی (Trx ID / Transaction Reference) درج کریں۔ ایڈمن تصدیق کے بعد آرڈر کنفرم کیا جائے گا۔`
                    : `Please transfer delivery charges (PKR ${checkoutBreakdown.advanceDeliveryPayment.toLocaleString()}) or advance payment to JazzCash Account 03065257564 (NikZorah Group of Companies). Enter your Transaction ID / Trx ID below. Orders remain pending until verified by admin.`}
                </p>
              </div>

              <input
                type="text"
                dir="ltr"
                value={paymentReference}
                onChange={(e) => setPaymentReference(e.target.value)}
                placeholder={
                  isUr
                    ? 'جاز کیش ٹرانزیکشن آئی ڈی / Trx ID (لازمی برائے تصدیق)'
                    : 'JazzCash Transaction ID / Trx ID (required for verification)'
                }
                className="w-full px-3.5 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent font-mono-tabular"
              />

              <p className="text-[11px] text-[#64748B]">
                {ADVANCE_DELIVERY_CONFIRMATION_NOTE[isUr ? 'ur' : 'en']}
              </p>
            </div>
          </div>

          {/* Right Column: Order Summary & Trust Box */}
          <div className="lg:col-span-5 space-y-5">
            <div className="p-6 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-5">
              <h2 className="text-base font-semibold text-[#1E242B] dark:text-white">
                {isUr ? 'آرڈر کا خلاصہ' : 'Order Summary'}
              </h2>
              <div className="space-y-3 max-h-64 overflow-y-auto">
                {revalidatedItems.map((i, idx) => (
                  <div key={idx} className="flex items-center justify-between gap-3 text-xs pb-2.5 border-b border-[#E5E7EB] dark:border-[#26313E]">
                    <div className="flex items-center gap-3 min-w-0">
                      <SafeImage src={i.imageUrl} alt={i.nameEn} className="w-11 h-11 rounded-lg object-cover shrink-0 border border-[#E5E7EB]" />
                      <div className="min-w-0">
                        <p className="font-semibold truncate">{isUr && i.nameUr ? i.nameUr : i.nameEn}</p>
                        <p dir="ltr" className="text-[#64748B] font-mono-tabular inline-block">Qty: {i.quantity}</p>
                      </div>
                    </div>
                    <span dir="ltr" className="font-mono-tabular font-semibold shrink-0">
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
                    dir="ltr"
                    value={couponInput}
                    onChange={(e) => setCouponInput(e.target.value)}
                    placeholder={isUr ? 'کوپن کوڈ' : 'Coupon code'}
                    className="w-full ps-8 pe-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent uppercase"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleApplyCoupon}
                  className="px-4 py-2 text-xs font-semibold rounded-lg border border-[#3B5BDB] text-[#3B5BDB] hover:bg-[#EEF2FF]"
                >
                  {isUr ? 'لاگو کریں' : 'Apply'}
                </button>
              </div>

              <div className="space-y-2 text-xs pt-2 border-t border-[#E5E7EB] dark:border-[#26313E]">
                <div className="flex justify-between">
                  <span className="text-[#64748B]">
                    {isUr ? 'پروڈکٹ کل رقم' : 'Product Total'} ({checkoutBreakdown.totalUnits} {isUr ? 'آئٹمز' : 'items'})
                  </span>
                  <span dir="ltr" className="font-mono-tabular">
                    {t('pkr')} {checkoutBreakdown.productTotal.toLocaleString()}
                  </span>
                </div>
                {couponDiscount > 0 && (
                  <div className="flex justify-between text-emerald-600">
                    <span>{t('discount')} ({appliedCoupon?.code})</span>
                    <span dir="ltr" className="font-mono-tabular">-{t('pkr')} {couponDiscount.toLocaleString()}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-[#64748B]">{isUr ? 'ڈیلیوری چارجز' : 'Delivery Charges'}</span>
                  <span dir="ltr" className="font-mono-tabular">
                    {deliveryCharges === 0 ? (isUr ? 'مفت (PKR 0)' : 'Free (PKR 0)') : `${t('pkr')} ${deliveryCharges}`}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748B]">{isUr ? 'ایڈوانس ڈیلیوری ادائیگی' : 'Advance Delivery Payment'}</span>
                  <span dir="ltr" className="font-mono-tabular font-semibold">
                    {t('pkr')} {checkoutBreakdown.advanceDeliveryPayment.toLocaleString()}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748B]">{isUr ? 'بقیہ کیش آن ڈیلیوری رقم' : 'Remaining Cash on Delivery Amount'}</span>
                  <span dir="ltr" className="font-mono-tabular font-semibold">
                    {t('pkr')} {checkoutBreakdown.remainingCodAmount.toLocaleString()}
                  </span>
                </div>
                <p className="text-[11px] text-[#64748B]">
                  {checkoutBreakdown.qualifiesForFreeDelivery
                    ? isUr
                      ? `مفت ڈیلیوری فعال ہے (${FREE_DELIVERY_MIN_TOTAL_UNITS}+ پروڈکٹس، آرڈر کی قیمت سے قطع نظر)۔`
                      : `Free Delivery Unlocked (${FREE_DELIVERY_MIN_TOTAL_UNITS}+ items total, regardless of order total).`
                    : isUr
                    ? `مفت ڈیلیوری کے لیے مزید ${checkoutBreakdown.unitsNeededForFreeDelivery} آئٹم شامل کریں (${FREE_DELIVERY_MIN_TOTAL_UNITS}+ آئٹمز پر مفت)۔`
                    : `Add ${checkoutBreakdown.unitsNeededForFreeDelivery} more item(s) for Free Delivery (${FREE_DELIVERY_MIN_TOTAL_UNITS}+ items total).`}
                </p>
                <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/60 text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                  {ADVANCE_DELIVERY_CONFIRMATION_NOTE[isUr ? 'ur' : 'en']}
                </div>
                <div className="p-3.5 rounded-xl bg-[#F8F9FB] dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-2 text-[11px] text-[#475569] dark:text-[#94A3B8] leading-relaxed">
                  <p className="font-semibold text-[#1E242B] dark:text-white">
                    {isUr
                      ? 'آپ کے آرڈر کے حتمی چارجز آرڈر کی تصدیق کے بعد اور ڈلیوری سے پہلے آپ کو بتائے جائیں گے۔ ڈیلیوری چارجز پیشگی ادا کیے جائیں گے، اور بقیہ پروڈکٹ کی رقم کیش آن ڈلیوری کے ذریعے قابلِ ادائیگی ہوگی۔'
                      : 'Your final order charges will be shared with you after order confirmation and before dispatch. Delivery charges must be paid in advance. The remaining product amount will be payable through Cash on Delivery.'}
                  </p>
                  <p>
                    {isUr
                      ? 'آپ کو ایک تفصیلی بریک ڈاؤن موصول ہوگا جس میں شامل ہیں: پروڈکٹ کل رقم، ڈیلیوری چارجز، پیشگی ڈلیوری ادائیگی، اور بقیہ کیش آن ڈلیوری رقم۔'
                      : 'You will receive a breakdown containing: Product total, Delivery charges, Advance delivery payment, and Remaining Cash on Delivery amount.'}
                  </p>
                </div>
              </div>

              {/* Policy Acceptance & Optional Marketing Consent */}
              <div className="space-y-3 pt-2 border-t border-[#E5E7EB] dark:border-[#26313E] text-xs">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    required
                    checked={acceptedTerms}
                    onChange={(e) => setAcceptedTerms(e.target.checked)}
                    className="mt-0.5 accent-[#3B5BDB]"
                  />
                  <span className="text-[#475569] dark:text-[#94A3B8] leading-relaxed">
                    {isUr ? (
                      <>
                        میں{' '}
                        <Link to="/terms" target="_blank" className="font-semibold text-[#3B5BDB] hover:underline">
                          شرائط و ضوابط
                        </Link>{' '}
                        سے اتفاق کرتا/کرتی ہوں اور{' '}
                        <Link to="/privacy-policy" target="_blank" className="font-semibold text-[#3B5BDB] hover:underline">
                          پرائیویسی پالیسی
                        </Link>{' '}
                        کو تسلیم کرتا/کرتی ہوں۔ *
                      </>
                    ) : (
                      <>
                        I agree to the{' '}
                        <Link
                          to="/terms"
                          target="_blank"
                          className="font-semibold text-[#3B5BDB] hover:underline"
                        >
                          Terms &amp; Conditions
                        </Link>{' '}
                        and acknowledge the{' '}
                        <Link
                          to="/privacy-policy"
                          target="_blank"
                          className="font-semibold text-[#3B5BDB] hover:underline"
                        >
                          Privacy Policy
                        </Link>
                        . *
                      </>
                    )}
                  </span>
                </label>

                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={marketingConsent}
                    onChange={(e) => setMarketingConsent(e.target.checked)}
                    className="mt-0.5 accent-[#F06A28]"
                  />
                  <span className="text-[#64748B] dark:text-[#94A3B8] leading-relaxed">
                    {isUr
                      ? 'اختیاری: مجھے ای میل یا واٹس ایپ کے ذریعے نئی کلیکشنز اور خصوصی آفرز کی اطلاع دیں (کسی بھی وقت بند کیا جا سکتا ہے)۔'
                      : 'Optional: Send me new collection updates, restock alerts, and promotional offers via email or WhatsApp (unsubscribe anytime).'}
                  </span>
                </label>
              </div>

              <button
                type="submit"
                disabled={submitting || !acceptedTerms}
                className="w-full py-3 text-xs font-semibold rounded-full bg-[#3B5BDB] text-white hover:bg-[#2F4BC4] disabled:opacity-50 transition-colors"
              >
                {submitting
                  ? isUr
                    ? 'تصدیق اور آرڈر درج ہو رہا ہے...'
                    : 'Validating & Placing Order...'
                  : t('placeOrder')}
              </button>
            </div>

            <div className="p-5 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-2.5 text-xs text-[#475569] dark:text-[#94A3B8]">
              <p className="flex items-center gap-2">
                <Check className="w-3.5 h-3.5 text-[#3B5BDB]" />{' '}
                {isUr ? 'پاکستانی روپے (PKR) میں شفاف قیمت' : 'Fair price guarantee in PKR'}
              </p>
              <p className="flex items-center gap-2">
                <Check className="w-3.5 h-3.5 text-[#3B5BDB]" />{' '}
                {isUr ? '100% اصل نک زورا مصنوعات' : '100% authentic NikZorah products'}
              </p>
              <p className="flex items-center gap-2">
                <Check className="w-3.5 h-3.5 text-[#3B5BDB]" />{' '}
                {isUr ? 'ملک بھر میں تصدیق شدہ کیش آن ڈلیوری' : 'Verified nationwide Cash on Delivery'}
              </p>
              <Link to="/contact" className="block pt-1 text-[#3B5BDB] font-semibold hover:underline">
                {isUr ? 'مدد درکار ہے؟ واٹس ایپ 03065257564 پر رابطہ کریں' : 'Need help? Contact WhatsApp 03065257564'}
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
  const { language, t } = useApp();
  const isUr = language === 'ur';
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
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-sm">
        {isUr ? 'آرڈر کی تصدیق لوڈ ہو رہی ہے...' : 'Loading order confirmation...'}
      </div>
    );
  }

  if (!order) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="font-display text-3xl font-semibold">
          {isUr ? 'آرڈر ریکارڈ دستیاب نہیں ہے' : 'Order Record Unavailable'}
        </h1>
        <Link to="/account/orders" className="text-xs underline">
          {isUr ? 'میرے آرڈرز دیکھیں' : 'View My Orders'}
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
              <p className="text-xs uppercase tracking-widest text-[#F06A28] font-semibold">
                {isUr ? 'آرڈر کی تصدیق ہو گئی' : 'Order Confirmed'}
              </p>
              <h1 dir="ltr" className="font-display text-3xl font-semibold font-mono-tabular">
                {order.orderNumber}
              </h1>
            </div>
          </div>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E]"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>{isUr ? 'انوائس پرنٹ کریں' : 'Print Invoice'}</span>
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs py-4 border-y border-[#E5E7EB] dark:border-[#26313E]">
          <div>
            <p className="text-[#64748B]">{isUr ? 'اسٹیٹس' : 'Status'}</p>
            <p className="font-semibold">{order.orderStatus}</p>
          </div>
          <div>
            <p className="text-[#64748B]">{isUr ? 'ادائیگی' : 'Payment'}</p>
            <p className="font-semibold">{order.paymentMethod} ({order.paymentStatus})</p>
          </div>
          <div>
            <p className="text-[#64748B]">{isUr ? 'شہر' : 'City'}</p>
            <p className="font-semibold">{order.city}</p>
          </div>
          <div>
            <p className="text-[#64748B]">{isUr ? 'ایڈوانس ڈیلیوری ادائیگی' : 'Advance Delivery'}</p>
            <p dir="ltr" className="font-semibold font-mono-tabular inline-block">
              {t('pkr')} {(order.advanceDeliveryPayment ?? order.deliveryCharges ?? 0).toLocaleString()}
            </p>
          </div>
          <div>
            <p className="text-[#64748B]">{isUr ? 'بقیہ COD رقم' : 'Remaining COD'}</p>
            <p dir="ltr" className="font-semibold font-mono-tabular inline-block">
              {t('pkr')} {(order.remainingCodAmount ?? Math.max(0, order.total - (order.deliveryCharges || 0))).toLocaleString()}
            </p>
          </div>
          <div>
            <p className="text-[#64748B]">{t('total')}</p>
            <p dir="ltr" className="font-semibold font-mono-tabular inline-block">
              {t('pkr')} {order.total.toLocaleString()}
            </p>
          </div>
        </div>

        <div className="space-y-2 text-xs">
          {order.items.map((it, i) => (
            <div key={i} className="flex justify-between">
              <span>
                {isUr && it.nameUr ? it.nameUr : it.nameEn}
                {it.code ? (
                  <>
                    {' '}
                    (<span dir="ltr" className="font-mono-tabular">{it.code}</span>)
                  </>
                ) : null}{' '}
                × <span dir="ltr" className="font-mono-tabular">{it.quantity}</span>
              </span>
              <span dir="ltr" className="font-mono-tabular">
                {t('pkr')} {(it.unitPrice * it.quantity).toLocaleString()}
              </span>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap gap-3 pt-4">
          <Link
            to="/account/orders"
            className="px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white"
          >
            {isUr ? 'میرے آرڈرز دیکھیں' : 'View My Orders'}
          </Link>
          <Link
            to="/shop"
            className="px-5 py-2.5 text-xs font-semibold rounded-lg border border-[#E5E7EB] dark:border-[#26313E]"
          >
            {isUr ? 'خریداری جاری رکھیں' : 'Continue Shopping'}
          </Link>
        </div>
      </div>
    </div>
  );
};
