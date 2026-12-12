import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArchiveRestore,
  CheckCircle2,
  ClipboardCheck,
  Database,
  Download,
  ExternalLink,
  History,
  Lock,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import { apiFetch } from '../../lib/apiClient';
import { useApp } from '../../contexts/AppContext';
import { AdminReauthModal } from './AdminReauthModal';
import {
  BACKUP_RETENTION_DAYS,
  RESTORE_SAFE_COLLECTIONS,
  SECURITY_LOG_RETENTION_DAYS,
  type SensitiveFeatureKey,
} from '../../../shared/businessPolicy';

interface SecurityLogItem {
  logId: string;
  eventType: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  actorUid: string;
  actorEmail: string;
  targetPath: string;
  ipHint: string;
  summary: string;
  outcome: string;
  retentionDays: number;
  createdAtIso: string;
  retainUntilIso: string;
  entryHash: string;
}

interface EnrichedAlertItem {
  id: string;
  triggerType: string;
  severity: string;
  summary: string;
  actorEmail: string;
  recipientEmails: string[];
  emailStatus: string;
  whatsappManualUrl: string;
  occurrences: number;
  createdAtIso: string;
  status: string;
}

interface FeatureControlItem {
  feature: SensitiveFeatureKey;
  enabled: boolean;
  trippedAutomatically: boolean;
  reason: string;
  updatedAtIso: string;
  updatedByEmail: string;
}

interface BackupItem {
  backupId: string;
  createdAtIso: string;
  retainUntilIso: string;
  retentionDays: number;
  checksumSha256: string;
  collectionsIncluded: string[];
  totalRecords: number;
  status: 'completed' | 'failed';
  encryptedExport: boolean;
  triggeredByEmail: string;
  errorSummary?: string;
}

interface SecurityLogsApiPayload {
  ok: boolean;
  isMainAdmin: boolean;
  retentionPolicy?: {
    days: number;
    mode: string;
    ordinaryAdminsCanModifyOrDelete: boolean;
    mainAdminCanRewriteHistory: boolean;
    autoTtlBillingNote: string;
  };
  alertChannels?: {
    verifiedRecipients: string[];
    supportedTriggerCount: number;
    rateLimitStore?: { mode: string; distributed: boolean; note: string };
    appCheck?: { enforced: boolean; clientSiteKeyConfigured: boolean; mode: string };
    signupCaptcha?: { enforced: boolean; secretConfigured: boolean; phoneRecaptchaBuiltIn: boolean };
    emailAlertWebhookConfigured?: boolean;
    whatsappPaidAutomationEnabled?: boolean;
  };
  hashChain?: { intact: boolean; checkedCount: number; brokenAtLogId?: string };
  logs?: SecurityLogItem[];
  enrichedAlerts?: EnrichedAlertItem[];
}

interface FeatureControlsApiPayload {
  ok: boolean;
  isMainAdmin: boolean;
  controls: FeatureControlItem[];
}

interface BackupsApiPayload {
  ok: boolean;
  isMainAdmin: boolean;
  retentionDays: number;
  safeRestoreCollections: string[];
  backups: BackupItem[];
  infrastructureStatus?: {
    automatedManagedFirestoreDailyBackup: boolean;
    reason: string;
    encryptionEnvConfigured: boolean;
    cronSecretConfigured: boolean;
  };
}

interface ReviewChecklistItem {
  item: string;
  status: string;
}

const FEATURE_LABELS: Record<SensitiveFeatureKey, { en: string; ur: string; desc: string }> = {
  aiAssistant: {
    en: 'AI Shopping Concierge & Voice Search',
    ur: 'اے آئی شاپنگ اسسٹنٹ اور صوتی تلاش',
    desc: 'Pauses AI chat/voice/image APIs if severe abuse bursts occur; catalog & shopping stay live.',
  },
  mediaUpload: {
    en: 'Admin & Inquiry Media Uploads',
    ur: 'میڈیا اور تصاویر اپ لوڈ',
    desc: 'Stops new image/video uploads during abuse without breaking existing published media.',
  },
  customerDataExport: {
    en: 'Admin Customer Directory Export',
    ur: 'کسٹمر ڈیٹا ایکسپورٹ',
    desc: 'Pauses bulk customer exports immediately if unauthorized scraping is suspected.',
  },
  checkoutWrites: {
    en: 'Authoritative Checkout & Payment Init',
    ur: 'چیک آؤٹ اور ادائیگی کا آغاز',
    desc: 'Protects order submission pipeline under extreme fraud floods; browsing remains active.',
  },
  orderCustomerMutations: {
    en: 'Customer Pre-Processing Order Edits',
    ur: 'کسٹمر آرڈر ترمیم و منسوخی',
    desc: 'Pauses customer-side order edits/cancellations while preserving admin order console.',
  },
};

export const AdminSecurityRecoveryPanel: React.FC = () => {
  const { user, language, showToast } = useApp();
  const isUr = language === 'ur';

  const [loading, setLoading] = useState(true);
  const [logsPayload, setLogsPayload] = useState<SecurityLogsApiPayload | null>(null);
  const [controlsPayload, setControlsPayload] = useState<FeatureControlsApiPayload | null>(null);
  const [backupsPayload, setBackupsPayload] = useState<BackupsApiPayload | null>(null);
  const [severityFilter, setSeverityFilter] = useState<'all' | 'critical' | 'high' | 'medium' | 'low'>('all');
  const [logSearch, setLogSearch] = useState('');

  const [exportPassphrase, setExportPassphrase] = useState('');
  const [busyExport, setBusyExport] = useState(false);

  const [restoreModalOpen, setRestoreModalOpen] = useState(false);
  const [restoreJsonPayload, setRestoreJsonPayload] = useState<unknown>(null);
  const [restoreFileName, setRestoreFileName] = useState('');
  const [restoreBackupDate, setRestoreBackupDate] = useState('');
  const [restoreConfirmPhrase, setRestoreConfirmPhrase] = useState('');
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [restoreCollections, setRestoreCollections] = useState<string[]>([...RESTORE_SAFE_COLLECTIONS]);
  const [restoreResultBanner, setRestoreResultBanner] = useState<string | null>(null);

  const [reviewChecklist, setReviewChecklist] = useState<ReviewChecklistItem[] | null>(null);
  const [reviewTimestamp, setReviewTimestamp] = useState<string | null>(null);

  const [pendingReauth, setPendingReauth] = useState<{
    label: string;
    onConfirm: () => Promise<void>;
  } | null>(null);

  const cardCls =
    'rounded-2xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10 shadow-xs';
  const inputCls =
    'px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#0D1117] text-[#1E242B] dark:text-white focus:outline-none focus:border-[#6366F1]';

  const getAdminHeaders = useCallback(
    async (includeJson = false, forceRefresh = false): Promise<Record<string, string>> => {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (includeJson) headers['Content-Type'] = 'application/json';
      const active = auth.currentUser || user;
      if (active && typeof active.getIdToken === 'function') {
        try {
          const token = await active.getIdToken(forceRefresh);
          if (token) headers.Authorization = `Bearer ${token}`;
        } catch {
          // Persistent HttpOnly cookie fallback
        }
      }
      return headers;
    },
    [user]
  );

  const fetchAll = useCallback(async () => {
    const active = auth.currentUser || user;
    if (!active) return;
    setLoading(true);
    try {
      const headers = await getAdminHeaders(false, false);
      const [logsRes, controlsRes, backupsRes] = await Promise.all([
        apiFetch('/api/admin/security/logs', { headers, credentials: 'same-origin', cache: 'no-store' }),
        apiFetch('/api/admin/security/feature-controls', { headers, credentials: 'same-origin', cache: 'no-store' }),
        apiFetch('/api/admin/backups', { headers, credentials: 'same-origin', cache: 'no-store' }),
      ]);
      if (logsRes.ok) {
        setLogsPayload((await logsRes.json()) as SecurityLogsApiPayload);
      }
      if (controlsRes.ok) {
        setControlsPayload((await controlsRes.json()) as FeatureControlsApiPayload);
      }
      if (backupsRes.ok) {
        setBackupsPayload((await backupsRes.json()) as BackupsApiPayload);
      }
    } catch {
      // Non-fatal fallback
    } finally {
      setLoading(false);
    }
  }, [user, getAdminHeaders]);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  const isMainAdmin = Boolean(
    logsPayload?.isMainAdmin || controlsPayload?.isMainAdmin || backupsPayload?.isMainAdmin
  );

  const filteredLogs = (logsPayload?.logs || []).filter((entry) => {
    if (severityFilter !== 'all' && entry.severity !== severityFilter) return false;
    if (logSearch.trim()) {
      const q = logSearch.trim().toLowerCase();
      return (
        entry.summary.toLowerCase().includes(q) ||
        entry.eventType.toLowerCase().includes(q) ||
        entry.actorEmail.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const handleRunManualReview = async () => {
    const active = auth.currentUser || user;
    if (!active) return;
    try {
      const headers = await getAdminHeaders(true, false);
      const resp = await apiFetch('/api/admin/security/run-review-snapshot', {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify({}),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        manualReviewCompletedAt?: string;
        checklist?: ReviewChecklistItem[];
      };
      if (!resp.ok || !json.ok) {
        showToast('Unable to run manual security review.', 'error');
        return;
      }
      setReviewChecklist(json.checklist || []);
      setReviewTimestamp(json.manualReviewCompletedAt || new Date().toISOString());
      showToast(
        isUr ? 'مینول سیکیورٹی جائزہ مکمل ہو گیا۔' : 'On-demand security review completed.',
        'success'
      );
      void fetchAll();
    } catch {
      showToast('Failed to complete security review.', 'error');
    }
  };

  const handleExportSnapshot = () => {
    setPendingReauth({
      label: isUr
        ? 'مکمل چیک سم شدہ ڈیٹا بیس بیک اپ ایکسپورٹ کریں'
        : 'Export Complete Checksummed Database Snapshot',
      onConfirm: async () => {
        const active = auth.currentUser || user;
        if (!active) return;
        setBusyExport(true);
        try {
          const headers = await getAdminHeaders(true, true);
          const resp = await apiFetch('/api/admin/backups/export', {
            method: 'POST',
            headers,
            credentials: 'same-origin',
            body: JSON.stringify({
              encryptPassphrase: exportPassphrase.trim() || undefined,
            }),
          });
          const data = (await resp.json().catch(() => ({}))) as {
            ok?: boolean;
            metadata?: BackupItem;
            downloadPayload?: unknown;
            error?: string;
          };
          if (!resp.ok || !data.ok || !data.downloadPayload) {
            showToast(data.error || 'Backup export failed.', 'error');
            return;
          }
          const blob = new Blob([JSON.stringify(data.downloadPayload, null, 2)], {
            type: 'application/json',
          });
          const url = URL.createObjectURL(blob);
          const anchor = document.createElement('a');
          anchor.href = url;
          anchor.download = `${data.metadata?.backupId || 'nikzorah-backup'}.json`;
          anchor.click();
          URL.revokeObjectURL(url);
          setExportPassphrase('');
          showToast(
            isUr
              ? 'بیک اپ سنیپ شاٹ ڈاؤن لوڈ اور تصدیق شدہ ہو گیا۔'
              : 'Verified database snapshot exported & downloaded cleanly.',
            'success'
          );
          await fetchAll();
        } finally {
          setBusyExport(false);
        }
      },
    });
  };

  const handleTriggerRestoreSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!restoreJsonPayload) {
      showToast('Please select a valid NikZorah backup JSON file first.', 'error');
      return;
    }
    if (restoreConfirmPhrase.trim() !== 'RESTORE NIKZORAH DATA') {
      showToast('Enter the exact confirmation phrase: RESTORE NIKZORAH DATA', 'error');
      return;
    }
    if (restoreCollections.length === 0) {
      showToast('Select at least one safe collection to restore.', 'error');
      return;
    }

    setPendingReauth({
      label: `Protected 10-Step Main Admin Database Restore (${restoreCollections.join(', ')})`,
      onConfirm: async () => {
        const active = auth.currentUser || user;
        if (!active) return;
        const headers = await getAdminHeaders(true, true);
        const bodyPayload: Record<string, unknown> = {
          selectedBackupDate: restoreBackupDate.trim(),
          confirmPhrase: restoreConfirmPhrase.trim(),
          targetCollections: restoreCollections,
          decryptPassphrase: restorePassphrase.trim() || undefined,
          bundle: restoreJsonPayload,
        };

        const resp = await apiFetch('/api/admin/backups/restore', {
          method: 'POST',
          headers,
          credentials: 'same-origin',
          body: JSON.stringify(bodyPayload),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          restore?: { restoreId: string; restoredCount: number; verifiedCount: number };
          preRestoreSafetySnapshot?: { backupId: string };
        };
        if (!resp.ok || !data.ok || !data.restore) {
          showToast(data.error || 'Protected restore failed.', 'error');
          return;
        }
        setRestoreResultBanner(
          `Restore ${data.restore.restoreId} completed: ${data.restore.restoredCount} records applied, ${data.restore.verifiedCount} verified. Pre-restore safety snapshot saved: ${data.preRestoreSafetySnapshot?.backupId || 'recorded'}.`
        );
        setRestoreModalOpen(false);
        setRestoreConfirmPhrase('');
        setRestorePassphrase('');
        showToast('Protected database restore completed cleanly.', 'success');
        await fetchAll();
      },
    });
  };

  return (
    <div className="space-y-6">
      {/* 1. Zero-Cost Security Posture, Channels & On-Demand Review */}
      <div className={`${cardCls} p-6 space-y-5`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-600" />
              <h2 className="text-lg font-semibold text-[#1E242B] dark:text-white">
                {isUr
                  ? 'سیکیورٹی مانیٹرنگ، الرٹس اور ریکوری سینٹر'
                  : 'Security Monitoring, Alerts & Recovery Center'}
              </h2>
            </div>
            <p className="text-xs text-[#64748B] max-w-3xl">
              {isUr
                ? `زیرو پیڈ سروسز پالیسی فعال ہے۔ تمام سیکیورٹی لاگز کم از کم ${SECURITY_LOG_RETENTION_DAYS} دن تک محفوظ رہتے ہیں اور تمام الرٹس تصدیق شدہ ایڈمنز تک پہنچتے ہیں۔`
                : `Zero-paid-monitoring architecture active: ${SECURITY_LOG_RETENTION_DAYS}-day tamper-evident security logs, up to 4 verified Admin alert recipients, App Check readiness, and 10-step Main-Admin recovery.`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void fetchAll()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E5E7EB] dark:border-white/10 text-xs font-medium hover:border-[#6366F1]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{isUr ? 'ریفریش' : 'Refresh'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleRunManualReview()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#6366F1] hover:bg-[#4F46E5] text-white text-xs font-semibold"
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              <span>{isUr ? 'مینول سیکیورٹی جائزہ چلائیں' : 'Run On-Demand Security Review'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 space-y-1.5">
            <p className="font-semibold text-[#1E242B] dark:text-white flex items-center gap-1.5">
              <History className="w-4 h-4 text-[#6366F1]" />
              <span>{SECURITY_LOG_RETENTION_DAYS}-Day Append-Only Logs</span>
            </p>
            <p className="text-[#64748B]">
              Hash chain integrity:{' '}
              <strong
                className={
                  logsPayload?.hashChain?.intact !== false ? 'text-emerald-600' : 'text-red-600'
                }
              >
                {logsPayload?.hashChain?.intact !== false ? 'Intact (SHA-256 Verified)' : 'Integrity Mismatch'}
              </strong>
            </p>
            <p className="text-[11px] text-[#64748B]">
              Ordinary Admins cannot edit or delete logs. History rewriting blocked for everyone.
            </p>
          </div>

          <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 space-y-1.5">
            <p className="font-semibold text-[#1E242B] dark:text-white flex items-center gap-1.5">
              <Activity className="w-4 h-4 text-[#F06A28]" />
              <span>Alert Delivery ({logsPayload?.alertChannels?.supportedTriggerCount ?? 14} Triggers)</span>
            </p>
            <p className="text-[#64748B]">
              Verified Admins ({logsPayload?.alertChannels?.verifiedRecipients.length ?? 1}/4):{' '}
              <span dir="ltr" className="font-mono-tabular">
                {(logsPayload?.alertChannels?.verifiedRecipients || []).join(', ') || 'Main Admin'}
              </span>
            </p>
            <p className="text-[11px] text-[#64748B]">
              Paid WhatsApp automation:{' '}
              <strong>
                {logsPayload?.alertChannels?.whatsappPaidAutomationEnabled ? 'Enabled' : 'Disabled (Zero Cost)'}
              </strong>{' '}
              · Manual sanitized 1-click WhatsApp alerts ready.
            </p>
          </div>

          <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 space-y-1.5">
            <p className="font-semibold text-[#1E242B] dark:text-white flex items-center gap-1.5">
              <Lock className="w-4 h-4 text-emerald-600" />
              <span>App Check, Rate Store & CAPTCHA</span>
            </p>
            <p className="text-[#64748B]">
              Rate limiter:{' '}
              <strong>
                {logsPayload?.alertChannels?.rateLimitStore?.distributed
                  ? 'Distributed Redis (Upstash)'
                  : 'In-Memory (Zero-Cost Fallback)'}
              </strong>
            </p>
            <p className="text-[11px] text-[#64748B]">
              App Check: {logsPayload?.alertChannels?.appCheck?.enforced ? 'Enforced' : 'Optional Ready'} · Phone
              reCAPTCHA: Active
            </p>
          </div>
        </div>

        {reviewChecklist && (
          <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/20 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <p className="font-semibold text-emerald-900 dark:text-emerald-200">
                On-Demand Security Review Checklist ({reviewTimestamp})
              </p>
              <span className="text-[11px] text-emerald-700 dark:text-emerald-300">
                Zero paid recurring schedule active
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {reviewChecklist.map((row) => (
                <div
                  key={row.item}
                  className="px-3 py-2 rounded-lg bg-white/80 dark:bg-[#0D1117] border border-emerald-200/70 dark:border-emerald-900/40 flex items-center justify-between gap-2"
                >
                  <span className="text-[#1E242B] dark:text-white truncate">{row.item}</span>
                  <span className="font-mono-tabular text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                    {row.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 2. High-Signal Security Alerts + Sanitized 1-Click Manual WhatsApp Share */}
      {logsPayload?.enrichedAlerts && logsPayload.enrichedAlerts.length > 0 && (
        <div className={`${cardCls} p-6 space-y-4`}>
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-[#1E242B] dark:text-white flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-500" />
              <span>Recent Security Alerts & Manual Sanitized WhatsApp Forward</span>
            </h3>
            <span className="text-[11px] text-[#64748B]">Deduplicated · Secrets & tokens scrubbed</span>
          </div>
          <div className="space-y-2.5">
            {logsPayload.enrichedAlerts.slice(0, 8).map((alert) => (
              <div
                key={alert.id}
                className="p-3.5 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                      {alert.severity}
                    </span>
                    <span className="font-mono-tabular font-semibold text-[#1E242B] dark:text-white">
                      {alert.triggerType}
                    </span>
                    {alert.occurrences > 1 && (
                      <span className="text-[11px] text-[#64748B]">×{alert.occurrences}</span>
                    )}
                  </div>
                  <p className="text-[#475569] dark:text-[#CBD5E1]">{alert.summary}</p>
                </div>
                <a
                  href={alert.whatsappManualUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 font-semibold shrink-0"
                >
                  <span>Share Alert on WhatsApp</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3. Granular Sensitive Feature Circuit Breakers (Main Admin Controlled) */}
      <div className={`${cardCls} p-6 space-y-4`}>
        <div>
          <h3 className="text-base font-semibold text-[#1E242B] dark:text-white">
            {isUr
              ? 'حساس فیچر سرکٹ بریکرز (بغیر اسٹور فرنٹ بند کیے)'
              : 'Sensitive Feature Circuit Breakers (Storefront Stays Live)'}
          </h3>
          <p className="text-xs text-[#64748B] mt-0.5">
            Targeted safeguards disable only the threatened feature during severe abuse. Customer catalog browsing and public policies remain 100% online. Only Main Admin with fresh reauthentication may pause or restore controls.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {(controlsPayload?.controls || []).map((ctrl) => {
            const label = FEATURE_LABELS[ctrl.feature];
            return (
              <div
                key={ctrl.feature}
                className={`p-4 rounded-xl border text-xs flex items-start justify-between gap-3 ${
                  ctrl.enabled
                    ? 'border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#0D1117]'
                    : 'border-red-300 dark:border-red-900/60 bg-red-50/50 dark:bg-red-950/20'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-[#1E242B] dark:text-white">
                      {isUr ? label.ur : label.en}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                        ctrl.enabled
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                          : 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                      }`}
                    >
                      {ctrl.enabled ? 'Active' : ctrl.trippedAutomatically ? 'Auto-Paused' : 'Paused'}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#64748B]">{label.desc}</p>
                  <p className="text-[11px] text-[#64748B]">
                    Status note: {ctrl.reason}
                  </p>
                </div>

                {isMainAdmin && (
                  <button
                    type="button"
                    onClick={() =>
                      setPendingReauth({
                        label: `${ctrl.enabled ? 'Pause' : 'Restore'} ${label.en}`,
                        onConfirm: async () => {
                          const active = auth.currentUser || user;
                          if (!active) return;
                          const headers = await getAdminHeaders(true, true);
                          const resp = await apiFetch('/api/admin/security/feature-controls', {
                            method: 'POST',
                            headers,
                            credentials: 'same-origin',
                            body: JSON.stringify({
                              feature: ctrl.feature,
                              enabled: !ctrl.enabled,
                              reason: ctrl.enabled
                                ? 'Paused by Main Admin via Security Panel'
                                : 'Restored after Main Admin security review',
                            }),
                          });
                          const data = (await resp.json().catch(() => ({}))) as {
                            ok?: boolean;
                            error?: string;
                          };
                          if (!resp.ok || !data.ok) {
                            showToast(data.error || 'Unable to update feature control.', 'error');
                            return;
                          }
                          showToast(
                            `${label.en} ${ctrl.enabled ? 'paused' : 'restored'}.`,
                            'success'
                          );
                          await fetchAll();
                        },
                      })
                    }
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-semibold shrink-0 border ${
                      ctrl.enabled
                        ? 'border-amber-300 text-amber-700 dark:text-amber-300 hover:bg-amber-50'
                        : 'border-emerald-500 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50'
                    }`}
                  >
                    {ctrl.enabled ? (
                      <>
                        <PauseCircle className="w-3.5 h-3.5" />
                        <span>Pause</span>
                      </>
                    ) : (
                      <>
                        <PlayCircle className="w-3.5 h-3.5" />
                        <span>Restore</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 4. Backups (30-Day Retention) & 10-Step Main-Admin Protected Restore */}
      <div className={`${cardCls} p-6 space-y-4`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-3xl">
            <h3 className="text-base font-semibold text-[#1E242B] dark:text-white flex items-center gap-2">
              <Database className="w-4 h-4 text-[#6366F1]" />
              <span>
                {isUr
                  ? `ڈیٹا بیس بیک اپ (${BACKUP_RETENTION_DAYS} دن) اور محفوظ بحالی`
                  : `Database Backups (${BACKUP_RETENTION_DAYS}-Day Retention) & 10-Step Main-Admin Restore`}
              </span>
            </h3>
            <p className="text-xs text-[#64748B]">
              {backupsPayload?.infrastructureStatus?.reason ||
                'Zero-cost SHA-256 checksummed & optionally AES-256-GCM encrypted snapshots are tracked with 30-day retention. Only Main Admin may export full snapshots or run protected recovery.'}
            </p>
          </div>

          {isMainAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="password"
                value={exportPassphrase}
                onChange={(e) => setExportPassphrase(e.target.value)}
                placeholder="Optional AES passphrase (8+ chars)"
                className={`${inputCls} w-52`}
              />
              <button
                type="button"
                disabled={busyExport}
                onClick={handleExportSnapshot}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#E5E7EB] dark:border-white/15 text-xs font-semibold hover:border-[#6366F1] disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{busyExport ? 'Exporting...' : 'Export Verified Backup'}</span>
              </button>
              <button
                type="button"
                onClick={() => setRestoreModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1E242B] dark:bg-white text-white dark:text-[#1E242B] text-xs font-semibold"
              >
                <ArchiveRestore className="w-3.5 h-3.5" />
                <span>Protected 10-Step Restore</span>
              </button>
            </div>
          )}
        </div>

        {restoreResultBanner && (
          <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{restoreResultBanner}</span>
          </div>
        )}

        <div className="overflow-x-auto border border-[#E5E7EB] dark:border-white/10 rounded-xl">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F8F9FB] dark:bg-[#0D1117] text-[#64748B]">
              <tr>
                <th className="py-2.5 px-3 font-medium">Backup ID</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium">Records</th>
                <th className="py-2.5 px-3 font-medium">SHA-256 Checksum</th>
                <th className="py-2.5 px-3 font-medium">Retain Until</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB] dark:divide-white/10">
              {(backupsPayload?.backups || []).slice(0, 10).map((bkp) => (
                <tr key={bkp.backupId}>
                  <td className="py-2.5 px-3 font-mono-tabular font-medium text-[#1E242B] dark:text-white">
                    {bkp.backupId}
                  </td>
                  <td className="py-2.5 px-3">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                        bkp.status === 'completed'
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-red-100 text-red-700'
                      }`}
                    >
                      {bkp.status} {bkp.encryptedExport ? '(AES-256)' : ''}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 font-mono-tabular">{bkp.totalRecords}</td>
                  <td className="py-2.5 px-3 font-mono-tabular text-[#64748B]">
                    {bkp.checksumSha256.slice(0, 16)}…
                  </td>
                  <td className="py-2.5 px-3 font-mono-tabular text-[#64748B]">
                    {bkp.retainUntilIso ? new Date(bkp.retainUntilIso).toLocaleDateString() : `${BACKUP_RETENTION_DAYS}d`}
                  </td>
                </tr>
              ))}
              {(!backupsPayload?.backups || backupsPayload.backups.length === 0) && (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-[#64748B]">
                    No exported snapshots recorded yet. Main Admin can create a verified snapshot above.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 5. 90-Day Tamper-Evident Security Logs Viewer */}
      <div className={`${cardCls} p-6 space-y-4`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-[#1E242B] dark:text-white">
              {isUr
                ? `90 دن کے چھیڑ چھاڑ سے محفوظ سیکیورٹی لاگز (${filteredLogs.length})`
                : `90-Day Tamper-Evident Security Logs (${filteredLogs.length})`}
            </h3>
            <p className="text-xs text-[#64748B]">
              Append-only SHA-256 chained audit records. Active logs within {SECURITY_LOG_RETENTION_DAYS} days cannot be modified or deleted.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={logSearch}
              onChange={(e) => setLogSearch(e.target.value)}
              placeholder="Filter event / summary..."
              className={inputCls}
            />
            <select
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value as typeof severityFilter)}
              className={inputCls}
            >
              <option value="all">All Severities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
            {isMainAdmin && (
              <button
                type="button"
                onClick={() =>
                  setPendingReauth({
                    label: `Purge ONLY expired security logs older than ${SECURITY_LOG_RETENTION_DAYS} days`,
                    onConfirm: async () => {
                      const active = auth.currentUser || user;
                      if (!active) return;
                      const headers = await getAdminHeaders(true, true);
                      const resp = await apiFetch('/api/admin/security/logs/prune-expired', {
                        method: 'POST',
                        headers,
                        credentials: 'same-origin',
                        body: JSON.stringify({}),
                      });
                      const data = (await resp.json().catch(() => ({}))) as {
                        ok?: boolean;
                        deletedMemory?: number;
                        deletedFirestore?: number;
                        error?: string;
                      };
                      if (!resp.ok || !data.ok) {
                        showToast(data.error || 'Prune failed.', 'error');
                        return;
                      }
                      showToast(
                        `Pruned ${(data.deletedMemory || 0) + (data.deletedFirestore || 0)} expired (>90d) log(s). Active 90-day logs preserved.`,
                        'info'
                      );
                      await fetchAll();
                    },
                  })
                }
                className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-[#E5E7EB] dark:border-white/10 text-xs font-medium text-[#64748B] hover:text-red-600"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Purge Expired (&gt;90d)</span>
              </button>
            )}
          </div>
        </div>

        <div className="divide-y divide-[#E5E7EB] dark:divide-white/10 max-h-96 overflow-y-auto border border-[#E5E7EB] dark:border-white/10 rounded-xl text-xs">
          {filteredLogs.slice(0, 50).map((entry) => (
            <div key={entry.logId} className="p-3.5 flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-[#EEF2FF] text-[#4338CA] dark:bg-[#6366F1]/20 dark:text-[#A5B4FC]">
                    {entry.severity}
                  </span>
                  <span className="font-mono-tabular font-semibold text-[#1E242B] dark:text-white">
                    {entry.eventType}
                  </span>
                  <span className="text-[11px] text-[#64748B]">
                    {entry.actorEmail} · {entry.outcome}
                  </span>
                </div>
                <p className="text-[#475569] dark:text-[#CBD5E1]">{entry.summary}</p>
              </div>
              <div className="text-right font-mono-tabular text-[11px] text-[#64748B] shrink-0">
                <div>{new Date(entry.createdAtIso).toLocaleString()}</div>
                <div>hash:{entry.entryHash.slice(0, 10)} · {entry.retentionDays}d</div>
              </div>
            </div>
          ))}
          {filteredLogs.length === 0 && (
            <p className="p-6 text-center text-[#64748B]">No security logs match this filter yet.</p>
          )}
        </div>
      </div>

      {/* Protected 10-Step Main-Admin Restore Modal */}
      {restoreModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleTriggerRestoreSubmit}
            className="max-w-xl w-full rounded-2xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10 p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-[#1E242B] dark:text-white">
                  10-Step Protected Main Admin Restore
                </h3>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Mandatory safeguards: Main Admin only, fresh reauth, SHA-256 verification, pre-restore snapshot, and allowlisted non-audit collections.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRestoreModalOpen(false)}
                className="text-xs text-[#64748B] hover:text-[#1E242B]"
              >
                Close
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <label className="block space-y-1">
                <span className="font-semibold">1. Select Verified Backup Snapshot (.json)</span>
                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E5E7EB] dark:border-white/10 cursor-pointer hover:border-[#6366F1]">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{restoreFileName || 'Choose backup file...'}</span>
                    <input
                      type="file"
                      accept="application/json,.json"
                      className="hidden"
                      onChange={async (ev) => {
                        const file = ev.target.files?.[0];
                        ev.target.value = '';
                        if (!file) return;
                        try {
                          const parsed = JSON.parse(await file.text()) as {
                            createdAtIso?: string;
                          };
                          setRestoreJsonPayload(parsed);
                          setRestoreFileName(file.name);
                          if (parsed.createdAtIso) {
                            setRestoreBackupDate(parsed.createdAtIso.slice(0, 10));
                          }
                        } catch {
                          showToast('Invalid JSON backup file.', 'error');
                        }
                      }}
                    />
                  </label>
                </div>
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="font-semibold">2. Backup Date (YYYY-MM-DD)</span>
                  <input
                    type="text"
                    required
                    value={restoreBackupDate}
                    onChange={(e) => setRestoreBackupDate(e.target.value)}
                    placeholder="2026-12-05"
                    className={`${inputCls} w-full font-mono-tabular`}
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-semibold">3. Decryption Passphrase (If encrypted)</span>
                  <input
                    type="password"
                    value={restorePassphrase}
                    onChange={(e) => setRestorePassphrase(e.target.value)}
                    placeholder="Leave blank if unencrypted"
                    className={`${inputCls} w-full`}
                  />
                </label>
              </div>

              <div className="space-y-1.5">
                <span className="font-semibold block">4. Collections Scope (Audit & Security Logs Locked)</span>
                <div className="flex flex-wrap gap-2">
                  {RESTORE_SAFE_COLLECTIONS.map((col) => {
                    const checked = restoreCollections.includes(col);
                    return (
                      <label
                        key={col}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#E5E7EB] dark:border-white/10 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setRestoreCollections((prev) =>
                              e.target.checked ? [...prev, col] : prev.filter((x) => x !== col)
                            )
                          }
                        />
                        <span className="font-mono-tabular">{col}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <label className="block space-y-1">
                <span className="font-semibold">
                  5. Type exact phrase: <code className="font-mono-tabular">RESTORE NIKZORAH DATA</code>
                </span>
                <input
                  type="text"
                  required
                  value={restoreConfirmPhrase}
                  onChange={(e) => setRestoreConfirmPhrase(e.target.value)}
                  placeholder="RESTORE NIKZORAH DATA"
                  className={`${inputCls} w-full font-mono-tabular`}
                />
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRestoreModalOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-[#E5E7EB] dark:border-white/10 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
              >
                Verify Reauth & Execute Restore
              </button>
            </div>
          </form>
        </div>
      )}

      <AdminReauthModal
        open={Boolean(pendingReauth)}
        actionLabel={pendingReauth?.label || 'Sensitive Main Admin Action'}
        onCancel={() => setPendingReauth(null)}
        onVerified={async () => {
          if (!pendingReauth) return;
          const act = pendingReauth;
          setPendingReauth(null);
          await act.onConfirm();
        }}
      />
    </div>
  );
};
