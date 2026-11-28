import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  Film,
  HardDrive,
  Image as ImageIcon,
  RefreshCw,
} from 'lucide-react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useApp } from '../../contexts/AppContext';
import { getAiCacheStatsService, type AiCacheStatsResponse } from '../../services/aiProductVisionService';
import type { AiProductJobDoc, PerformanceMetricDoc, ProductDoc } from '../../types/nikzorah';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export const PerformanceMonitorPanel: React.FC<{
  allProducts: ProductDoc[];
}> = ({ allProducts }) => {
  const { user, language: lang, t } = useApp();
  const [metrics, setMetrics] = useState<PerformanceMetricDoc[]>([]);
  const [jobs, setJobs] = useState<AiProductJobDoc[]>([]);
  const [cacheStats, setCacheStats] = useState<AiCacheStatsResponse | null>(null);
  const [loadingStats, setLoadingStats] = useState(false);

  const refreshCacheStats = async () => {
    if (!user) return;
    setLoadingStats(true);
    try {
      const stats = await getAiCacheStatsService(user);
      setCacheStats(stats);
    } catch {
      // Non-blocking
    } finally {
      setLoadingStats(false);
    }
  };

  useEffect(() => {
    const unsubMetrics = onSnapshot(
      query(collection(db, 'performanceMetrics'), orderBy('createdAt', 'desc'), limit(250)),
      (snap) => {
        setMetrics(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<PerformanceMetricDoc, 'id'>),
          }))
        );
      },
      () => {}
    );

    const unsubJobs = onSnapshot(
      query(collection(db, 'aiProductJobs'), orderBy('updatedAt', 'desc'), limit(60)),
      (snap) => {
        setJobs(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<AiProductJobDoc, 'id'>),
          }))
        );
      },
      () => {}
    );

    void refreshCacheStats();
    return () => {
      unsubMetrics();
      unsubJobs();
    };
  }, [user]);

  const computed = useMemo(() => {
    const imgUploads = metrics.filter((m) => m.metricType === 'image_upload');
    const vidUploads = metrics.filter((m) => m.metricType === 'video_upload');
    const aiRuns = metrics.filter((m) => m.metricType === 'ai_analysis' || m.metricType === 'ai_job');

    const imgOk = imgUploads.filter((m) => m.success);
    const vidOk = vidUploads.filter((m) => m.success);
    const aiOk = aiRuns.filter((m) => m.success);

    const avgImgMs =
      imgOk.length > 0 ? imgOk.reduce((s, m) => s + (m.durationMs || 0), 0) / imgOk.length : 0;
    const avgVidMs =
      vidOk.length > 0 ? vidOk.reduce((s, m) => s + (m.durationMs || 0), 0) / vidOk.length : 0;
    const avgAiMs =
      aiOk.length > 0 ? aiOk.reduce((s, m) => s + (m.durationMs || 0), 0) / aiOk.length : 0;

    const failedUploads = imgUploads.filter((m) => !m.success).length + vidUploads.filter((m) => !m.success).length;
    const failedAiJobs = jobs.filter((j) => j.status === 'Failed').length;
    const pendingJobs = jobs.filter((j) =>
      ['Queued', 'Uploading', 'Processing', 'Analyzing', 'Generating'].includes(j.status)
    ).length;

    const mediaBytesFromCatalog = allProducts.reduce((sum, p) => {
      const metaSum = (p.mediaMetadata || []).reduce(
        (mSum, item) => mSum + (item.sizeBytes || 0) + (item.thumbSizeBytes || 0),
        0
      );
      return sum + metaSum;
    }, 0);

    const mediaBytesFromUploads = metrics
      .filter((m) => m.success && (m.metricType === 'image_upload' || m.metricType === 'video_upload'))
      .reduce((sum, m) => sum + (m.bytesOriginal || 0) + (m.bytesOptimized || 0), 0);

    const recentErrors = metrics.filter((m) => !m.success).slice(0, 8);

    return {
      avgImgMs,
      avgVidMs,
      avgAiMs,
      imgCount: imgUploads.length,
      vidCount: vidUploads.length,
      aiCount: aiRuns.length,
      failedUploads,
      failedAiJobs,
      pendingJobs,
      totalMediaBytes: Math.max(mediaBytesFromCatalog, mediaBytesFromUploads),
      recentErrors,
    };
  }, [metrics, jobs, allProducts]);

  const panelCls =
    'rounded-2xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10';

  const kpiCards = [
    {
      label: lang === 'ur' ? 'تصویر اپلوڈ اوسط وقت' : 'Avg Image Upload Time',
      value: formatMs(computed.avgImgMs),
      sub: `${computed.imgCount} ${lang === 'ur' ? 'اپلوڈز' : 'uploads'}`,
      icon: ImageIcon,
      accent: 'text-[#6366F1]',
    },
    {
      label: lang === 'ur' ? 'ویڈیو اپلوڈ اوسط وقت' : 'Avg Video Upload Time',
      value: formatMs(computed.avgVidMs),
      sub: `${computed.vidCount} ${lang === 'ur' ? 'ویڈیوز' : 'videos'}`,
      icon: Film,
      accent: 'text-[#F06A28]',
    },
    {
      label: lang === 'ur' ? 'AI پراسیسنگ اوسط وقت' : 'Avg AI Processing Time',
      value: formatMs(computed.avgAiMs),
      sub: `${computed.aiCount} ${lang === 'ur' ? 'تجزیے' : 'runs'}`,
      icon: Cpu,
      accent: 'text-emerald-600',
    },
    {
      label: lang === 'ur' ? 'کیش ہٹ ریٹ' : 'AI Cache Hit Rate',
      value: cacheStats ? `${cacheStats.hitRatePct}%` : '—',
      sub: cacheStats
        ? `${cacheStats.cacheHits} hits / ${cacheStats.cacheMisses} misses`
        : lang === 'ur'
        ? 'لوڈ ہو رہا ہے'
        : 'Server cache',
      icon: Database,
      accent: 'text-sky-600',
    },
    {
      label: lang === 'ur' ? 'زیر التواء بیک گراؤنڈ جابز' : 'Pending Background Jobs',
      value: String(computed.pendingJobs),
      sub: `${jobs.length} ${lang === 'ur' ? 'کل جابز' : 'total tracked'}`,
      icon: Clock,
      accent: 'text-amber-600',
    },
    {
      label: lang === 'ur' ? 'ناکام اپلوڈز' : 'Failed Uploads',
      value: String(computed.failedUploads),
      sub: lang === 'ur' ? 'ری ٹرائی دستیاب ہے' : 'Recoverable via retry',
      icon: AlertCircle,
      accent: computed.failedUploads > 0 ? 'text-red-600' : 'text-emerald-600',
    },
    {
      label: lang === 'ur' ? 'ناکام AI جابز' : 'Failed AI Jobs',
      value: String(computed.failedAiJobs),
      sub: cacheStats ? `${cacheStats.apiErrors} API errs` : '—',
      icon: Activity,
      accent: computed.failedAiJobs > 0 ? 'text-red-600' : 'text-emerald-600',
    },
    {
      label: lang === 'ur' ? 'میڈیا اسٹوریج استعمال' : 'Tracked Media Storage',
      value: formatBytes(computed.totalMediaBytes),
      sub: lang === 'ur' ? 'اصل + ویب پی تھمب نیل' : 'Originals + WebP thumbs',
      icon: HardDrive,
      accent: 'text-[#64748B]',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#F06A28]">
            {t('admin.perfMonitorSubtitle') !== 'admin.perfMonitorSubtitle'
              ? t('admin.perfMonitorSubtitle')
              : 'Real Upload & AI Telemetry'}
          </p>
          <h2 className="text-xl font-semibold text-[#1E242B] dark:text-white mt-0.5">
            {lang === 'ur' ? 'پرفارمنس اور جاب مانیٹر' : 'Performance & Background Job Monitor'}
          </h2>
        </div>

        <button
          type="button"
          onClick={refreshCacheStats}
          disabled={loadingStats}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#E5E7EB] dark:border-white/10 bg-white dark:bg-[#161B22] text-[#1E242B] dark:text-white hover:border-[#6366F1] disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingStats ? 'animate-spin' : ''}`} />
          <span>{lang === 'ur' ? 'تازہ کریں' : 'Refresh Server Stats'}</span>
        </button>
      </div>

      {/* Real KPI Grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          return (
            <div key={card.label} className={`${panelCls} p-4 space-y-2`}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-[#64748B] dark:text-[#9CA3AF]">
                  {card.label}
                </span>
                <Icon className={`w-4 h-4 shrink-0 ${card.accent}`} />
              </div>
              <p className="text-xl font-semibold font-mono-tabular text-[#1E242B] dark:text-white" dir="ltr">
                {card.value}
              </p>
              <p className="text-[11px] text-[#64748B] truncate">{card.sub}</p>
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Background AI Jobs History */}
        <section className={`${panelCls} p-5 space-y-3`}>
          <h3 className="text-sm font-semibold text-[#1E242B] dark:text-white">
            {lang === 'ur' ? 'حالیہ AI بیک گراؤنڈ جابز' : 'Recent AI Background Jobs'} ({jobs.length})
          </h3>
          {jobs.length === 0 ? (
            <p className="text-xs text-[#64748B] py-4">
              {lang === 'ur'
                ? 'ابھی تک کوئی AI جاب ریکارڈ نہیں ہوئی۔'
                : 'No AI background jobs recorded yet. Run AI Product Manager to populate real metrics.'}
            </p>
          ) : (
            <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
              {jobs.map((job) => (
                <div
                  key={job.id}
                  className="p-3 rounded-xl border border-[#E5E7EB] dark:border-white/10 bg-[#F8F9FB] dark:bg-[#0D1117] flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-mono-tabular font-semibold text-[#1E242B] dark:text-white truncate" dir="ltr">
                      {job.jobId}
                    </p>
                    <p className="text-[11px] text-[#64748B] truncate mt-0.5">{job.stageLabel}</p>
                    {job.errorMessage && (
                      <p className="text-[11px] text-red-600 truncate mt-0.5">{job.errorMessage}</p>
                    )}
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <span
                      className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                        job.status === 'Completed'
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                          : job.status === 'Failed' || job.status === 'Cancelled'
                          ? 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300'
                          : 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                      }`}
                    >
                      {job.status}
                    </span>
                    <p className="text-[10px] font-mono-tabular text-[#64748B]" dir="ltr">
                      {job.cacheHit ? 'CACHE · ' : ''}
                      {formatMs(job.durationMs || 0)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* API & Upload Error Log */}
        <section className={`${panelCls} p-5 space-y-3`}>
          <h3 className="text-sm font-semibold text-[#1E242B] dark:text-white">
            {lang === 'ur' ? 'حالیہ اپلوڈ اور API خرابیاں' : 'API & Upload Error Stats'}
          </h3>
          {cacheStats?.lastError && (
            <div className="p-3 rounded-xl border border-amber-300 dark:border-amber-700/60 bg-amber-50/70 dark:bg-amber-950/25 text-xs">
              <p className="font-semibold text-amber-900 dark:text-amber-200">
                {lang === 'ur' ? 'آخری سرور Gemini خرابی:' : 'Last Server Gemini Error:'}
              </p>
              <p className="text-[11px] text-amber-800 dark:text-amber-300 mt-0.5 break-all">
                {cacheStats.lastError}
              </p>
            </div>
          )}
          {computed.recentErrors.length === 0 ? (
            <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400 py-4">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                {lang === 'ur'
                  ? 'حالیہ ریکارڈ میں کوئی ناکام اپلوڈ یا AI خرابی نہیں ہے۔'
                  : 'Zero failed upload or AI telemetry events recorded.'}
              </span>
            </div>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {computed.recentErrors.map((err) => (
                <div
                  key={err.id}
                  className="p-3 rounded-xl border border-red-200 dark:border-red-900/40 bg-red-50/50 dark:bg-red-950/20 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-tabular font-semibold text-red-700 dark:text-red-300" dir="ltr">
                      {err.metricType} · {err.errorCode || 'ERROR'}
                    </span>
                    <span className="font-mono-tabular text-[11px] text-[#64748B]" dir="ltr">
                      {formatMs(err.durationMs)}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#475569] dark:text-[#9CA3AF] break-words">
                    {err.errorMessage || 'Operation interrupted.'}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
