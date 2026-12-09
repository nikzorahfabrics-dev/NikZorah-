import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Crown,
  History,
  Lock,
  RefreshCw,
  Shield,
  Trash2,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import { apiFetch } from '../../lib/apiClient';
import { useApp } from '../../contexts/AppContext';
import { AdminReauthModal } from './AdminReauthModal';
import {
  MAX_ADMINS,
  MAX_SECONDARY_ADMINS,
  PRIMARY_ADMIN_EMAIL,
  isValidAsciiEmail,
} from '../../../shared/businessPolicy';

interface AdminSlotSummary {
  slot: number;
  role: 'main_admin' | 'secondary_admin';
  email: string | null;
  status: 'active' | 'empty';
  immutable: boolean;
}

interface AdminAccessRequestItem {
  id: string;
  candidateEmail: string;
  requestedByEmail: string;
  requestedByUid: string;
  note: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  decidedByEmail?: string;
  decidedByUid?: string;
  decidedAt?: string;
  decisionNote?: string;
}

interface AdminAuditLogItem {
  id: string;
  action: string;
  actorEmail: string;
  actorUid: string;
  targetEmail?: string;
  summary: string;
  createdAt: string;
}

interface AdminTeamResponse {
  success: boolean;
  maxAdmins: number;
  maxSecondaryAdmins: number;
  activeAdminsCount: number;
  remainingSecondarySlots: number;
  callerIsMainAdmin: boolean;
  callerRole: 'main_admin' | 'secondary_admin';
  slots: AdminSlotSummary[];
  secondaryAdminEmails: string[];
  envSecondaryEmailsConfigured?: string[];
  unsyncedEnvAdmins?: string[];
  requests: AdminAccessRequestItem[];
  auditLogs: AdminAuditLogItem[];
  error?: string;
}

interface AdminTeamPanelProps {
  onTeamUpdated?: () => void;
}

function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return new Date(parsed).toLocaleString();
}

export const AdminTeamPanel: React.FC<AdminTeamPanelProps> = ({ onTeamUpdated }) => {
  const { user, language, showToast } = useApp();
  const isUr = language === 'ur';

  const [loading, setLoading] = useState(true);
  const [submittingRequest, setSubmittingRequest] = useState(false);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [teamData, setTeamData] = useState<AdminTeamResponse | null>(null);

  const [candidateEmail, setCandidateEmail] = useState('');
  const [requestNote, setRequestNote] = useState('');
  const [pendingRemoveEmail, setPendingRemoveEmail] = useState<string | null>(null);

  const fetchTeam = useCallback(async () => {
    const activeUser = auth.currentUser || user;
    if (!activeUser) return;
    setLoading(true);
    setErrorBanner(null);
    try {
      const token = await activeUser.getIdToken();
      const resp = await apiFetch('/api/admin/team', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        cache: 'no-store',
      });
      const json = (await resp.json().catch(() => ({}))) as AdminTeamResponse;
      if (!resp.ok || !json.success) {
        setErrorBanner(json.error || 'Unable to load Admin Team configuration.');
        return;
      }
      setTeamData(json);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to load Admin Team data.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void fetchTeam();
  }, [fetchTeam]);

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    const activeUser = auth.currentUser || user;
    if (!activeUser) return;

    const trimmedEmail = candidateEmail.trim().toLowerCase();
    if (!isValidAsciiEmail(trimmedEmail)) {
      showToast(
        isUr ? 'براہ کرم درست انگریزی (ASCII) ای میل ایڈریس درج کریں۔' : 'Please enter a valid ASCII email address.',
        'error'
      );
      return;
    }

    setSubmittingRequest(true);
    setErrorBanner(null);
    try {
      const token = await activeUser.getIdToken(true);
      const resp = await apiFetch('/api/admin/team/requests', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          candidateEmail: trimmedEmail,
          note: requestNote.trim(),
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        success?: boolean;
        error?: string;
        code?: string;
      };
      if (!resp.ok || !json.success) {
        const msg = json.error || 'Unable to submit Admin access request.';
        setErrorBanner(msg);
        showToast(msg, 'error');
        return;
      }

      setCandidateEmail('');
      setRequestNote('');
      showToast(
        isUr
          ? 'ایڈمن رسائی کی درخواست جمع ہو گئی۔ منظوری صرف مین ایڈمن دے سکتے ہیں۔'
          : 'Admin access request submitted. Awaiting Main Admin approval.',
        'success'
      );
      await fetchTeam();
      onTeamUpdated?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error submitting request.';
      setErrorBanner(msg);
      showToast(msg, 'error');
    } finally {
      setSubmittingRequest(false);
    }
  };

  const handleDecision = async (requestId: string, decision: 'approved' | 'rejected') => {
    const activeUser = auth.currentUser || user;
    if (!activeUser) return;

    setBusyActionId(requestId);
    setErrorBanner(null);
    try {
      const token = await activeUser.getIdToken(true);
      const resp = await apiFetch(`/api/admin/team/requests/${encodeURIComponent(requestId)}/decision`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ decision }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        success?: boolean;
        error?: string;
      };
      if (!resp.ok || !json.success) {
        const msg = json.error || `Unable to mark request as ${decision}.`;
        setErrorBanner(msg);
        showToast(msg, 'error');
        return;
      }

      showToast(
        decision === 'approved'
          ? isUr
            ? 'سیکنڈری ایڈمن منظور کر لیا گیا۔'
            : 'Secondary Admin approved and activated.'
          : isUr
          ? 'ایڈمن رسائی کی درخواست مسترد کر دی گئی۔'
          : 'Admin access request rejected.',
        'success'
      );
      await fetchTeam();
      onTeamUpdated?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to apply decision.';
      setErrorBanner(msg);
      showToast(msg, 'error');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleRemoveSecondary = async (email: string) => {
    const activeUser = auth.currentUser || user;
    if (!activeUser) return;

    setBusyActionId(`remove:${email}`);
    setErrorBanner(null);
    try {
      const token = await activeUser.getIdToken(true);
      const resp = await apiFetch('/api/admin/team/members/remove', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ email, action: 'remove' }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        success?: boolean;
        error?: string;
      };
      if (!resp.ok || !json.success) {
        const msg = json.error || 'Unable to remove Secondary Admin.';
        setErrorBanner(msg);
        showToast(msg, 'error');
        return;
      }

      showToast(
        isUr
          ? `سیکنڈری ایڈمن (${email}) ہٹا دیا گیا۔`
          : `Secondary Admin (${email}) removed cleanly.`,
        'success'
      );
      await fetchTeam();
      onTeamUpdated?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to remove Secondary Admin.';
      setErrorBanner(msg);
      showToast(msg, 'error');
    } finally {
      setBusyActionId(null);
    }
  };

  const activeCount = teamData?.activeAdminsCount ?? 1;
  const maxAdmins = teamData?.maxAdmins ?? MAX_ADMINS;
  const secondaryCount = Math.max(0, activeCount - 1);
  const callerIsMainAdmin = Boolean(teamData?.callerIsMainAdmin);
  const allSlotsFull = activeCount >= maxAdmins;

  const slots: AdminSlotSummary[] = teamData?.slots ?? [
    { slot: 1, role: 'main_admin', email: PRIMARY_ADMIN_EMAIL, status: 'active', immutable: true },
    { slot: 2, role: 'secondary_admin', email: null, status: 'empty', immutable: false },
    { slot: 3, role: 'secondary_admin', email: null, status: 'empty', immutable: false },
    { slot: 4, role: 'secondary_admin', email: null, status: 'empty', immutable: false },
  ];

  const requests = teamData?.requests ?? [];
  const pendingRequests = requests.filter((r) => r.status === 'pending');
  const resolvedRequests = requests.filter((r) => r.status !== 'pending');
  const auditLogs = teamData?.auditLogs ?? [];

  return (
    <div className="space-y-6">
      {/* Header & Summary */}
      <div className="rounded-2xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#6366F1]">
              <Shield className="w-4 h-4" />
              <span>{isUr ? 'چار ایڈمن سیکیورٹی آرکیٹیکچر' : 'Four-Admin Governance & Slot Cap'}</span>
            </div>
            <h2 className="text-lg font-semibold text-[#1E242B] dark:text-white">
              {isUr ? 'ایڈمن ٹیم اور رسائی کنٹرول (زیادہ سے زیادہ 4)' : 'Admin Team Management (Max 4 Admins)'}
            </h2>
            <p className="text-xs text-[#64748B] max-w-2xl">
              {isUr
                ? 'سلاٹ 1 ناقابلِ تبدیلی مین ایڈمن کے لیے مختص ہے، جبکہ سلاٹس 2 تا 4 تک زیادہ سے زیادہ 3 سیکنڈری ایڈمنز منظور کیے جا سکتے ہیں۔ سیکنڈری ایڈمنز کی منظوری یا برطرفی صرف مین ایڈمن کر سکتے ہیں۔'
                : 'Slot 1 is permanently reserved for the immutable Main Admin. Up to 3 Secondary Admins (Slots 2–4) can be approved exclusively by the Main Admin. A 5th Admin cannot be added.'}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void fetchTeam()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-[#E5E7EB] dark:border-white/15 hover:bg-[#F8F9FB] dark:hover:bg-[#0D1117] disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{isUr ? 'ریفریش' : 'Refresh'}</span>
          </button>
        </div>

        {/* Stat Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-4 rounded-xl border border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#0D1117]">
            <p className="text-[#64748B]">{isUr ? 'فعال ایڈمنز' : 'Active Admin Slots'}</p>
            <p className="text-lg font-semibold font-mono-tabular text-[#1E242B] dark:text-white mt-0.5">
              {activeCount} / {maxAdmins}
            </p>
          </div>
          <div className="p-4 rounded-xl border border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#0D1117]">
            <p className="text-[#64748B]">{isUr ? 'سیکنڈری سلاٹس' : 'Secondary Slots Filled'}</p>
            <p className="text-lg font-semibold font-mono-tabular text-[#1E242B] dark:text-white mt-0.5">
              {secondaryCount} / {MAX_SECONDARY_ADMINS}
            </p>
          </div>
          <div className="p-4 rounded-xl border border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#0D1117]">
            <p className="text-[#64748B]">{isUr ? 'آپ کا اختیار' : 'Your Session Authority'}</p>
            <p className="text-sm font-semibold text-[#1E242B] dark:text-white mt-1 flex items-center gap-1.5">
              {callerIsMainAdmin ? (
                <>
                  <Crown className="w-4 h-4 text-amber-500" />
                  <span>{isUr ? 'مین ایڈمن (مکمل گورننس)' : 'Main Admin (Full Governance)'}</span>
                </>
              ) : (
                <>
                  <Users className="w-4 h-4 text-[#6366F1]" />
                  <span>{isUr ? 'سیکنڈری ایڈمن (آپریشنل)' : 'Secondary Admin (Operational)'}</span>
                </>
              )}
            </p>
          </div>
        </div>

        {errorBanner && (
          <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorBanner}</span>
          </div>
        )}

        {/* 4 Slots Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 text-xs">
          {slots.map((slot) => {
            const isMain = slot.role === 'main_admin';
            const isEmpty = slot.status === 'empty' || !slot.email;
            return (
              <div
                key={slot.slot}
                className={`p-4 rounded-xl border flex flex-col justify-between gap-3 ${
                  isMain
                    ? 'border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/20'
                    : isEmpty
                    ? 'border-dashed border-[#CBD5E1] dark:border-white/15 bg-[#F8F9FB]/60 dark:bg-[#0D1117]/60'
                    : 'border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#0D1117]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono-tabular text-[11px] font-semibold px-2 py-0.5 rounded-md bg-black/5 dark:bg-white/10 text-[#1E242B] dark:text-white">
                        Slot {slot.slot}
                      </span>
                      {isMain ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200">
                          <Lock className="w-3 h-3" />
                          {isUr ? 'مین ایڈمن · ناقابلِ تبدیلی' : 'Main Admin · Immutable'}
                        </span>
                      ) : isEmpty ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-200/70 text-slate-600 dark:bg-white/10 dark:text-slate-300">
                          {isUr ? 'خالی / غیر ترتیب شدہ' : 'Empty / Unconfigured'}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#EEF2FF] text-[#4338CA] dark:bg-[#6366F1]/20 dark:text-[#A5B4FC]">
                          <CheckCircle2 className="w-3 h-3" />
                          {isUr ? 'سیکنڈری ایڈمن (فعال)' : 'Secondary Admin · Active'}
                        </span>
                      )}
                    </div>

                    <p
                      dir="ltr"
                      className={`font-mono-tabular text-sm break-all ${
                        isEmpty
                          ? 'text-[#94A3B8] italic'
                          : 'font-semibold text-[#1E242B] dark:text-white'
                      }`}
                    >
                      {slot.email || (isUr ? 'کوئی سیکنڈری ایڈمن مقرر نہیں' : 'No secondary admin assigned')}
                    </p>
                  </div>

                  {!isMain && !isEmpty && slot.email && callerIsMainAdmin && (
                    <button
                      type="button"
                      disabled={busyActionId === `remove:${slot.email}`}
                      onClick={() => setPendingRemoveEmail(slot.email!)}
                      className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50"
                      title="Remove Secondary Admin"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{isUr ? 'ہٹائیں' : 'Remove'}</span>
                    </button>
                  )}
                </div>

                <p className="text-[11px] text-[#64748B]">
                  {isMain
                    ? isUr
                      ? 'مستقل بنیادی مالک — ہٹایا یا کم نہیں کیا جا سکتا۔ مکمل اسٹور و ٹیم کنٹرول۔'
                      : 'Permanent primary owner — cannot be removed, downgraded, or overridden.'
                    : isEmpty
                    ? isUr
                      ? 'صرف مین ایڈمن کی منظوری کے بعد فعال ہوگا۔'
                      : 'Available secondary slot. Activation requires Main Admin approval.'
                    : isUr
                    ? 'کیٹلاگ، آرڈرز، انوینٹری، سپورٹ، مارکیٹنگ اور فنانس کے برابر آپریشنل اختیارات۔'
                    : 'Equal operational store permissions across catalog, orders, inventory, support & finance.'}
                </p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Submit Access Request */}
      <div className="rounded-2xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-[#1E242B] dark:text-white flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#6366F1]" />
              <span>{isUr ? 'نئے سیکنڈری ایڈمن کی درخواست' : 'Request Secondary Admin Access'}</span>
            </h3>
            <p className="text-xs text-[#64748B] mt-0.5">
              {callerIsMainAdmin
                ? isUr
                  ? 'درخواست جمع کرانے کے بعد آپ نیچے سے فوراً منظوری دے سکتے ہیں۔ زیادہ سے زیادہ 3 سیکنڈری ایڈمنز ممکن ہیں۔'
                  : 'Submit a candidate email and approve it below. Total Admins are strictly capped at 4.'
                : isUr
                ? 'آپ درخواست جمع کرا سکتے ہیں، لیکن حتمی منظوری صرف مین ایڈمن دے سکتے ہیں۔'
                : 'You may submit a candidate email for review. Only the Main Admin can approve or reject.'}
            </p>
          </div>
          {allSlotsFull && (
            <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
              4 / 4 Full
            </span>
          )}
        </div>

        <form onSubmit={handleSubmitRequest} className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <input
            type="email"
            required
            dir="ltr"
            disabled={allSlotsFull || submittingRequest}
            value={candidateEmail}
            onChange={(e) => setCandidateEmail(e.target.value)}
            placeholder="name@example.com"
            className="px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-white/10 bg-white dark:bg-[#0D1117] text-[#1E242B] dark:text-white focus:outline-none focus:border-[#6366F1] disabled:opacity-50"
          />
          <input
            type="text"
            disabled={allSlotsFull || submittingRequest}
            value={requestNote}
            onChange={(e) => setRequestNote(e.target.value)}
            maxLength={300}
            placeholder={isUr ? 'مختصر وجہ / نوٹ (اختیاری)' : 'Reason / role note (optional)'}
            className="px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-white/10 bg-white dark:bg-[#0D1117] text-[#1E242B] dark:text-white focus:outline-none focus:border-[#6366F1] disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={allSlotsFull || submittingRequest}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#6366F1] hover:bg-[#4F46E5] text-white transition-colors disabled:opacity-50"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>
              {allSlotsFull
                ? isUr
                  ? '4/4 ایڈمن سلاٹس مکمل'
                  : 'Max 4 Admins Reached'
                : submittingRequest
                ? isUr
                  ? 'جمع ہو رہا ہے...'
                  : 'Submitting...'
                : isUr
                ? 'درخواست جمع کرائیں'
                : 'Submit Access Request'}
            </span>
          </button>
        </form>
      </div>

      {/* Pending & Recent Requests */}
      <div className="rounded-2xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-[#1E242B] dark:text-white flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#6366F1]" />
            <span>
              {isUr ? 'زیرِ التواء اور حالیہ درخواستیں' : 'Admin Access Requests'} ({pendingRequests.length}{' '}
              {isUr ? 'زیرِ التواء' : 'pending'})
            </span>
          </h3>
          {!callerIsMainAdmin && (
            <span className="text-[11px] text-[#64748B]">
              {isUr ? 'منظوری صرف مین ایڈمن کے لیے مختص ہے' : 'Approvals restricted to Main Admin'}
            </span>
          )}
        </div>

        {requests.length === 0 ? (
          <p className="text-xs text-[#64748B] py-2">
            {isUr ? 'ابھی تک کوئی ایڈمن رسائی درخواست موجود نہیں۔' : 'No admin access requests submitted yet.'}
          </p>
        ) : (
          <div className="space-y-2.5 text-xs">
            {[...pendingRequests, ...resolvedRequests.slice(0, 10)].map((req) => (
              <div
                key={req.id}
                className="p-3.5 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span dir="ltr" className="font-mono-tabular font-semibold text-[#1E242B] dark:text-white">
                      {req.candidateEmail}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                        req.status === 'pending'
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                          : req.status === 'approved'
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                          : 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                      }`}
                    >
                      {req.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#64748B]">
                    Requested by <span className="font-mono-tabular">{req.requestedByEmail}</span> ·{' '}
                    {formatDateTime(req.createdAt)}
                    {req.note ? ` · "${req.note}"` : ''}
                  </p>
                  {req.decidedByEmail && (
                    <p className="text-[11px] text-[#64748B]">
                      Decided by <span className="font-mono-tabular">{req.decidedByEmail}</span> ·{' '}
                      {formatDateTime(req.decidedAt)}
                    </p>
                  )}
                </div>

                {req.status === 'pending' && (
                  <div className="flex items-center gap-2 shrink-0">
                    {callerIsMainAdmin ? (
                      <>
                        <button
                          type="button"
                          disabled={busyActionId === req.id || allSlotsFull}
                          onClick={() => void handleDecision(req.id, 'approved')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{isUr ? 'منظور کریں' : 'Approve'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyActionId === req.id}
                          onClick={() => void handleDecision(req.id, 'rejected')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>{isUr ? 'مسترد کریں' : 'Reject'}</span>
                        </button>
                      </>
                    ) : (
                      <span className="text-[11px] text-[#64748B] italic">
                        {isUr ? 'مین ایڈمن کی منظوری کا انتظار' : 'Awaiting Main Admin decision'}
                      </span>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Immutable Admin Team Audit Logs */}
      <div className="rounded-2xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-6 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-[#1E242B] dark:text-white flex items-center gap-2">
            <History className="w-4 h-4 text-[#6366F1]" />
            <span>{isUr ? 'ناقابلِ تبدیلی ایڈمن آڈٹ لاگز' : 'Immutable Admin Governance Audit Logs'}</span>
          </h3>
          <span className="text-[11px] text-[#64748B]">Append-only</span>
        </div>

        {auditLogs.length === 0 ? (
          <p className="text-xs text-[#64748B] py-2">
            {isUr ? 'ابھی تک کوئی گورننس سرگرمی ریکارڈ نہیں ہوئی۔' : 'No admin team governance events recorded yet.'}
          </p>
        ) : (
          <div className="divide-y divide-[#E5E7EB] dark:divide-white/10 text-xs">
            {auditLogs.slice(0, 20).map((log) => (
              <div key={log.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-mono-tabular text-[11px] font-semibold px-2 py-0.5 rounded bg-[#EEF2FF] text-[#4338CA] dark:bg-[#6366F1]/20 dark:text-[#A5B4FC]">
                      {log.action}
                    </span>
                    <span className="text-[#1E242B] dark:text-white">{log.summary}</span>
                  </div>
                  <p className="text-[11px] text-[#64748B]">
                    Actor: <span className="font-mono-tabular">{log.actorEmail}</span>
                    {log.targetEmail ? (
                      <>
                        {' · '}Target: <span className="font-mono-tabular">{log.targetEmail}</span>
                      </>
                    ) : null}
                  </p>
                </div>
                <span className="text-[11px] font-mono-tabular text-[#64748B]">
                  {formatDateTime(log.createdAt)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <AdminReauthModal
        open={Boolean(pendingRemoveEmail)}
        actionLabel={
          pendingRemoveEmail
            ? isUr
              ? `سیکنڈری ایڈمن (${pendingRemoveEmail}) ہٹائیں`
              : `Remove Secondary Admin (${pendingRemoveEmail})`
            : isUr
            ? 'سیکنڈری ایڈمن ہٹائیں'
            : 'Remove Secondary Admin'
        }
        onCancel={() => setPendingRemoveEmail(null)}
        onVerified={async () => {
          if (!pendingRemoveEmail) return;
          const targetEmail = pendingRemoveEmail;
          setPendingRemoveEmail(null);
          await handleRemoveSecondary(targetEmail);
        }}
      />
    </div>
  );
};
