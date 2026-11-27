import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, Share2, CheckCircle2, Clock } from 'lucide-react';
import { addDoc, collection, onSnapshot, query, serverTimestamp, where } from 'firebase/firestore';
import { useApp } from '../contexts/AppContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { ProductCard } from '../components/ProductCard';
import type { AccountApplicationDoc, OrderDoc } from '../types/nikzorah';

export const PartnerInfoPage: React.FC<{ type: 'wholesale' | 'reseller' }> = ({ type }) => {
  const { isApprovedWholesale, isApprovedReseller } = useApp();
  const isWholesale = type === 'wholesale';

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-14 space-y-10">
      <div className="p-8 sm:p-12 rounded-xl bg-[#0B3B2E] text-[#FAF8F3] space-y-4">
        <p className="text-xs uppercase tracking-widest text-[#DFC184]">
          {isWholesale ? 'NikZorah Trade Supply' : 'NikZorah Reseller Program'}
        </p>
        <h1 className="font-display text-4xl sm:text-5xl font-semibold">
          {isWholesale ? 'NikZorah Wholesale Portal' : 'Partner as a NikZorah Reseller'}
        </h1>
        <p className="text-sm text-[#FAF8F3]/85 max-w-2xl leading-relaxed">
          {isWholesale
            ? 'Direct boutique & textile wholesale rates with zero minimum order quantity. Accounts are verified by NikZorah staff prior to unlocking wholesale catalog rates.'
            : 'Access verified reseller pricing, suggested selling price references, and shareable referral links. Profits are calculated strictly from actual configured prices and verified orders.'}
        </p>
        <div className="flex flex-wrap gap-3 pt-2">
          {isWholesale ? (
            <Link
              to={isApprovedWholesale ? '/wholesale/dashboard' : '/wholesale/register'}
              className="px-6 py-2.5 text-xs font-medium rounded-md bg-[#DFC184] text-[#0A120F]"
            >
              {isApprovedWholesale ? 'Enter Wholesale Dashboard' : 'Apply for Wholesale Account'}
            </Link>
          ) : (
            <Link
              to={isApprovedReseller ? '/reseller/dashboard' : '/reseller/register'}
              className="px-6 py-2.5 text-xs font-medium rounded-md bg-[#DFC184] text-[#0A120F]"
            >
              {isApprovedReseller ? 'Enter Reseller Dashboard' : 'Apply as Reseller'}
            </Link>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {(isWholesale
          ? [
              { h: 'No Minimum Order', p: 'Order single suits or bulk cartons according to your boutique demand.' },
              { h: 'Verified Wholesale Rates', p: 'Separate wholesale pricing unlocked strictly after admin verification.' },
              { h: 'Nationwide Courier Dispatch', p: 'Tracked manual courier fulfillment and downloadable invoices in your portal.' },
            ]
          : [
              { h: 'Verified Reseller Pricing', p: 'Dedicated reseller rates and suggested selling price guides.' },
              { h: 'Shareable Links & Code', p: 'Share products directly with clients using your unique NikZorah code.' },
              { h: 'Transparent Tracking', p: 'Track real orders, margins, and payment records without inflated claims.' },
            ]
        ).map((card) => (
          <div key={card.h} className="p-6 rounded-xl bg-white dark:bg-[#111C18] border border-[#171717]/10 space-y-2">
            <h2 className="font-display text-xl font-semibold">{card.h}</h2>
            <p className="text-xs text-[#5C5852] dark:text-[#A6A196] leading-relaxed">{card.p}</p>
          </div>
        ))}
      </div>
    </div>
  );
};

export const PartnerRegisterPage: React.FC<{ type: 'wholesale' | 'reseller' }> = ({ type }) => {
  const { user, userAccount, showToast } = useApp();
  const [existingApps, setExistingApps] = useState<AccountApplicationDoc[]>([]);
  const [fullName, setFullName] = useState(userAccount?.displayName || '');
  const [businessName, setBusinessName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState(user?.email || '');
  const [city, setCity] = useState('');
  const [address, setAddress] = useState('');
  const [businessType, setBusinessType] = useState('');
  const [socialInfo, setSocialInfo] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!user) return;
    const unsub = onSnapshot(
      query(
        collection(db, 'accountApplications'),
        where('userId', '==', user.uid),
        where('applicationType', '==', type)
      ),
      (snap) => {
        setExistingApps(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AccountApplicationDoc, 'id'>) })));
      },
      () => {}
    );
    return () => unsub();
  }, [user, type]);

  if (!user) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="font-display text-3xl font-semibold">Sign In First</h1>
        <p className="text-sm text-[#5C5852]">Please sign in before submitting your {type} application.</p>
        <Link to={`/login?redirect=/${type}/register`} className="inline-block px-5 py-2.5 text-xs font-medium rounded-md bg-[#0B3B2E] text-[#FAF8F3]">
          Sign In / Register
        </Link>
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await addDoc(collection(db, 'accountApplications'), {
        userId: user.uid,
        applicationType: type,
        fullName: fullName.trim(),
        businessName: businessName.trim(),
        phone: phone.trim(),
        email: email.trim(),
        city: city.trim(),
        address: address.trim(),
        businessType: businessType.trim(),
        socialInfo: socialInfo.trim(),
        notes: notes.trim(),
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      showToast('Application submitted for NikZorah admin review.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'accountApplications');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 py-12 space-y-8">
      <h1 className="font-display text-3xl font-semibold capitalize">{type} Account Registration</h1>

      {existingApps.length > 0 && (
        <div className="p-4 rounded-xl bg-[#F3EFE6] dark:bg-[#111C18] border border-[#B8924A]/30 space-y-1 text-xs">
          <p className="font-semibold flex items-center gap-1.5">
            {existingApps[0].status === 'approved' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-700" />
            ) : (
              <Clock className="w-4 h-4 text-amber-600" />
            )}
            <span>Latest Application Status: {existingApps[0].status.toUpperCase()}</span>
          </p>
          {existingApps[0].reviewNote && <p>Note: {existingApps[0].reviewNote}</p>}
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="p-6 rounded-xl bg-white dark:bg-[#111C18] border border-[#171717]/10 space-y-4"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <input required value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Full Name *" className="px-3.5 py-2.5 text-sm rounded-md border border-[#171717]/15 dark:border-[#F4EFE6]/15 bg-transparent" />
          <input value={businessName} onChange={(e) => setBusinessName(e.target.value)} placeholder="Business / Boutique Name" className="px-3.5 py-2.5 text-sm rounded-md border border-[#171717]/15 dark:border-[#F4EFE6]/15 bg-transparent" />
          <input required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone / WhatsApp *" className="px-3.5 py-2.5 text-sm rounded-md border border-[#171717]/15 dark:border-[#F4EFE6]/15 bg-transparent" />
          <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email *" className="px-3.5 py-2.5 text-sm rounded-md border border-[#171717]/15 dark:border-[#F4EFE6]/15 bg-transparent" />
          <input required value={city} onChange={(e) => setCity(e.target.value)} placeholder="City *" className="px-3.5 py-2.5 text-sm rounded-md border border-[#171717]/15 dark:border-[#F4EFE6]/15 bg-transparent" />
          <input value={businessType} onChange={(e) => setBusinessType(e.target.value)} placeholder="Business Type (Boutique / Online)" className="px-3.5 py-2.5 text-sm rounded-md border border-[#171717]/15 dark:border-[#F4EFE6]/15 bg-transparent" />
        </div>
        <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Business Address" className="w-full px-3.5 py-2.5 text-sm rounded-md border border-[#171717]/15 dark:border-[#F4EFE6]/15 bg-transparent" />
        {type === 'reseller' && (
          <input value={socialInfo} onChange={(e) => setSocialInfo(e.target.value)} placeholder="Instagram / Facebook / WhatsApp Store Link (optional)" className="w-full px-3.5 py-2.5 text-sm rounded-md border border-[#171717]/15 dark:border-[#F4EFE6]/15 bg-transparent" />
        )}
        <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Additional business information" className="w-full px-3.5 py-2.5 text-sm rounded-md border border-[#171717]/15 dark:border-[#F4EFE6]/15 bg-transparent" />
        <button type="submit" disabled={busy} className="px-6 py-2.5 text-xs font-medium rounded-md bg-[#0B3B2E] text-[#FAF8F3] dark:bg-[#C5A059] dark:text-[#0A120F]">
          Submit Application
        </button>
      </form>
    </div>
  );
};

export const PartnerDashboardPage: React.FC<{ type: 'wholesale' | 'reseller' }> = ({ type }) => {
  const {
    user,
    userAccount,
    isApprovedWholesale,
    isApprovedReseller,
    products,
    tierPricing,
    showToast,
  } = useApp();
  const [orders, setOrders] = useState<OrderDoc[]>([]);

  const authorized = type === 'wholesale' ? isApprovedWholesale : isApprovedReseller;

  useEffect(() => {
    if (!user || !authorized) return;
    const unsub = onSnapshot(
      query(collection(db, 'orders'), where('userId', '==', user.uid)),
      (snap) => {
        setOrders(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<OrderDoc, 'id'>) })));
      },
      () => {}
    );
    return () => unsub();
  }, [user, authorized]);

  if (!authorized) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <ShieldCheck className="w-10 h-10 mx-auto text-[#B8924A]" />
        <h1 className="font-display text-3xl font-semibold capitalize">{type} Approval Required</h1>
        <p className="text-sm text-[#5C5852]">
          Only verified and admin-approved {type} accounts can view restricted {type} pricing.
        </p>
        <Link
          to={`/${type}/register`}
          className="inline-block px-5 py-2.5 text-xs font-medium rounded-md bg-[#0B3B2E] text-[#FAF8F3]"
        >
          Check / Submit {type} Application
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 space-y-10">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#171717]/10 pb-5">
        <div>
          <p className="text-xs uppercase tracking-widest text-[#B8924A]">Verified {type} Partner</p>
          <h1 className="font-display text-3xl font-semibold capitalize">{type} Portal</h1>
        </div>
        {type === 'reseller' && userAccount?.referralCode && (
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(`${window.location.origin}/shop?ref=${userAccount.referralCode}`);
              showToast('Reseller referral link copied.', 'success');
            }}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md bg-[#0B3B2E] text-[#FAF8F3]"
          >
            <Share2 className="w-4 h-4" />
            <span>Copy Referral Link ({userAccount.referralCode})</span>
          </button>
        )}
      </div>

      {type === 'reseller' && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="p-5 rounded-xl bg-white dark:bg-[#111C18] border border-[#171717]/10">
            <p className="text-xs text-[#5C5852]">Verified Reseller Orders</p>
            <p className="font-mono-tabular text-2xl font-semibold mt-1">{orders.length}</p>
          </div>
          <div className="p-5 rounded-xl bg-white dark:bg-[#111C18] border border-[#171717]/10">
            <p className="text-xs text-[#5C5852]">Delivered Sales Total</p>
            <p className="font-mono-tabular text-2xl font-semibold mt-1">
              PKR {orders.filter((o) => o.orderStatus === 'Delivered').reduce((s, o) => s + o.total, 0).toLocaleString()}
            </p>
          </div>
          <div className="p-5 rounded-xl bg-white dark:bg-[#111C18] border border-[#171717]/10">
            <p className="text-xs text-[#5C5852]">Estimated Margin Formula</p>
            <p className="text-xs mt-1 text-[#5C5852]">Suggested Selling Price − Configured Reseller Price</p>
          </div>
        </div>
      )}

      <div className="space-y-4">
        <h2 className="font-display text-2xl font-semibold capitalize">{type} Catalog</h2>
        {products.length === 0 ? (
          <p className="text-sm text-[#5C5852]">No published products in catalog yet.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {products.map((p) => {
              const tp = tierPricing[p.id];
              const resellerInfo = type === 'reseller' ? tp?.reseller : undefined;
              const estProfit =
                resellerInfo?.suggestedSellingPrice && resellerInfo.price
                  ? Math.max(0, resellerInfo.suggestedSellingPrice - resellerInfo.price)
                  : null;
              return (
                <div key={p.id} className="space-y-2">
                  <ProductCard product={p} />
                  {type === 'reseller' && estProfit !== null && (
                    <p className="text-xs font-mono-tabular text-[#0B3B2E] dark:text-[#C5A059] px-1">
                      Estimated Margin: PKR {estProfit.toLocaleString()}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
