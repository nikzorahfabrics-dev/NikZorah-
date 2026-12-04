import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Copy,
  FileWarning,
  Film,
  Image as ImageIcon,
  Loader2,
  Printer,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { useApp } from '../contexts/AppContext';
import { db, storage } from '../lib/firebase';
import { OFFICIAL_WHATSAPP_INTL, PUBLIC_SUPPORT_EMAIL } from '../../shared/businessPolicy';
import type {
  CancellationRequestDoc,
  ComplaintDoc,
  OrderDoc,
  ReturnRequestDoc,
} from '../types/nikzorah';

const PRE_DISPATCH_STATUSES = new Set(['Pending', 'Confirmed', 'Processing', 'Packed']);

function makeRef(prefix: string): string {
  return `NZ-${prefix}-${new Date().getFullYear().toString().slice(-2)}${Math.floor(100000 + Math.random() * 900000)}`;
}

async function compressPhotoFallback(file: File): Promise<string> {
  const maxDim = 900;
  let bitmap: ImageBitmap | null = null;
  let objectUrl = '';

  try {
    if (typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      } catch {
        bitmap = null;
      }
    }

    let source: CanvasImageSource;
    let natW = 0;
    let natH = 0;

    if (bitmap) {
      source = bitmap;
      natW = bitmap.width || 1;
      natH = bitmap.height || 1;
    } else {
      objectUrl = URL.createObjectURL(file);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Invalid image file'));
        el.src = objectUrl;
      });
      source = img;
      natW = img.naturalWidth || img.width || 1;
      natH = img.naturalHeight || img.height || 1;
    }

    const scale = Math.min(1, maxDim / Math.max(natW, natH));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(natW * scale));
    canvas.height = Math.max(1, Math.round(natH * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);

    const webp = canvas.toDataURL('image/webp', 0.8);
    if (webp.startsWith('data:image/webp')) return webp;
    return canvas.toDataURL('image/jpeg', 0.78);
  } finally {
    if (bitmap) bitmap.close();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

const inputCls =
  'w-full px-3.5 py-2.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] text-[#1E242B] dark:text-white focus:outline-none focus:border-[#F06A28]';

export const ReturnRefundRequestForm: React.FC<{ lang?: 'en' | 'ur' }> = ({ lang = 'en' }) => {
  const { user, userAccount, privateProfile, showToast } = useApp();
  const isUr = lang === 'ur';

  const [orderNumber, setOrderNumber] = useState('');
  const [customerName, setCustomerName] = useState(userAccount?.displayName || '');
  const [phone, setPhone] = useState(privateProfile?.phone || '');
  const [email, setEmail] = useState(privateProfile?.email || user?.email || '');
  const [issueType, setIssueType] = useState<'damaged' | 'defective' | 'wrong_item'>('damaged');
  const [complaintDetails, setComplaintDetails] = useState('');
  const [within24Hours, setWithin24Hours] = useState(false);
  const [unusedConfirmed, setUnusedConfirmed] = useState(false);

  const [photoUrls, setPhotoUrls] = useState<string[]>([]);
  const [videoUrls, setVideoUrls] = useState<string[]>([]);
  const [videoLinkInput, setVideoLinkInput] = useState('');
  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [receipt, setReceipt] = useState<ReturnRequestDoc | null>(null);
  const [myRequests, setMyRequests] = useState<ReturnRequestDoc[]>([]);

  useEffect(() => {
    if (userAccount?.displayName && !customerName) setCustomerName(userAccount.displayName);
    if (privateProfile?.phone && !phone) setPhone(privateProfile.phone);
    if ((privateProfile?.email || user?.email) && !email) {
      setEmail(privateProfile?.email || user?.email || '');
    }
  }, [userAccount, privateProfile, user]);

  useEffect(() => {
    if (!user?.uid) {
      setMyRequests([]);
      return;
    }
    const unsub = onSnapshot(
      query(collection(db, 'returnRequests'), where('userId', '==', user.uid)),
      (snap) => {
        setMyRequests(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ReturnRequestDoc, 'id'>) })));
      },
      () => {}
    );
    return () => unsub();
  }, [user?.uid]);

  const handlePhotoUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingPhotos(true);
    try {
      const added: string[] = [];
      for (const file of Array.from(files).slice(0, 6 - photoUrls.length)) {
        if (!file.type.startsWith('image/')) continue;
        let url = '';
        try {
          const safe = file.name.replace(/[^a-zA-Z0-9._-]+/g, '_');
          const storageRef = ref(storage, `return-evidence/photos/${Date.now()}_${safe}`);
          await uploadBytes(storageRef, file);
          url = await getDownloadURL(storageRef);
        } catch {
          url = await compressPhotoFallback(file).catch(() => '');
        }
        if (url) added.push(url);
      }
      if (added.length > 0) {
        setPhotoUrls((prev) => [...prev, ...added].slice(0, 6));
        showToast(`${added.length} product photo(s) attached.`, 'success');
      }
    } finally {
      setUploadingPhotos(false);
    }
  };

  const handleVideoUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingVideo(true);
    try {
      const added: string[] = [];
      for (const file of Array.from(files).slice(0, 2 - videoUrls.length)) {
        if (!file.type.startsWith('video/')) continue;
        try {
          const safe = file.name.replace(/[^a-zA-Z0-9._-]+/g, '_');
          const storageRef = ref(storage, `return-evidence/videos/${Date.now()}_${safe}`);
          await uploadBytes(storageRef, file);
          const url = await getDownloadURL(storageRef);
          added.push(url);
        } catch {
          showToast(
            'Direct video upload requires Firebase Storage activation; you can paste a video link or send the video on WhatsApp +92 306 5257564 with your Return Reference.',
            'info'
          );
        }
      }
      if (added.length > 0) {
        setVideoUrls((prev) => [...prev, ...added].slice(0, 2));
        showToast('Video evidence uploaded.', 'success');
      }
    } finally {
      setUploadingVideo(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (user && !user.emailVerified) {
      showToast('Please verify your email address before submitting under your account.', 'error');
      return;
    }
    if (!within24Hours || !unusedConfirmed) {
      showToast('Please confirm the 24-hour reporting window and unused/unwashed condition.', 'error');
      return;
    }
    if (complaintDetails.trim().length < 10) {
      showToast('Please provide at least 10 characters describing the issue.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const referenceNumber = makeRef('RET');
      const userId = user && user.emailVerified ? user.uid : 'guest';
      const payload = {
        referenceNumber,
        orderNumber: orderNumber.trim(),
        userId,
        customerName: customerName.trim(),
        phone: phone.trim(),
        email: email.trim(),
        issueType,
        complaintDetails: complaintDetails.trim(),
        unusedConfirmed,
        within24HoursConfirmed: within24Hours,
        photoUrls: photoUrls.slice(0, 6),
        videoUrls: videoUrls.slice(0, 2),
        status: 'submitted' as const,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      const refDoc = await addDoc(collection(db, 'returnRequests'), payload);
      setReceipt({
        id: refDoc.id,
        ...payload,
      });
      setOrderNumber('');
      setComplaintDetails('');
      setPhotoUrls([]);
      setVideoUrls([]);
      showToast(`Return request ${referenceNumber} submitted!`, 'success');
    } catch (err: any) {
      showToast(err?.message || 'Unable to submit return request right now.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div id="return-request-form" tabIndex={-1} className="scroll-mt-24 sm:scroll-mt-28 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] p-6 space-y-5 focus:outline-none">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E5E7EB] dark:border-[#26313E] pb-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#FFF7ED] dark:bg-[#F06A28]/15 text-[#F06A28] flex items-center justify-center shrink-0">
            <RotateCcw className="w-4 h-4" />
          </div>
          <div>
            <h2 className="font-display text-xl font-semibold text-[#1E242B] dark:text-white">
              {isUr ? 'ریٹرن اور ریفنڈ درخواست فارم' : 'Submit a Return & Refund Request'}
            </h2>
            <p className={`text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5 ${isUr ? 'font-urdu-policy' : ''}`} dir={isUr ? 'rtl' : 'ltr'}>
              {isUr
                ? 'صرف خراب، ناقص یا غلط ڈیلیور شدہ پروڈکٹ کی شکایت پارسل وصولی کے 24 گھنٹوں کے اندر درج کروائیں۔'
                : 'Report damaged, defective, or incorrectly delivered items within 24 hours of parcel receipt with clear photos and video.'}
            </p>
          </div>
        </div>
      </div>

      {receipt && (
        <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-emerald-800 dark:text-emerald-200">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{isUr ? 'ریٹرن درخواست موصول ہو گئی' : 'Return Request Acknowledged'}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(receipt.referenceNumber);
                  showToast(isUr ? 'ریفرنس نمبر کاپی ہو گیا۔' : 'Reference number copied.', 'success');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-emerald-300 dark:border-emerald-700 font-mono-tabular"
              >
                <Copy className="w-3 h-3" /> {receipt.referenceNumber}
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-700 text-white"
              >
                <Printer className="w-3 h-3" /> {isUr ? 'پرنٹ کریں' : 'Print'}
              </button>
            </div>
          </div>
          <p className="text-emerald-900 dark:text-emerald-100">
            {isUr ? (
              <>
                آرڈر <strong className="font-mono-tabular">{receipt.orderNumber}</strong> ریفرنس نمبر{' '}
                <strong className="font-mono-tabular">{receipt.referenceNumber}</strong> کے تحت درج کر لیا گیا ہے۔ ہماری ٹیم شواہد کا جائزہ لے کر آپ سے{' '}
                <span className="font-mono-tabular">{receipt.phone}</span> پر رابطہ کرے گی۔ منظوری کے بعد بینک ٹرانسفر کے ذریعے 3–5 کاروباری دنوں میں ریفنڈ کیا جائے گا۔
              </>
            ) : (
              <>
                Order <strong>{receipt.orderNumber}</strong> logged under Reference{' '}
                <strong className="font-mono-tabular">{receipt.referenceNumber}</strong>. Our verification team will review your evidence and contact you on{' '}
                <span className="font-mono-tabular">{receipt.phone}</span>. Approved COD refunds are processed by bank transfer within 3–5 working days after approval.
              </>
            )}
          </p>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label className="text-[11px] font-semibold text-[#64748B] block mb-1">
              {isUr ? 'آرڈر نمبر *' : 'Order Number *'}
            </label>
            <input
              type="text"
              required
              value={orderNumber}
              onChange={(e) => setOrderNumber(e.target.value)}
              placeholder="e.g. NZ-2026-123456"
              className={`${inputCls} font-mono-tabular`}
            />
          </div>
          <div>
            <label className="text-[11px] font-semibold text-[#64748B] block mb-1">
              {isUr ? 'واپسی کی وجہ (صرف اہل مسائل) *' : 'Return Reason (Eligible Issues Only) *'}
            </label>
            <select
              value={issueType}
              onChange={(e) => setIssueType(e.target.value as 'damaged' | 'defective' | 'wrong_item')}
              className={inputCls}
            >
              <option value="damaged">{isUr ? 'پروڈکٹ ٹوٹا یا خراب حالت میں موصول ہوا' : 'Product arrived damaged'}</option>
              <option value="defective">{isUr ? 'پروڈکٹ میں مینوفیکچرنگ نقص ہے' : 'Product has a manufacturing defect'}</option>
              <option value="wrong_item">{isUr ? 'غلط پروڈکٹ ڈیلیور ہو گیا' : 'Wrong product delivered'}</option>
            </select>
          </div>
          <div>
            <label className="text-[11px] font-semibold text-[#64748B] block mb-1">
              {isUr ? 'کسٹمر کا پورا نام *' : 'Customer Full Name *'}
            </label>
            <input
              type="text"
              required
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder={isUr ? 'پورا نام' : 'Full Name'}
              className={inputCls}
            />
          </div>
          <div>
            <label className="text-[11px] font-semibold text-[#64748B] block mb-1">
              {isUr ? 'رجسٹرڈ فون / واٹس ایپ *' : 'Registered Phone / WhatsApp *'}
            </label>
            <input
              type="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="0300..."
              className={`${inputCls} font-mono-tabular`}
            />
          </div>
        </div>

        <div>
          <label className="text-[11px] font-semibold text-[#64748B] block mb-1">
            {isUr ? 'ای میل پتہ (اختیاری)' : 'Email Address (Optional)'}
          </label>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@example.com"
            className={inputCls}
          />
        </div>

        <div>
          <label className="text-[11px] font-semibold text-[#64748B] block mb-1">
            {isUr ? 'شکایت اور مسئلے کی تفصیل *' : 'Complaint & Issue Details *'}
          </label>
          <textarea
            required
            rows={4}
            value={complaintDetails}
            onChange={(e) => setComplaintDetails(e.target.value)}
            placeholder={
              isUr
                ? 'نقصان، خامی یا غلط آئٹم اور پارسل پیکنگ کی حالت واضح الفاظ میں بیان کریں...'
                : 'Describe the exact damage, defect, or wrong item received and parcel packaging condition...'
            }
            className={inputCls}
          />
        </div>

        {/* Photo & Video Evidence Upload */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
          <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#0F1419] border border-[#E5E7EB] dark:border-[#26313E] space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold flex items-center gap-1.5">
                <ImageIcon className="w-4 h-4 text-[#F06A28]" />
                <span>
                  {isUr ? 'پروڈکٹ اور پیکنگ کی تصاویر' : 'Product & Packaging Photos'} (
                  <span className="font-mono-tabular">{photoUrls.length}/6</span>)
                </span>
              </span>
              {uploadingPhotos && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F06A28]" />}
            </div>
            <input
              type="file"
              accept="image/*"
              multiple
              disabled={uploadingPhotos || photoUrls.length >= 6}
              onChange={(e) => handlePhotoUpload(e.target.files)}
              className="block w-full text-[11px] text-[#64748B] file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-[#1E242B] file:text-white dark:file:bg-[#F06A28]"
            />
            {photoUrls.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {photoUrls.map((url, i) => (
                  <div key={i} className="relative w-14 h-14 rounded-lg overflow-hidden border border-[#E5E7EB]">
                    <img src={url} alt={`Evidence ${i + 1}`} className="w-full h-full object-cover" />
                    <button
                      type="button"
                      onClick={() => setPhotoUrls((prev) => prev.filter((_, idx) => idx !== i))}
                      aria-label="Remove photo"
                      className="absolute top-0.5 right-0.5 p-0.5 rounded bg-black/70 text-white"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#0F1419] border border-[#E5E7EB] dark:border-[#26313E] space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold flex items-center gap-1.5">
                <Film className="w-4 h-4 text-[#F06A28]" />
                <span>
                  {isUr ? 'ویڈیو شواہد' : 'Video Evidence'} (
                  <span className="font-mono-tabular">{videoUrls.length}/2</span>)
                </span>
              </span>
              {uploadingVideo && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F06A28]" />}
            </div>
            <input
              type="file"
              accept="video/*"
              disabled={uploadingVideo || videoUrls.length >= 2}
              onChange={(e) => handleVideoUpload(e.target.files)}
              className="block w-full text-[11px] text-[#64748B] file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-[#1E242B] file:text-white dark:file:bg-[#F06A28]"
            />
            <div className="flex gap-1.5">
              <input
                type="url"
                value={videoLinkInput}
                onChange={(e) => setVideoLinkInput(e.target.value)}
                placeholder={isUr ? 'یا ان باکسنگ ویڈیو کا لنک پیسٹ کریں (اختیاری)' : 'Or paste unboxing video link (optional)'}
                className="flex-1 px-2.5 py-1.5 text-[11px] rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#161D24]"
              />
              <button
                type="button"
                onClick={() => {
                  const clean = videoLinkInput.trim();
                  if (!clean || videoUrls.length >= 2) return;
                  setVideoUrls((prev) => [...prev, clean].slice(0, 2));
                  setVideoLinkInput('');
                }}
                className="px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border border-[#E5E7EB] dark:border-[#26313E]"
              >
                {isUr ? 'شامل کریں' : 'Add'}
              </button>
            </div>
            {videoUrls.length > 0 && (
              <ul className="space-y-1 text-[11px]">
                {videoUrls.map((v, i) => (
                  <li key={i} className="flex items-center justify-between gap-2 truncate">
                    <span className="truncate text-[#64748B]">{v}</span>
                    <button
                      type="button"
                      onClick={() => setVideoUrls((prev) => prev.filter((_, idx) => idx !== i))}
                      className="text-red-600 shrink-0"
                    >
                      {isUr ? 'ہٹائیں' : 'Remove'}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Confirmations */}
        <div className="space-y-2 text-xs pt-1">
          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              required
              checked={within24Hours}
              onChange={(e) => setWithin24Hours(e.target.checked)}
              className="mt-0.5 accent-[#F06A28]"
            />
            <span>
              {isUr
                ? 'میں تصدیق کرتا ہوں کہ پارسل وصول کرنے کے 24 گھنٹوں کے اندر شکایت درج کروا رہا ہوں۔'
                : 'I am reporting this issue within 24 hours of receiving the parcel.'}
            </span>
          </label>
          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              required
              checked={unusedConfirmed}
              onChange={(e) => setUnusedConfirmed(e.target.checked)}
              className="mt-0.5 accent-[#F06A28]"
            />
            <span>
              {isUr
                ? 'میں تصدیق کرتا ہوں کہ پروڈکٹ غیر استعمال شدہ، بغیر دھلی اور اصل حالت/ٹیگز کے ساتھ ہے۔'
                : 'I confirm the product is unused, unwashed, unstitched, and retains original tags/packaging where possible.'}
            </span>
          </label>
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="px-6 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] hover:bg-[#D9581A] text-white disabled:opacity-50 transition-colors"
        >
          {submitting
            ? isUr
              ? 'درخواست جمع ہو رہی ہے...'
              : 'Submitting Request...'
            : isUr
            ? 'ریٹرن اور ریفنڈ درخواست جمع کروائیں'
            : 'Submit Return & Refund Request'}
        </button>
      </form>

      {myRequests.length > 0 && (
        <div className="pt-4 border-t border-[#E5E7EB] dark:border-[#26313E] space-y-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
            Your Recent Return Requests
          </h3>
          {myRequests.map((req) => (
            <div
              key={req.id}
              className="p-3.5 rounded-xl bg-[#F8F9FB] dark:bg-[#0F1419] border border-[#E5E7EB] dark:border-[#26313E] flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <div>
                <p className="font-semibold font-mono-tabular">
                  {req.referenceNumber} · Order {req.orderNumber}
                </p>
                <p className="text-[#64748B] mt-0.5">{req.complaintDetails}</p>
                {req.adminNote && <p className="text-emerald-700 dark:text-emerald-300 mt-1">Staff Note: {req.adminNote}</p>}
              </div>
              <span className="px-2.5 py-1 rounded-md bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] capitalize font-semibold">
                {req.status.replace('_', ' ')}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const PreDispatchCancellationForm: React.FC<{ lang?: 'en' | 'ur' }> = ({ lang = 'en' }) => {
  const { user, userAccount, privateProfile, showToast } = useApp();
  const isUr = lang === 'ur';

  const [orders, setOrders] = useState<OrderDoc[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string>('');
  const [orderNumber, setOrderNumber] = useState('');
  const [customerName, setCustomerName] = useState(userAccount?.displayName || '');
  const [phone, setPhone] = useState(privateProfile?.phone || '');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [receipt, setReceipt] = useState<CancellationRequestDoc | null>(null);

  useEffect(() => {
    if (userAccount?.displayName && !customerName) setCustomerName(userAccount.displayName);
    if (privateProfile?.phone && !phone) setPhone(privateProfile.phone);
  }, [userAccount, privateProfile]);

  useEffect(() => {
    if (!user?.uid) {
      setOrders([]);
      return;
    }
    const unsub = onSnapshot(
      query(collection(db, 'orders'), where('userId', '==', user.uid)),
      (snap) => {
        setOrders(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<OrderDoc, 'id'>) })));
      },
      () => {}
    );
    return () => unsub();
  }, [user?.uid]);

  const handleSelectOrder = (ord: OrderDoc) => {
    if (!PRE_DISPATCH_STATUSES.has(ord.orderStatus)) {
      showToast(
        `Order ${ord.orderNumber} is already "${ord.orderStatus}". Orders cannot be cancelled via website after dispatch; please contact WhatsApp +92 306 5257564.`,
        'error'
      );
      return;
    }
    setSelectedOrderId(ord.id);
    setOrderNumber(ord.orderNumber);
    setCustomerName(ord.customerName || customerName);
    setPhone(ord.phone || phone);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (user && !user.emailVerified) {
      showToast('Please verify your email address before submitting under your account.', 'error');
      return;
    }
    if (reason.trim().length < 5) {
      showToast('Please enter a brief reason for your cancellation request.', 'error');
      return;
    }

    const matchedOrder =
      orders.find((o) => o.id === selectedOrderId) ||
      orders.find((o) => o.orderNumber.toLowerCase() === orderNumber.trim().toLowerCase());

    if (matchedOrder && !PRE_DISPATCH_STATUSES.has(matchedOrder.orderStatus)) {
      showToast(
        `Order ${matchedOrder.orderNumber} has status "${matchedOrder.orderStatus}" (already dispatched/closed) and cannot be cancelled via the website.`,
        'error'
      );
      return;
    }

    setSubmitting(true);
    try {
      const referenceNumber = makeRef('CXL');
      const userId = user && user.emailVerified ? user.uid : 'guest';
      const trimmedReason = reason.trim().slice(0, 400);

      if (matchedOrder && user && user.emailVerified && PRE_DISPATCH_STATUSES.has(matchedOrder.orderStatus)) {
        await updateDoc(doc(db, 'orders', matchedOrder.id), {
          cancellationRequested: true,
          cancellationReason: trimmedReason,
          updatedAt: serverTimestamp(),
        });
      }

      const payload = {
        referenceNumber,
        orderNumber: orderNumber.trim(),
        orderId: matchedOrder?.id || '',
        userId,
        customerName: customerName.trim(),
        phone: phone.trim(),
        reason: trimmedReason,
        status: 'submitted' as const,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      const created = await addDoc(collection(db, 'cancellationRequests'), payload);
      setReceipt({ id: created.id, ...payload });
      setReason('');
      setSelectedOrderId('');
      showToast(`Pre-dispatch cancellation request ${referenceNumber} submitted!`, 'success');
    } catch (err: any) {
      showToast(err?.message || 'Could not submit cancellation request.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div id="cancellation-request-form" tabIndex={-1} className="scroll-mt-24 sm:scroll-mt-28 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] p-6 space-y-5 focus:outline-none">
      <div className="flex items-start gap-3 border-b border-[#E5E7EB] dark:border-[#26313E] pb-4">
        <div className="w-9 h-9 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
          <Ban className="w-4 h-4" />
        </div>
        <div>
          <h2 className="font-display text-xl font-semibold text-[#1E242B] dark:text-white">
            {isUr ? 'ڈسپیچ سے پہلے آرڈر منسوخی کی درخواست' : 'Pre-Dispatch Cancellation Request'}
          </h2>
          <p className={`text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5 ${isUr ? 'font-urdu-policy' : ''}`} dir={isUr ? 'rtl' : 'ltr'}>
            {isUr
              ? 'صرف وہ آرڈرز ویب سائٹ سے منسوخ کرنے کی درخواست کی جا سکتی ہے جو ابھی ڈسپیچ نہیں ہوئے۔'
              : 'Orders can be requested for cancellation only before dispatch (Pending, Confirmed, Processing, or Packed). Dispatched parcels cannot be cancelled online.'}
          </p>
        </div>
      </div>

      {receipt && (
        <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 space-y-1.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-emerald-800 dark:text-emerald-200">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" /> Cancellation Request Logged
            </span>
            <span className="font-mono-tabular">{receipt.referenceNumber}</span>
          </div>
          <p className="text-emerald-900 dark:text-emerald-100">
            Request for Order <strong>{receipt.orderNumber}</strong> is submitted subject to verification of current dispatch status.
          </p>
        </div>
      )}

      {orders.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-[#1E242B] dark:text-white">
            Your Account Orders (Select an un-dispatched order):
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {orders.slice(0, 6).map((ord) => {
              const eligible = PRE_DISPATCH_STATUSES.has(ord.orderStatus) && !ord.cancellationRequested;
              const selected = selectedOrderId === ord.id;
              return (
                <button
                  key={ord.id}
                  type="button"
                  onClick={() => handleSelectOrder(ord)}
                  className={`text-start p-3 rounded-xl border text-xs transition-colors ${
                    selected
                      ? 'border-[#F06A28] bg-[#FFF7ED] dark:bg-[#F06A28]/15'
                      : eligible
                      ? 'border-[#E5E7EB] dark:border-[#26313E] hover:border-[#F06A28]'
                      : 'border-[#E5E7EB] dark:border-[#26313E] opacity-65'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-tabular font-semibold">{ord.orderNumber}</span>
                    <span
                      className={`text-[11px] font-semibold ${
                        ord.cancellationRequested
                          ? 'text-amber-600'
                          : eligible
                          ? 'text-emerald-600'
                          : 'text-red-600'
                      }`}
                    >
                      {ord.cancellationRequested
                        ? 'Requested'
                        : eligible
                        ? `${ord.orderStatus} (Eligible)`
                        : `${ord.orderStatus} (Not Eligible)`}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#64748B] mt-0.5 font-mono-tabular">
                    PKR {ord.total.toLocaleString()}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <div>
            <label className="text-[11px] font-semibold text-[#64748B] block mb-1">
              {isUr ? 'آرڈر نمبر *' : 'Order Number *'}
            </label>
            <input
              type="text"
              required
              value={orderNumber}
              onChange={(e) => setOrderNumber(e.target.value)}
              placeholder="NZ-2026-123456"
              className={`${inputCls} font-mono-tabular`}
            />
          </div>
          <div>
            <label className="text-[11px] font-semibold text-[#64748B] block mb-1">
              {isUr ? 'کسٹمر کا نام *' : 'Customer Name *'}
            </label>
            <input
              type="text"
              required
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder={isUr ? 'پورا نام' : 'Full Name'}
              className={inputCls}
            />
          </div>
          <div>
            <label className="text-[11px] font-semibold text-[#64748B] block mb-1">
              {isUr ? 'رجسٹرڈ فون نمبر *' : 'Registered Phone Number *'}
            </label>
            <input
              type="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="0300..."
              className={`${inputCls} font-mono-tabular`}
            />
          </div>
        </div>
        <div>
          <label className="text-[11px] font-semibold text-[#64748B] block mb-1">
            {isUr ? 'منسوخی کی تفصیل *' : 'Cancellation Request Details *'}
          </label>
          <textarea
            required
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={
              isUr
                ? 'براہ کرم ڈسپیچ سے پہلے آرڈر منسوخ کرنے کی وجہ تحریر کریں...'
                : 'Please state why you want to cancel your order before dispatch...'
            }
            className={inputCls}
          />
        </div>
        <button
          type="submit"
          disabled={submitting}
          className="px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#1E242B] dark:bg-[#F06A28] text-white hover:opacity-90 disabled:opacity-50"
        >
          {submitting
            ? isUr
              ? 'تصدیق اور جمع ہو رہا ہے...'
              : 'Verifying & Submitting...'
            : isUr
            ? 'منسوخی کی درخواست جمع کروائیں'
            : 'Submit Pre-Dispatch Cancellation Request'}
        </button>
      </form>
    </div>
  );
};

export const CustomerComplaintForm: React.FC<{ lang?: 'en' | 'ur' }> = ({ lang = 'en' }) => {
  const { user, userAccount, privateProfile, showToast } = useApp();
  const isUr = lang === 'ur';

  const [customerName, setCustomerName] = useState(userAccount?.displayName || '');
  const [phone, setPhone] = useState(privateProfile?.phone || '');
  const [email, setEmail] = useState(privateProfile?.email || user?.email || '');
  const [orderNumber, setOrderNumber] = useState('');
  const [category, setCategory] = useState<ComplaintDoc['category']>('general');
  const [subject, setSubject] = useState('');
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [acknowledgement, setAcknowledgement] = useState<ComplaintDoc | null>(null);
  const [myComplaints, setMyComplaints] = useState<ComplaintDoc[]>([]);

  useEffect(() => {
    if (userAccount?.displayName && !customerName) setCustomerName(userAccount.displayName);
    if (privateProfile?.phone && !phone) setPhone(privateProfile.phone);
    if ((privateProfile?.email || user?.email) && !email) {
      setEmail(privateProfile?.email || user?.email || '');
    }
  }, [userAccount, privateProfile, user]);

  useEffect(() => {
    if (!user?.uid) {
      setMyComplaints([]);
      return;
    }
    const unsub = onSnapshot(
      query(collection(db, 'complaints'), where('userId', '==', user.uid)),
      (snap) => {
        setMyComplaints(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ComplaintDoc, 'id'>) })));
      },
      () => {}
    );
    return () => unsub();
  }, [user?.uid]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (user && !user.emailVerified) {
      showToast('Please verify your email address before submitting under your account.', 'error');
      return;
    }
    if (details.trim().length < 10) {
      showToast('Please enter at least 10 characters explaining your complaint.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const referenceNumber = makeRef('CMP');
      const userId = user && user.emailVerified ? user.uid : 'guest';
      const payload = {
        referenceNumber,
        userId,
        customerName: customerName.trim(),
        phone: phone.trim(),
        email: email.trim(),
        orderNumber: orderNumber.trim(),
        category,
        subject: subject.trim(),
        details: details.trim(),
        status: 'submitted' as const,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      const created = await addDoc(collection(db, 'complaints'), payload);
      setAcknowledgement({ id: created.id, ...payload });
      setSubject('');
      setOrderNumber('');
      setDetails('');
      showToast(`Complaint registered with Reference ${referenceNumber}.`, 'success');
    } catch (err: any) {
      showToast(err?.message || 'Unable to submit complaint right now.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div id="customer-complaint-form" tabIndex={-1} className="scroll-mt-24 sm:scroll-mt-28 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] p-6 space-y-5 focus:outline-none">
      <div className="flex items-start gap-3 border-b border-[#E5E7EB] dark:border-[#26313E] pb-4">
        <div className="w-9 h-9 rounded-xl bg-[#EEF2FF] dark:bg-[#6366F1]/20 text-[#3B5BDB] dark:text-[#818CF8] flex items-center justify-center shrink-0">
          <FileWarning className="w-4 h-4" />
        </div>
        <div>
          <h2 className="font-display text-xl font-semibold text-[#1E242B] dark:text-white">
            {isUr ? 'کسٹمر شکایات اور تصدیقی نظام' : 'Customer Complaint & Acknowledgement System'}
          </h2>
          <p className={`text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5 ${isUr ? 'font-urdu-policy' : ''}`} dir={isUr ? 'rtl' : 'ltr'}>
            {isUr
              ? 'اپنی شکایت درج کروائیں اور فوری طور پر شکایت ریفرنس نمبر اور رسید حاصل کریں۔'
              : 'Submit delivery, quality, refund, privacy, or opt-out complaints and receive an immediate verified acknowledgement receipt.'}
          </p>
        </div>
      </div>

      {acknowledgement && (
        <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-800 dark:text-emerald-200">
              <CheckCircle2 className="w-4 h-4" /> Official Complaint Acknowledgement Receipt
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(acknowledgement.referenceNumber);
                  showToast('Complaint Reference ID copied.', 'success');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-emerald-300 dark:border-emerald-700 font-mono-tabular"
              >
                <Copy className="w-3 h-3" /> {acknowledgement.referenceNumber}
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-700 text-white"
              >
                <Printer className="w-3 h-3" /> Print Receipt
              </button>
            </div>
          </div>
          <p className="text-emerald-900 dark:text-emerald-100 leading-relaxed">
            Thank you, <strong>{acknowledgement.customerName}</strong>. Your complaint regarding{' '}
            <strong>{acknowledgement.subject}</strong> has been logged under Reference{' '}
            <strong className="font-mono-tabular">{acknowledgement.referenceNumber}</strong>. NikZorah Support (WhatsApp {OFFICIAL_WHATSAPP_INTL} · {PUBLIC_SUPPORT_EMAIL}) reviews all complaints promptly.
          </p>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <input
            type="text"
            required
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            placeholder={isUr ? 'آپ کا پورا نام *' : 'Your Full Name *'}
            className={inputCls}
          />
          <input
            type="tel"
            required
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder={isUr ? 'فون / واٹس ایپ (0300...) *' : 'Phone / WhatsApp (0300...) *'}
            className={`${inputCls} font-mono-tabular`}
          />
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={isUr ? 'ای میل پتہ (اختیاری)' : 'Email Address (optional)'}
            className={inputCls}
          />
          <input
            type="text"
            value={orderNumber}
            onChange={(e) => setOrderNumber(e.target.value)}
            placeholder={isUr ? 'آرڈر نمبر (اختیاری)' : 'Order Number (optional)'}
            className={`${inputCls} font-mono-tabular`}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as ComplaintDoc['category'])}
            className={inputCls}
          >
            <option value="general">{isUr ? 'عمومی سپورٹ / استفسار' : 'General Support / Inquiry'}</option>
            <option value="delivery">{isUr ? 'ڈیلیوری / ٹریکنگ کا مسئلہ' : 'TCS Delivery / Tracking Issue'}</option>
            <option value="product_quality">{isUr ? 'خراب یا ناقص آئٹم' : 'Damaged / Defective Item'}</option>
            <option value="wrong_item">{isUr ? 'غلط پروڈکٹ موصول ہوا' : 'Wrong Product Delivered'}</option>
            <option value="refund">{isUr ? 'ریفنڈ / ادائیگی کا سوال' : 'Refund / Payment Query'}</option>
            <option value="privacy">{isUr ? 'پرائیویسی / پروموشنل آپٹ آؤٹ' : 'Privacy / Promotional Opt-out'}</option>
          </select>
          <input
            type="text"
            required
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder={isUr ? 'شکایت کا عنوان *' : 'Complaint Subject *'}
            className={`${inputCls} sm:col-span-2`}
          />
        </div>

        <textarea
          required
          rows={4}
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          placeholder={
            isUr
              ? 'اپنی شکایت یا درخواست کی مکمل تفصیل درج کریں (کم از کم 10 حروف)...'
              : 'Explain your complaint or request in detail (minimum 10 characters)...'
          }
          className={inputCls}
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[11px] text-[#64748B] flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 text-[#F06A28]" />
            <span>
              {isUr
                ? 'درج کرنے پر فوری شکایت ریفرنس نمبر اور رسید جاری ہو جائے گی۔'
                : 'Immediate Complaint Reference ID & acknowledgement generated upon submission.'}
            </span>
          </p>
          <button
            type="submit"
            disabled={submitting}
            className="px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#3B5BDB] hover:bg-[#2F4BC4] text-white disabled:opacity-50"
          >
            {submitting ? (isUr ? 'درج ہو رہا ہے...' : 'Registering...') : isUr ? 'شکایت درج کروائیں' : 'Submit Complaint'}
          </button>
        </div>
      </form>

      {myComplaints.length > 0 && (
        <div className="pt-4 border-t border-[#E5E7EB] dark:border-[#26313E] space-y-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
            Your Complaint Acknowledgements
          </h3>
          {myComplaints.map((c) => (
            <div
              key={c.id}
              className="p-3.5 rounded-xl bg-[#F8F9FB] dark:bg-[#0F1419] border border-[#E5E7EB] dark:border-[#26313E] flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <div>
                <p className="font-semibold">
                  <span className="font-mono-tabular text-[#F06A28]">{c.referenceNumber}</span> · {c.subject}
                </p>
                <p className="text-[#64748B] mt-0.5">{c.details}</p>
                {c.acknowledgementNote && (
                  <p className="text-emerald-700 dark:text-emerald-300 mt-1">
                    Acknowledgement: {c.acknowledgementNote}
                  </p>
                )}
              </div>
              <span className="px-2.5 py-1 rounded-md bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] capitalize font-semibold">
                {c.status.replace('_', ' ')}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
