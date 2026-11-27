import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Copy,
  Package,
  Search,
  Truck,
  XCircle,
} from 'lucide-react';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { useApp } from '../contexts/AppContext';
import { db } from '../lib/firebase';
import type { OrderDoc } from '../types/nikzorah';

const SHIPMENT_STEPS = ['Pending', 'Confirmed', 'Processing', 'Shipped', 'Delivered'] as const;

function getShipmentStepIndex(status: string): number {
  if (status === 'Pending') return 0;
  if (status === 'Confirmed') return 1;
  if (status === 'Processing' || status === 'Packed') return 2;
  if (status === 'Dispatched' || status === 'Shipped' || status === 'Out for Delivery') return 3;
  if (status === 'Delivered') return 4;
  return -1;
}

export const TrackOrderForm: React.FC = () => {
  const { user, showToast } = useApp();
  const location = useLocation();

  const [orderIdInput, setOrderIdInput] = useState('');
  const [consignmentNumber, setConsignmentNumber] = useState('');
  const [matchedOrder, setMatchedOrder] = useState<OrderDoc | null>(null);
  const [tcsMessage, setTcsMessage] = useState<string | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);

  const performOrderLookup = async (rawOrderId: string, rawConsignment = consignmentNumber) => {
    const cleanId = rawOrderId.trim();
    const cleanCn = rawConsignment.trim();

    if (!cleanId && !cleanCn) {
      setLookupError('Please enter an order_id, order number, or TCS consignment number.');
      return;
    }

    setSearching(true);
    setMatchedOrder(null);
    setTcsMessage(null);
    setLookupError(null);

    try {
      if (cleanId) {
        if (!user) {
          setLookupError('Please sign in to your NikZorah account to query order status by order_id.');
        } else {
          let found: OrderDoc | null = null;

          if (/^[a-zA-Z0-9_-]{1,128}$/.test(cleanId)) {
            try {
              const snap = await getDoc(doc(db, 'orders', cleanId));
              if (snap.exists()) {
                found = { id: snap.id, ...(snap.data() as Omit<OrderDoc, 'id'>) };
              }
            } catch {
              // Document missing or restricted; continue to orderNumber lookup
            }
          }

          if (!found) {
            try {
              const numSnap = await getDocs(
                query(
                  collection(db, 'orders'),
                  where('userId', '==', user.uid),
                  where('orderNumber', '==', cleanId.toUpperCase())
                )
              );
              if (!numSnap.empty) {
                const d = numSnap.docs[0];
                found = { id: d.id, ...(d.data() as Omit<OrderDoc, 'id'>) };
              }
            } catch {
              // Ignore and handle via lookupError below
            }
          }

          if (found) {
            setMatchedOrder(found);
          } else {
            setLookupError(
              `No order found in your account for "${cleanId}". Verify your order_id and try again.`
            );
          }
        }
      }

      if (cleanCn) {
        const res = await fetch(`/api/tcs/track/${encodeURIComponent(cleanCn)}`);
        const data = (await res.json()) as { error?: string; message?: string };
        setTcsMessage(data.error || data.message || null);
      }
    } finally {
      setSearching(false);
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const paramId = params.get('order_id');
    if (paramId) {
      setOrderIdInput(paramId);
      if (user) {
        void performOrderLookup(paramId, '');
      }
    }
  }, [location.search, user]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void performOrderLookup(orderIdInput, consignmentNumber);
  };

  const activeStep = matchedOrder ? getShipmentStepIndex(matchedOrder.orderStatus) : -1;
  const isException = matchedOrder
    ? ['Cancelled', 'Returned', 'Refunded'].includes(matchedOrder.orderStatus)
    : false;
  const progressPct =
    activeStep >= 0 ? Math.round((activeStep / (SHIPMENT_STEPS.length - 1)) * 100) : 0;

  return (
    <div className="space-y-6">
      <form
        onSubmit={handleSubmit}
        className="p-6 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-4"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="track-order-id" className="text-xs font-medium block mb-1.5">
              Order ID (<span className="font-mono-tabular">order_id</span> or Order #)
            </label>
            <input
              id="track-order-id"
              type="text"
              value={orderIdInput}
              onChange={(e) => setOrderIdInput(e.target.value)}
              placeholder="Paste Firestore order_id or NZ-..."
              className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent font-mono-tabular focus:outline-none focus:border-[#F06A28]"
            />
          </div>
          <div>
            <label htmlFor="track-tcs-cn" className="text-xs font-medium block mb-1.5">
              TCS Consignment Number (optional)
            </label>
            <input
              id="track-tcs-cn"
              type="text"
              value={consignmentNumber}
              onChange={(e) => setConsignmentNumber(e.target.value)}
              placeholder="Enter TCS CN#"
              className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent font-mono-tabular focus:outline-none focus:border-[#F06A28]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="submit"
            disabled={searching}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white hover:bg-[#D9581A] disabled:opacity-50 transition-colors"
          >
            <Search className="w-4 h-4" />
            <span>{searching ? 'Checking Firestore...' : 'Track Order'}</span>
          </button>

          {user && (
            <Link
              to="/account/orders"
              className="text-xs font-medium text-[#64748B] dark:text-[#94A3B8] hover:text-[#F06A28] underline"
            >
              View All My Orders
            </Link>
          )}
        </div>
      </form>

      {!user && (
        <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="text-[#64748B] dark:text-[#94A3B8]">
            For customer privacy, querying private orders by <span className="font-mono-tabular">order_id</span> requires signing in.
          </span>
          <Link
            to={`/login?redirect=${encodeURIComponent(
              orderIdInput.trim()
                ? `/track-order?order_id=${orderIdInput.trim()}`
                : '/track-order'
            )}`}
            className="px-3.5 py-1.5 rounded-lg bg-[#1E242B] text-white font-semibold hover:bg-[#F06A28] transition-colors"
          >
            Sign In to Track
          </Link>
        </div>
      )}

      {lookupError && (
        <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900 flex items-center gap-2.5 text-xs text-red-700 dark:text-red-300">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{lookupError}</span>
        </div>
      )}

      {matchedOrder && (
        <div className="p-6 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="font-display text-2xl font-semibold font-mono-tabular text-[#1E242B] dark:text-white">
                  {matchedOrder.orderNumber}
                </h2>
                <span
                  className={`px-2.5 py-0.5 text-xs font-semibold rounded-md ${
                    isException
                      ? 'bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-300'
                      : matchedOrder.orderStatus === 'Delivered'
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                      : 'bg-[#FFF3EC] text-[#D9581A] dark:bg-[#F06A28]/20 dark:text-[#F59E0B]'
                  }`}
                >
                  {matchedOrder.orderStatus}
                </span>
              </div>
              <div className="flex items-center gap-2 text-xs text-[#64748B] dark:text-[#94A3B8] font-mono-tabular">
                <span>order_id: {matchedOrder.id}</span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(matchedOrder.id);
                    showToast('order_id copied.', 'info');
                  }}
                  aria-label="Copy order_id"
                  className="hover:text-[#F06A28]"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="text-end text-xs">
              <p className="font-mono-tabular font-bold text-sm text-[#1E242B] dark:text-white">
                PKR {matchedOrder.total.toLocaleString()}
              </p>
              <p className="text-[#64748B] dark:text-[#94A3B8]">
                {matchedOrder.paymentMethod} · {matchedOrder.paymentStatus}
              </p>
            </div>
          </div>

          {isException ? (
            <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900 flex items-center gap-2.5 text-xs text-red-700 dark:text-red-300">
              <XCircle className="w-4 h-4 shrink-0" />
              <span>
                Shipment status is <strong>{matchedOrder.orderStatus}</strong>.
                {matchedOrder.cancellationReason
                  ? ` Reason: ${matchedOrder.cancellationReason}`
                  : matchedOrder.returnReason
                  ? ` Reason: ${matchedOrder.returnReason}`
                  : ''}
              </span>
            </div>
          ) : (
            <div className="space-y-3 pt-1">
              <div className="h-1.5 w-full rounded-full bg-[#E5E7EB] dark:bg-[#26313E] overflow-hidden">
                <div
                  className="h-full bg-[#F06A28] transition-all duration-500"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <div className="grid grid-cols-5 gap-2">
                {SHIPMENT_STEPS.map((label, idx) => {
                  const done = activeStep >= idx;
                  const current = activeStep === idx;
                  return (
                    <div key={label} className="flex items-center gap-1.5">
                      <span
                        className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 ${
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
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-1">
            <div className="p-3 rounded-xl bg-[#F8F9FB] dark:bg-[#0F1419] border border-[#E5E7EB] dark:border-[#26313E] flex items-center gap-2.5">
              <Package className="w-4 h-4 text-[#F06A28] shrink-0" />
              <div>
                <p className="font-semibold text-[#1E242B] dark:text-white">Destination</p>
                <p className="text-[#64748B] dark:text-[#94A3B8]">
                  {matchedOrder.city} · {matchedOrder.items.length} item(s)
                </p>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#F8F9FB] dark:bg-[#0F1419] border border-[#E5E7EB] dark:border-[#26313E] flex items-center gap-2.5">
              <Truck className="w-4 h-4 text-[#3B5BDB] shrink-0" />
              <div>
                <p className="font-semibold text-[#1E242B] dark:text-white">
                  Courier: {matchedOrder.courier || 'NikZorah Standard Dispatch'}
                </p>
                <p className="font-mono-tabular text-[#64748B] dark:text-[#94A3B8]">
                  {matchedOrder.tcsConsignmentNumber
                    ? `CN #: ${matchedOrder.tcsConsignmentNumber}`
                    : 'Awaiting consignment scan'}
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-2.5 pt-2 border-t border-[#E5E7EB] dark:border-[#26313E]">
            <p className="text-xs font-semibold text-[#1E242B] dark:text-white flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-[#F06A28]" />
              <span>Shipment Timeline</span>
            </p>
            {matchedOrder.trackingHistory && matchedOrder.trackingHistory.length > 0 ? (
              <div className="space-y-2.5">
                {[...matchedOrder.trackingHistory].reverse().map((ev, i) => (
                  <div key={`${ev.timestamp}-${i}`} className="flex items-start gap-2.5 text-xs">
                    <CheckCircle2 className="w-4 h-4 text-[#F06A28] mt-0.5 shrink-0" />
                    <div>
                      <p className="font-semibold text-[#1E242B] dark:text-white">
                        {ev.status} — {ev.location}
                      </p>
                      <p className="text-[#64748B] dark:text-[#94A3B8]">
                        {ev.note} · {ev.timestamp}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                Current status is <strong>{matchedOrder.orderStatus}</strong>. Detailed courier checkpoints will appear here once dispatched.
              </p>
            )}
          </div>
        </div>
      )}

      {tcsMessage && (
        <div className="p-4 rounded-xl bg-[#F4F2EE] dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] text-xs">
          {tcsMessage}
        </div>
      )}
    </div>
  );
};
