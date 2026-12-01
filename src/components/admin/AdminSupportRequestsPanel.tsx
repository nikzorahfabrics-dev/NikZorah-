import React, { useState } from 'react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { AlertTriangle, RotateCcw, Ban, ExternalLink } from 'lucide-react';
import { db } from '../../lib/firebase';
import { useApp } from '../../contexts/AppContext';
import type {
  CancellationRequestDoc,
  ComplaintDoc,
  ReturnRequestDoc,
} from '../../types/nikzorah';

const cardCls =
  'rounded-2xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-5 space-y-3';
const inputCls =
  'px-3 py-1.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-white/10 bg-white dark:bg-[#0D1117] text-[#1E242B] dark:text-white';

export const AdminSupportRequestsPanel: React.FC<{
  complaints: ComplaintDoc[];
  returnRequests: ReturnRequestDoc[];
  cancellationRequests: CancellationRequestDoc[];
}> = ({ complaints, returnRequests, cancellationRequests }) => {
  const { showToast, language } = useApp();
  const isUr = language === 'ur';
  const [notes, setNotes] = useState<Record<string, string>>({});

  return (
    <div className="space-y-6">
      {/* Return & Refund Requests (with 24h Photo/Video Evidence) */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-[#1E242B] dark:text-white flex items-center gap-2">
            <RotateCcw className="w-4 h-4 text-[#F06A28]" />
            <span>
              {isUr ? 'واپسی اور ریفنڈ کی درخواستیں' : 'Return & Refund Requests'} (
              <span className="font-mono-tabular">{returnRequests.length}</span>)
            </span>
          </h3>
          <span className="text-[11px] text-[#64748B]">
            {isUr ? '24 گھنٹے نقصان/غلط آئٹم کی تصدیق' : '24-hour damaged/defective/wrong item verification'}
          </span>
        </div>

        {returnRequests.length === 0 ? (
          <div className={`${cardCls} text-xs text-[#64748B]`}>
            {isUr ? 'ابھی تک واپسی کی کوئی درخواست موصول نہیں ہوئی۔' : 'No return requests submitted yet.'}
          </div>
        ) : (
          <div className="space-y-3">
            {returnRequests.map((req) => (
              <div key={req.id} className={cardCls}>
                <div className="flex flex-wrap items-start justify-between gap-3 text-xs">
                  <div className="space-y-1">
                    <p className="font-mono-tabular font-semibold text-sm text-[#1E242B] dark:text-white">
                      {req.referenceNumber} · Order {req.orderNumber}
                    </p>
                    <p className="text-[#64748B]">
                      {req.customerName} · {req.phone} · Issue: <span className="capitalize font-medium">{req.issueType.replace('_', ' ')}</span>
                    </p>
                    <p className="text-[11px] text-[#64748B]">
                      24h Confirmed: {(req.within24HoursConfirmed ?? req.within48HoursConfirmed) ? 'Yes' : 'No'} · Unused Confirmed: {req.unusedConfirmed ? 'Yes' : 'No'}
                    </p>
                  </div>
                  <select
                    value={req.status}
                    onChange={async (e) => {
                      await updateDoc(doc(db, 'returnRequests', req.id), {
                        status: e.target.value,
                        updatedAt: serverTimestamp(),
                      });
                      showToast(`Return ${req.referenceNumber} updated.`, 'success');
                    }}
                    className={inputCls}
                  >
                    <option value="submitted">Submitted</option>
                    <option value="acknowledged">Acknowledged</option>
                    <option value="in_review">In Review</option>
                    <option value="approved">Approved</option>
                    <option value="rejected">Rejected</option>
                    <option value="refunded">Refunded (Bank Transfer)</option>
                  </select>
                </div>

                <p className="text-xs text-[#475569] dark:text-[#9CA3AF] leading-relaxed">
                  {req.complaintDetails}
                </p>

                {((req.photoUrls && req.photoUrls.length > 0) || (req.videoUrls && req.videoUrls.length > 0)) && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {(req.photoUrls || []).map((url, idx) => (
                      <a key={idx} href={url} target="_blank" rel="noopener noreferrer">
                        <img
                          src={url}
                          alt={`Return evidence ${idx + 1}`}
                          className="w-16 h-16 object-cover rounded-lg border border-[#E5E7EB] dark:border-white/10"
                        />
                      </a>
                    ))}
                    {(req.videoUrls || []).map((url, idx) => (
                      <a
                        key={idx}
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-lg border border-[#E5E7EB] dark:border-white/15 text-[#6366F1]"
                      >
                        <ExternalLink className="w-3 h-3" /> Video {idx + 1}
                      </a>
                    ))}
                  </div>
                )}

                <div className="flex gap-2">
                  <input
                    value={notes[req.id] ?? req.adminNote ?? ''}
                    onChange={(e) => setNotes({ ...notes, [req.id]: e.target.value })}
                    placeholder="Admin verification / refund note..."
                    className={`${inputCls} flex-1`}
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      await updateDoc(doc(db, 'returnRequests', req.id), {
                        adminNote: (notes[req.id] ?? req.adminNote ?? '').trim().slice(0, 1000),
                        updatedAt: serverTimestamp(),
                      });
                      showToast('Return note saved.', 'success');
                    }}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#6366F1] text-white"
                  >
                    Save Note
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Pre-Dispatch Cancellation Requests */}
      <section className="space-y-3">
        <h3 className="text-base font-semibold text-[#1E242B] dark:text-white flex items-center gap-2">
          <Ban className="w-4 h-4 text-red-500" />
          <span>
            {isUr ? 'آرڈر منسوخی کی درخواستیں' : 'Cancellation Requests'} (
            <span className="font-mono-tabular">{cancellationRequests.length}</span>)
          </span>
        </h3>
        {cancellationRequests.length === 0 ? (
          <div className={`${cardCls} text-xs text-[#64748B]`}>
            {isUr ? 'منسوخی کی کوئی درخواست ریکارڈ نہیں ہوئی۔' : 'No cancellation requests recorded.'}
          </div>
        ) : (
          <div className="space-y-3">
            {cancellationRequests.map((cx) => (
              <div key={cx.id} className={cardCls}>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <p className="font-mono-tabular font-semibold text-sm text-[#1E242B] dark:text-white">
                      {cx.referenceNumber} · Order {cx.orderNumber}
                    </p>
                    <p className="text-[#64748B]">
                      {cx.customerName} · {cx.phone}
                    </p>
                  </div>
                  <select
                    value={cx.status}
                    onChange={async (e) => {
                      await updateDoc(doc(db, 'cancellationRequests', cx.id), {
                        status: e.target.value,
                        updatedAt: serverTimestamp(),
                      });
                      showToast(`Cancellation ${cx.referenceNumber} updated.`, 'success');
                    }}
                    className={inputCls}
                  >
                    <option value="submitted">Submitted</option>
                    <option value="acknowledged">Acknowledged</option>
                    <option value="verified_cancelled">Verified &amp; Cancelled</option>
                    <option value="rejected_dispatched">Rejected (Already Dispatched)</option>
                  </select>
                </div>
                <p className="text-xs text-[#475569] dark:text-[#9CA3AF]">{cx.reason}</p>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Customer Complaints & Acknowledgement Inbox */}
      <section className="space-y-3">
        <h3 className="text-base font-semibold text-[#1E242B] dark:text-white flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-500" />
          <span>
            {isUr ? 'کسٹمر شکایات اور تصدیق نامے' : 'Customer Complaints & Acknowledgements'} (
            <span className="font-mono-tabular">{complaints.length}</span>)
          </span>
        </h3>
        {complaints.length === 0 ? (
          <div className={`${cardCls} text-xs text-[#64748B]`}>
            {isUr ? 'ابھی تک کوئی شکایت درج نہیں ہوئی۔' : 'No customer complaints logged yet.'}
          </div>
        ) : (
          <div className="space-y-3">
            {complaints.map((cp) => (
              <div key={cp.id} className={cardCls}>
                <div className="flex flex-wrap items-start justify-between gap-2 text-xs">
                  <div>
                    <p className="font-mono-tabular font-semibold text-sm text-[#1E242B] dark:text-white">
                      {cp.referenceNumber} — {cp.subject}
                    </p>
                    <p className="text-[#64748B]">
                      {cp.customerName} · {cp.phone}
                      {cp.orderNumber ? ` · Order ${cp.orderNumber}` : ''} · {cp.category.replace('_', ' ')}
                    </p>
                  </div>
                  <select
                    value={cp.status}
                    onChange={async (e) => {
                      await updateDoc(doc(db, 'complaints', cp.id), {
                        status: e.target.value,
                        updatedAt: serverTimestamp(),
                      });
                      showToast(`Complaint ${cp.referenceNumber} status updated.`, 'success');
                    }}
                    className={inputCls}
                  >
                    <option value="submitted">Submitted</option>
                    <option value="acknowledged">Acknowledged</option>
                    <option value="in_review">In Review</option>
                    <option value="resolved">Resolved</option>
                  </select>
                </div>
                <p className="text-xs text-[#475569] dark:text-[#9CA3AF]">{cp.details}</p>
                <div className="flex gap-2">
                  <input
                    value={notes[cp.id] ?? cp.acknowledgementNote ?? ''}
                    onChange={(e) => setNotes({ ...notes, [cp.id]: e.target.value })}
                    placeholder="Acknowledgement or resolution note shown to customer..."
                    className={`${inputCls} flex-1`}
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      await updateDoc(doc(db, 'complaints', cp.id), {
                        status: cp.status === 'submitted' ? 'acknowledged' : cp.status,
                        acknowledgementNote: (notes[cp.id] ?? cp.acknowledgementNote ?? '').trim().slice(0, 1000),
                        updatedAt: serverTimestamp(),
                      });
                      showToast('Acknowledgement note saved.', 'success');
                    }}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#6366F1] text-white"
                  >
                    Acknowledge &amp; Save
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
