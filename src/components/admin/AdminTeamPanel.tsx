import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Crown,
  History,
  KeyRound,
  Lock,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Shield,
  ShieldOff,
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
  DEFAULT_SECONDARY_ADMIN_PERMISSIONS,
  MAX_ADMINS,
  MAX_SECONDARY_ADMINS,
  PRIMARY_ADMIN_EMAIL,
  isValidAsciiEmail,
  type SecondaryAdminPermissionKey,
  type SecondaryAdminPermissions,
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

interface AdminSessionSummary {
  sessionId: string;
  email: string;
  role: string;
  provider: string;
  createdAtMs: number;
  lastSeenAtMs: number;
  ipAddress?: string;
}

interface CustomerActivityLogRow {
  logId: string;
  uid: string;
  email?: string;
  phoneMasked?: string;
  eventType: string;
  method?: string;
  summary: string;
  ipAddress: string;
  createdAtIso: string;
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
  pausedSecondaryAdmins?: string[];
  secondaryAdminPermissions?: Record<string, SecondaryAdminPermissions>;
  hasSeparatePasswordByEmail?: Record<string, boolean>;
  envSecondaryEmailsConfigured?: string[];
  unsyncedEnvAdmins?: string[];
  requests: AdminAccessRequestItem[];
  auditLogs: AdminAuditLogItem[];
  error?: string;
}

interface AdminTeamPanelProps {
  onTeamUpdated?: () => void;
}

const PERMISSION_LABELS: Array<{
  key: SecondaryAdminPermissionKey;
  en: string;
  ur: string;
}> = [
  { key: 'viewProducts', en: 'View Products', ur: 'مصنوعات دیکھیں' },
  { key: 'addProducts', en: 'Add Products', ur: 'مصنوعات شامل کریں' },
  { key: 'editProducts', en: 'Edit Products', ur: 'مصنوعات میں ترمیم' },
  { key: 'editPricesAndStock', en: 'Edit Prices & Stock', ur: 'قیمت اور اسٹاک ترمیم' },
  { key: 'viewCustomers', en: 'View Customers', ur: 'کسٹمرز دیکھیں' },
  { key: 'viewOrders', en: 'View Orders', ur: 'آرڈرز دیکھیں' },
  { key: 'manageOrders', en: 'Manage Orders', ur: 'آرڈرز کا انتظام' },
];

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

  const [permDrafts, setPermDrafts] = useState<Record<string, SecondaryAdminPermissions>>({});
  const [pwdTargetEmail, setPwdTargetEmail] = useState<string>(PRIMARY_ADMIN_EMAIL);
  const [pwdNew, setPwdNew] = useState('');
  const [pwdConfirm, setPwdConfirm] = useState('');
  const [pwdBusy, setPwdBusy] = useState(false);

  const [adminSessions, setAdminSessions] = useState<AdminSessionSummary[]>([]);
  const [customerActivity, setCustomerActivity] = useState<CustomerActivityLogRow[]>([]);
  const [activityUidFilter, setActivityUidFilter] = useState('');

  const getAdminHeaders = useCallback(
    async (includeJson = false, forceRefresh = false): Promise<Record<string, string>> => {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (includeJson) headers['Content-Type'] = 'application/json';
      const activeUser = auth.currentUser || user;
      if (activeUser && typeof activeUser.getIdToken === 'function') {
        try {
          const token = await activeUser.getIdToken(forceRefresh);
          if (token) headers.Authorization = `Bearer ${token}`;
        } catch {
          // Persistent HttpOnly cookie session fallback
        }
      }
      return headers;
    },
    [user]
  );

  const fetchTeam = useCallback(async () => {
    const activeUser = auth.currentUser || user;
    if (!activeUser) return;
    setLoading(true);
    setErrorBanner(null);
    try {
      const headers = await getAdminHeaders(false, false);
      const resp = await apiFetch('/api/admin/team', {
        method: 'GET',
        headers,
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const json = (await resp.json().catch(() => ({}))) as AdminTeamResponse;
      if (!resp.ok || !json.success) {
        setErrorBanner(json.error || 'Unable to load Admin Team configuration.');
        return;
      }
      setTeamData(json);
      if (json.secondaryAdminPermissions) {
        setPermDrafts(json.secondaryAdminPermissions);
      }
      if (json.callerIsMainAdmin) {
        const [sessResp, actResp] = await Promise.all([
          apiFetch('/api/admin/team/sessions', {
            method: 'GET',
            headers,
            credentials: 'same-origin',
            cache: 'no-store',
          }),
          apiFetch('/api/admin/customer-activity?limit=60', {
            method: 'GET',
            headers,
            credentials: 'same-origin',
            cache: 'no-store',
          }),
        ]);
        if (sessResp.ok) {
          const sJson = (await sessResp.json().catch(() => ({}))) as {
            sessions?: AdminSessionSummary[];
          };
          if (Array.isArray(sJson.sessions)) setAdminSessions(sJson.sessions);
        }
        if (actResp.ok) {
          const aJson = (await actResp.json().catch(() => ({}))) as {
            logs?: CustomerActivityLogRow[];
          };
          if (Array.isArray(aJson.logs)) setCustomerActivity(aJson.logs);
        }
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to load Admin Team data.');
    } finally {
      setLoading(false);
    }
  }, [user, getAdminHeaders]);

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
      const headers = await getAdminHeaders(true, true);
      const resp = await apiFetch('/api/admin/team/requests', {
        method: 'POST',
        headers,
        credentials: 'same-origin',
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
      const headers = await getAdminHeaders(true, true);
      const resp = await apiFetch(`/api/admin/team/requests/${encodeURIComponent(requestId)}/decision`, {
        method: 'POST',
        headers,
        credentials: 'same-origin',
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
      const headers = await getAdminHeaders(true, true);
      const resp = await apiFetch('/api/admin/team/members/remove', {
        method: 'POST',
        headers,
        credentials: 'same-origin',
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

  const handleTogglePause = async (email: string, nextPaused: boolean) => {
    setBusyActionId(`pause:${email}`);
    try {
      const headers = await getAdminHeaders(true, true);
      const resp = await apiFetch('/api/admin/team/pause', {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify({ email, paused: nextPaused }),
      });
      const json = (await resp.json().catch(() => ({}))) as { success?: boolean; error?: string };
      if (!resp.ok || !json.success) {
        showToast(json.error || 'Unable to update pause state.', 'error');
        return;
      }
      showToast(
        nextPaused
          ? `Secondary Admin (${email}) paused and active sessions revoked.`
          : `Secondary Admin (${email}) resumed.`,
        'success'
      );
      await fetchTeam();
      onTeamUpdated?.();
    } finally {
      setBusyActionId(null);
    }
  };

  const handleSavePermissions = async (email: string) => {
    setBusyActionId(`perms:${email}`);
    try {
      const headers = await getAdminHeaders(true, true);
      const perms = permDrafts[email] || { ...DEFAULT_SECONDARY_ADMIN_PERMISSIONS };
      const resp = await apiFetch('/api/admin/team/permissions', {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify({ email, permissions: perms }),
      });
      const json = (await resp.json().catch(() => ({}))) as { success?: boolean; error?: string };
      if (!resp.ok || !json.success) {
        showToast(json.error || 'Unable to save permissions.', 'error');
        return;
      }
      showToast(`Permissions updated for ${email}.`, 'success');
      await fetchTeam();
      onTeamUpdated?.();
    } finally {
      setBusyActionId(null);
    }
  };

  const handleSetSeparatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pwdBusy) return;
    if (pwdNew !== pwdConfirm) {
      showToast('Password and confirmation do not match.', 'error');
      return;
    }
    setPwdBusy(true);
    try {
      const headers = await getAdminHeaders(true, true);
      const resp = await apiFetch('/api/admin/team/admin-password', {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify({
          targetEmail: pwdTargetEmail,
          newPassword: pwdNew,
          confirmPassword: pwdConfirm,
          revokeExistingSessions: true,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        message?: string;
      };
      if (!resp.ok || !json.ok) {
        showToast(json.error || 'Unable to update Separate Admin Password.', 'error');
        return;
      }
      setPwdNew('');
      setPwdConfirm('');
      showToast(json.message || `Separate Admin Password updated for ${pwdTargetEmail}.`, 'success');
      await fetchTeam();
    } finally {
      setPwdBusy(false);
    }
  };

  const handleRevokeAdminSession = async (params: { sessionId?: string; targetEmail?: string }) => {
    const key = params.sessionId ? `rev:${params.sessionId}` : `rev:${params.targetEmail}`;
    setBusyActionId(key);
    try {
      const headers = await getAdminHeaders(true, true);
      const resp = await apiFetch('/api/admin/team/sessions/revoke', {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify(params),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        revokedCount?: number;
      };
      if (!resp.ok || !json.ok) {
        showToast(json.error || 'Unable to revoke session.', 'error');
        return;
      }
      showToast(`Revoked ${json.revokedCount ?? 0} Admin session(s).`, 'success');
      await fetchTeam();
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
            const slotEmail = slot.email || '';
            const isPaused = Boolean(
              slotEmail && teamData?.pausedSecondaryAdmins?.includes(slotEmail)
            );
            const hasSepPwd = Boolean(
              slotEmail && teamData?.hasSeparatePasswordByEmail?.[slotEmail]
            );
            const slotPerms =
              (slotEmail && permDrafts[slotEmail]) ||
              (slotEmail && teamData?.secondaryAdminPermissions?.[slotEmail]) ||
              DEFAULT_SECONDARY_ADMIN_PERMISSIONS;

            return (
              <div
                key={slot.slot}
                className={`p-4 rounded-xl border flex flex-col justify-between gap-3 ${
                  isMain
                    ? 'border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/20'
                    : isEmpty
                    ? 'border-dashed border-[#CBD5E1] dark:border-white/15 bg-[#F8F9FB]/60 dark:bg-[#0D1117]/60'
                    : isPaused
                    ? 'border-amber-300 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/20'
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
                      ) : isPaused ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200">
                          <PauseCircle className="w-3 h-3" />
                          {isUr ? 'موقوف (Paused)' : 'Secondary Admin · Paused'}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#EEF2FF] text-[#4338CA] dark:bg-[#6366F1]/20 dark:text-[#A5B4FC]">
                          <CheckCircle2 className="w-3 h-3" />
                          {isUr ? 'سیکنڈری ایڈمن (فعال)' : 'Secondary Admin · Active'}
                        </span>
                      )}
                      {!isEmpty && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                            hasSepPwd
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200'
                              : 'bg-slate-200/70 text-slate-700 dark:bg-white/10 dark:text-slate-300'
                          }`}
                        >
                          {hasSepPwd ? 'Admin Password Set' : 'Google Only'}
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

                  {!isMain && !isEmpty && slotEmail && callerIsMainAdmin && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busyActionId === `pause:${slotEmail}`}
                        onClick={() => void handleTogglePause(slotEmail, !isPaused)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 disabled:opacity-50"
                        title={isPaused ? 'Resume Admin' : 'Pause Admin'}
                      >
                        {isPaused ? <PlayCircle className="w-3.5 h-3.5" /> : <PauseCircle className="w-3.5 h-3.5" />}
                        <span>{isPaused ? (isUr ? 'بحال' : 'Resume') : isUr ? 'روکیں' : 'Pause'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyActionId === `remove:${slotEmail}`}
                        onClick={() => setPendingRemoveEmail(slotEmail)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50"
                        title="Remove Secondary Admin"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{isUr ? 'ہٹائیں' : 'Remove'}</span>
                      </button>
                    </div>
                  )}
                </div>

                {!isMain && !isEmpty && slotEmail && callerIsMainAdmin ? (
                  <div className="space-y-2.5 pt-2 border-t border-[#E5E7EB] dark:border-white/10">
                    <p className="text-[11px] font-semibold text-[#1E242B] dark:text-white">
                      {isUr ? 'گرانولر اختیارات' : 'Secondary Admin Permissions'}
                    </p>
                    <div className="grid grid-cols-2 gap-1.5">
                      {PERMISSION_LABELS.map((perm) => (
                        <label
                          key={perm.key}
                          className="flex items-center gap-1.5 text-[11px] text-[#475569] dark:text-[#CBD5E1] cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(slotPerms[perm.key])}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setPermDrafts((prev) => ({
                                ...prev,
                                [slotEmail]: {
                                  ...(prev[slotEmail] || slotPerms),
                                  [perm.key]: checked,
                                },
                              }));
                            }}
                            className="accent-[#6366F1]"
                          />
                          <span>{isUr ? perm.ur : perm.en}</span>
                        </label>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={busyActionId === `perms:${slotEmail}`}
                        onClick={() => void handleSavePermissions(slotEmail)}
                        className="px-3 py-1.5 rounded-lg bg-[#6366F1] hover:bg-[#4F46E5] text-white text-[11px] font-semibold disabled:opacity-50"
                      >
                        {busyActionId === `perms:${slotEmail}` ? 'Saving...' : 'Save Permissions'}
                      </button>
                      <button
                        type="button"
                        disabled={busyActionId === `rev:${slotEmail}`}
                        onClick={() => void handleRevokeAdminSession({ targetEmail: slotEmail })}
                        className="px-3 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-white/15 text-[11px] font-medium hover:border-red-400"
                      >
                        Revoke Sessions
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-[#64748B]">
                    {isMain
                      ? isUr
                        ? 'مستقل بنیادی مالک — ہٹایا یا کم نہیں کیا جا سکتا۔ مکمل اسٹور، سیکیورٹی و ٹیم کنٹرول۔'
                        : 'Permanent primary owner — cannot be removed or downgraded. Full store, policy, security log, backup & team control.'
                      : isUr
                      ? 'صرف مین ایڈمن کی منظوری کے بعد فعال ہوگا۔'
                      : 'Available secondary slot. Activation requires Main Admin approval.'}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Separate Admin Password Governance (Main Admin Only) */}
      {callerIsMainAdmin && (
        <div className="rounded-2xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-6 space-y-4">
          <div>
            <h3 className="text-base font-semibold text-[#1E242B] dark:text-white flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#F06A28]" />
              <span>{isUr ? 'علیحدہ ایڈمن پاس ورڈ مینجمنٹ' : 'Separate Admin Passwords (Encrypted scrypt)'}</span>
            </h3>
            <p className="text-xs text-[#64748B] mt-0.5">
              {isUr
                ? 'مین ایڈمن یا منظور شدہ سیکنڈری ایڈمنز کے لیے ایڈمن پورٹل کا علیحدہ پاس ورڈ مقرر یا تبدیل کریں (کم از کم 8 حروف + 1 خاص علامت)۔'
                : 'Set or reset a dedicated Admin Portal password (min 8 chars + 1 special character) separate from customer storefront accounts.'}
            </p>
          </div>
          <form onSubmit={handleSetSeparatePassword} className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
            <select
              value={pwdTargetEmail}
              onChange={(e) => setPwdTargetEmail(e.target.value)}
              className="px-3 py-2 rounded-lg border border-[#E5E7EB] dark:border-white/10 bg-white dark:bg-[#0D1117] text-[#1E242B] dark:text-white font-mono-tabular"
            >
              <option value={PRIMARY_ADMIN_EMAIL}>{PRIMARY_ADMIN_EMAIL} (Main Admin)</option>
              {(teamData?.secondaryAdminEmails || []).map((em) => (
                <option key={em} value={em}>
                  {em} (Secondary Admin)
                </option>
              ))}
            </select>
            <input
              type="password"
              required
              minLength={8}
              value={pwdNew}
              onChange={(e) => setPwdNew(e.target.value)}
              placeholder={isUr ? 'نیا ایڈمن پاس ورڈ' : 'New Separate Admin Password'}
              className="px-3 py-2 rounded-lg border border-[#E5E7EB] dark:border-white/10 bg-white dark:bg-[#0D1117] text-[#1E242B] dark:text-white"
            />
            <input
              type="password"
              required
              minLength={8}
              value={pwdConfirm}
              onChange={(e) => setPwdConfirm(e.target.value)}
              placeholder={isUr ? 'پاس ورڈ کی تصدیق' : 'Confirm Admin Password'}
              className="px-3 py-2 rounded-lg border border-[#E5E7EB] dark:border-white/10 bg-white dark:bg-[#0D1117] text-[#1E242B] dark:text-white"
            />
            <button
              type="submit"
              disabled={pwdBusy}
              className="px-4 py-2 rounded-lg bg-[#F06A28] hover:bg-[#D9581A] text-white font-semibold disabled:opacity-50"
            >
              {pwdBusy ? 'Updating...' : 'Set / Reset Admin Password'}
            </button>
          </form>
        </div>
      )}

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

      {/* Active Admin Sessions Control & Customer Activity Logs (Main Admin Only) */}
      {callerIsMainAdmin && (
        <>
          <div className="rounded-2xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-6 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-[#1E242B] dark:text-white flex items-center gap-2">
                <ShieldOff className="w-4 h-4 text-[#6366F1]" />
                <span>
                  {isUr ? 'فعال ایڈمن سیشنز' : 'Active Persistent Admin Sessions'} ({adminSessions.length})
                </span>
              </h3>
            </div>
            {adminSessions.length === 0 ? (
              <p className="text-xs text-[#64748B] py-2">No active persisted Admin sessions found.</p>
            ) : (
              <div className="divide-y divide-[#E5E7EB] dark:divide-white/10 text-xs">
                {adminSessions.map((sess) => (
                  <div key={sess.sessionId} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <p className="font-mono-tabular font-semibold text-[#1E242B] dark:text-white">
                        {sess.email}{' '}
                        <span className="text-[11px] font-normal text-[#64748B]">
                          ({sess.role} · {sess.provider})
                        </span>
                      </p>
                      <p className="text-[11px] text-[#64748B] font-mono-tabular">
                        Last active: {new Date(sess.lastSeenAtMs).toLocaleString()}
                        {sess.ipAddress ? ` · IP: ${sess.ipAddress}` : ''}
                      </p>
                    </div>
                    {sess.role !== 'main_admin' && (
                      <button
                        type="button"
                        disabled={busyActionId === `rev:${sess.sessionId}`}
                        onClick={() => void handleRevokeAdminSession({ sessionId: sess.sessionId })}
                        className="px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 hover:bg-red-50 disabled:opacity-50"
                      >
                        Revoke Session
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-6 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-[#1E242B] dark:text-white flex items-center gap-2">
                  <History className="w-4 h-4 text-[#F06A28]" />
                  <span>{isUr ? 'کسٹمر سرگرمی لاگز (مستقل)' : 'Customer Account Activity Logs (Indefinite)'}</span>
                </h3>
                <p className="text-[11px] text-[#64748B]">
                  Immutable log of customer signups, logins, password resets, profile edits, orders & logouts.
                </p>
              </div>
              <input
                type="text"
                value={activityUidFilter}
                onChange={(e) => setActivityUidFilter(e.target.value)}
                placeholder="Filter by email, event or UID..."
                className="px-3 py-1.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#0D1117]"
              />
            </div>
            <div className="divide-y divide-[#E5E7EB] dark:divide-white/10 text-xs max-h-80 overflow-y-auto">
              {customerActivity
                .filter((row) => {
                  const q = activityUidFilter.trim().toLowerCase();
                  if (!q) return true;
                  return `${row.uid} ${row.email || ''} ${row.eventType} ${row.summary}`.toLowerCase().includes(q);
                })
                .slice(0, 40)
                .map((row) => (
                  <div key={row.logId} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-mono-tabular text-[11px] font-semibold px-2 py-0.5 rounded bg-[#FFF7ED] text-[#C2410C] dark:bg-[#F06A28]/20 dark:text-[#FDBA74]">
                          {row.eventType}
                        </span>
                        <span className="text-[#1E242B] dark:text-white">{row.summary}</span>
                      </div>
                      <p dir="ltr" className="text-[11px] font-mono-tabular text-[#64748B]">
                        {row.email || row.phoneMasked || row.uid} · IP: {row.ipAddress}
                      </p>
                    </div>
                    <span dir="ltr" className="font-mono-tabular text-[11px] text-[#64748B]">
                      {row.createdAtIso ? new Date(row.createdAtIso).toLocaleString() : '—'}
                    </span>
                  </div>
                ))}
              {customerActivity.length === 0 && (
                <p className="text-xs text-[#64748B] py-3">No customer activity logs recorded yet.</p>
              )}
            </div>
          </div>
        </>
      )}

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
