import crypto from 'crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import {
  ADMIN_REAUTH_MAX_AGE_SEC,
  MAX_ADMINS,
  PRIMARY_ADMIN_EMAIL,
  SECURITY_ALERT_TRIGGER_TYPES,
  SECURITY_LOG_RETENTION_DAYS,
  SECURITY_LOG_RETENTION_MS,
  SENSITIVE_FEATURE_KEYS,
  isMainAdminEmail,
  normalizeSecondaryAdminList,
  type SecurityAlertTriggerType,
  type SensitiveFeatureKey,
} from '../shared/businessPolicy.js';
import {
  firebaseConfig,
  fromFirestoreValue,
  requireMainAdminCaller,
  toFirestoreValue,
  verifyProductAdminCaller,
  verifyRecentAdminReauth,
  type VerifiedFirebaseUser,
} from './aiProductAssistant.js';
import { FieldValue, Timestamp, getAdminFirebaseServices } from './firebaseAdmin.js';
import { readAdminRegistry } from './adminTeam.js';
import { extractClientIp, getSecurityPostureConfigStatus } from './securityMiddleware.js';

function isTestRuntime(): boolean {
  return Boolean(process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV === 'test');
}

export type SecuritySeverity = 'low' | 'medium' | 'high' | 'critical';

export interface SecurityLogEntry {
  logId: string;
  eventType: SecurityAlertTriggerType | string;
  severity: SecuritySeverity;
  actorUid: string;
  actorEmail: string;
  targetPath: string;
  ipHint: string;
  summary: string;
  outcome: 'allowed' | 'blocked' | 'alert' | 'error';
  retentionDays: number;
  createdAtIso: string;
  retainUntilIso: string;
  prevHash: string;
  entryHash: string;
}

export interface EnrichedSecurityAlert {
  id: string;
  triggerType: SecurityAlertTriggerType | string;
  severity: SecuritySeverity;
  summary: string;
  actorEmail: string;
  actorUid: string;
  targetPath: string;
  ipHint: string;
  recipientEmails: string[];
  emailStatus: 'sent_webhook' | 'admin_center_only' | 'webhook_failed';
  whatsappManualUrl: string;
  whatsappManualText: string;
  occurrences: number;
  createdAtIso: string;
  status: 'open' | 'reviewed' | 'dismissed';
}

export interface FeatureBreakerState {
  feature: SensitiveFeatureKey;
  enabled: boolean;
  trippedAutomatically: boolean;
  reason: string;
  updatedAtIso: string;
  updatedByEmail: string;
}

const SENSITIVE_SCRUB_PATTERNS: RegExp[] = [
  /bearer\s+[a-z0-9._-]+/gi,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  /\b(password|passwd|pwd|secret|token|apikey|api_key|passphrase|otp|pin|cvv|cvc|session_secret|private_key)\s*[:=]\s*[^\s,;]+/gi,
  /\b(?:\d[ -]*?){13,19}\b/g,
  /(AIza[0-9A-Za-z\-_]{20,}|vercel_blob_rw_[A-Za-z0-9_-]+)/g,
];

export function scrubSensitiveSecurityText(raw: unknown, maxLen = 420): string {
  let text = typeof raw === 'string' ? raw : String(raw ?? '');
  text = text.replace(/[\r\n\t\0]+/g, ' ').trim();
  for (const rx of SENSITIVE_SCRUB_PATTERNS) {
    text = text.replace(rx, '[REDACTED]');
  }
  return text.slice(0, maxLen);
}

export function maskIpForSecurityLog(ip: string): string {
  const clean = String(ip || '').trim();
  if (!clean || clean === 'unknown') return 'unknown';
  if (clean.includes('.')) {
    const parts = clean.split('.');
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.${parts[2]}.x`;
    }
  }
  if (clean.includes(':')) {
    const parts = clean.split(':').filter(Boolean);
    return `${parts.slice(0, 3).join(':')}::`;
  }
  return clean.slice(0, 24);
}

function getFirestoreBaseUrl(): string {
  const projectId = firebaseConfig.projectId;
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(dbId)}`;
}

function getDocName(collectionName: string, docId: string): string {
  const projectId = firebaseConfig.projectId;
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  return `projects/${projectId}/databases/${dbId}/documents/${collectionName}/${docId}`;
}

export function computeSecurityLogHash(
  prevHash: string,
  entry: Omit<SecurityLogEntry, 'prevHash' | 'entryHash'>
): string {
  const canonical = [
    prevHash,
    entry.logId,
    entry.createdAtIso,
    entry.retainUntilIso,
    entry.eventType,
    entry.severity,
    entry.actorUid,
    entry.actorEmail,
    entry.targetPath,
    entry.outcome,
    entry.summary,
  ].join('|');
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function verifySecurityLogChain(
  chronologicalLogs: SecurityLogEntry[]
): { intact: boolean; checkedCount: number; brokenLogId?: string } {
  let expectedPrev = 'GENESIS';
  for (const entry of chronologicalLogs) {
    if (entry.prevHash !== expectedPrev) {
      return { intact: false, checkedCount: chronologicalLogs.length, brokenLogId: entry.logId };
    }
    const recomputed = computeSecurityLogHash(entry.prevHash, {
      logId: entry.logId,
      eventType: entry.eventType,
      severity: entry.severity,
      actorUid: entry.actorUid,
      actorEmail: entry.actorEmail,
      targetPath: entry.targetPath,
      ipHint: entry.ipHint,
      summary: entry.summary,
      outcome: entry.outcome,
      retentionDays: entry.retentionDays,
      createdAtIso: entry.createdAtIso,
      retainUntilIso: entry.retainUntilIso,
    });
    if (recomputed !== entry.entryHash) {
      return { intact: false, checkedCount: chronologicalLogs.length, brokenLogId: entry.logId };
    }
    expectedPrev = entry.entryHash;
  }
  return { intact: true, checkedCount: chronologicalLogs.length };
}

export function resolveVerifiedAdminAlertRecipients(
  secondaryAdminEmails?: readonly string[]
): string[] {
  const cleanSecondary = normalizeSecondaryAdminList(secondaryAdminEmails);
  return [PRIMARY_ADMIN_EMAIL, ...cleanSecondary].slice(0, MAX_ADMINS);
}

export function buildSanitizedWhatsAppAlertShare(alert: {
  triggerType: string;
  severity: string;
  summary: string;
  createdAtIso: string;
}): { text: string; url: string } {
  const cleanSummary = scrubSensitiveSecurityText(alert.summary, 240);
  const text = [
    `[NikZorah Security Alert - ${String(alert.severity).toUpperCase()}]`,
    `Event: ${alert.triggerType}`,
    `Time: ${alert.createdAtIso}`,
    `Summary: ${cleanSummary}`,
    'Review details inside the NikZorah Admin Security Center.',
  ].join('\n');
  return {
    text,
    url: `https://wa.me/923065257564?text=${encodeURIComponent(text)}`,
  };
}

export function detectUnusualProductMutation(params: {
  existingProduct?: Record<string, unknown> | null;
  nextProduct: Record<string, unknown>;
}): { suspicious: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const nextPrice = Number(params.nextProduct.retailPrice ?? 0);
  const nextSale =
    params.nextProduct.salePrice !== undefined ? Number(params.nextProduct.salePrice) : undefined;
  const nextStock = Number(params.nextProduct.stockQuantity ?? 0);
  const isPublished = params.nextProduct.published === true;

  if (isPublished && Number.isFinite(nextPrice) && nextPrice <= 0) {
    reasons.push('Published product retailPrice set to PKR 0 or negative.');
  }

  if (
    nextSale !== undefined &&
    Number.isFinite(nextSale) &&
    Number.isFinite(nextPrice) &&
    nextPrice > 0 &&
    nextSale > 0 &&
    nextSale < nextPrice * 0.25
  ) {
    reasons.push(
      `Sale price PKR ${nextSale} is under 25% of retail price PKR ${nextPrice} (>75% discount anomaly).`
    );
  }

  if (params.existingProduct) {
    const prevPrice = Number(params.existingProduct.retailPrice ?? 0);
    const prevStock = Number(params.existingProduct.stockQuantity ?? 0);
    if (prevPrice > 0 && Number.isFinite(nextPrice) && nextPrice < prevPrice * 0.45) {
      reasons.push(
        `Sudden price drop >55%: PKR ${prevPrice} -> PKR ${nextPrice}.`
      );
    }
    if (Number.isFinite(prevStock) && Number.isFinite(nextStock)) {
      if (nextStock - prevStock >= 500) {
        reasons.push(`Sudden stock jump +${nextStock - prevStock} units.`);
      } else if (prevStock >= 50 && nextStock === 0) {
        reasons.push(`High stock (${prevStock} units) wiped to 0 in a single edit.`);
      }
    }
  }

  return {
    suspicious: reasons.length > 0,
    reasons,
  };
}

export class SecurityMonitoringStore {
  private readonly nowFn: () => number;
  private readonly logs: SecurityLogEntry[] = [];
  private readonly alerts: EnrichedSecurityAlert[] = [];
  private readonly dedupeAlertAt = new Map<string, number>();
  private readonly breakers = new Map<SensitiveFeatureKey, FeatureBreakerState>();
  private readonly anomalyBurstByIpFeature = new Map<string, number[]>();
  private readonly pendingWrites = new Set<Promise<void>>();
  private hydratedAtMs = 0;
  private hydratingPromise: Promise<void> | null = null;
  private lastHash = 'GENESIS';

  constructor(options?: { nowFn?: () => number }) {
    this.nowFn = options?.nowFn || (() => Date.now());
    const nowIso = new Date(this.nowFn()).toISOString();
    for (const key of SENSITIVE_FEATURE_KEYS) {
      this.breakers.set(key, {
        feature: key,
        enabled: true,
        trippedAutomatically: false,
        reason: 'Operating normally',
        updatedAtIso: nowIso,
        updatedByEmail: PRIMARY_ADMIN_EMAIL,
      });
    }
  }

  private trackWrite(promise: Promise<unknown>): void {
    const wrapped = promise.then(() => undefined, () => undefined);
    this.pendingWrites.add(wrapped);
    void wrapped.finally(() => {
      this.pendingWrites.delete(wrapped);
    });
  }

  public async flushPersistence(): Promise<void> {
    if (this.pendingWrites.size === 0) return;
    await Promise.allSettled(Array.from(this.pendingWrites));
  }

  public async ensureHydrated(force = false): Promise<void> {
    if (isTestRuntime() || !firebaseConfig.projectId) return;
    const now = this.nowFn();
    if (!force && this.hydratedAtMs > 0 && now - this.hydratedAtMs < 30_000) {
      return;
    }
    if (this.hydratingPromise) {
      return this.hydratingPromise;
    }

    const services = getAdminFirebaseServices();
    if (!services.ok) return;

    this.hydratingPromise = (async () => {
      try {
        // 1. Hydrate feature circuit breakers
        const controlsSnap = await services.firestore.collection('securityControls').get();
        for (const docSnap of controlsSnap.docs) {
          const key = docSnap.id as SensitiveFeatureKey;
          if (!SENSITIVE_FEATURE_KEYS.includes(key)) continue;
          const d = docSnap.data() || {};
          this.breakers.set(key, {
            feature: key,
            enabled: d.enabled !== false,
            trippedAutomatically: Boolean(d.trippedAutomatically),
            reason: String(d.reason || 'Operating normally'),
            updatedAtIso:
              d.updatedAt && typeof d.updatedAt.toDate === 'function'
                ? d.updatedAt.toDate().toISOString()
                : String(d.updatedAtIso || new Date().toISOString()),
            updatedByEmail: String(d.updatedByEmail || PRIMARY_ADMIN_EMAIL),
          });
        }

        // 2. Hydrate recent security logs if local ring buffer is empty on cold start
        if (this.logs.length === 0) {
          const logsSnap = await services.firestore
            .collection('securityLogs')
            .orderBy('createdAt', 'desc')
            .limit(100)
            .get();
          const hydratedLogs: SecurityLogEntry[] = logsSnap.docs
            .map((docSnap) => {
              const d = docSnap.data() || {};
              const createdAtIso =
                d.createdAt && typeof d.createdAt.toDate === 'function'
                  ? d.createdAt.toDate().toISOString()
                  : String(d.createdAtIso || new Date().toISOString());
              const retainUntilIso =
                d.retainUntil && typeof d.retainUntil.toDate === 'function'
                  ? d.retainUntil.toDate().toISOString()
                  : String(d.retainUntilIso || '');
              return {
                logId: String(d.logId || docSnap.id),
                eventType: String(d.eventType || 'security_event'),
                severity: (d.severity as SecuritySeverity) || 'low',
                actorUid: String(d.actorUid || ''),
                actorEmail: String(d.actorEmail || ''),
                targetPath: String(d.targetPath || ''),
                ipHint: String(d.ipHint || ''),
                summary: String(d.summary || ''),
                outcome: (d.outcome as SecurityLogEntry['outcome']) || 'alert',
                retentionDays: Number(d.retentionDays || SECURITY_LOG_RETENTION_DAYS),
                createdAtIso,
                retainUntilIso,
                prevHash: String(d.prevHash || ''),
                entryHash: String(d.entryHash || ''),
              };
            })
            .reverse();
          if (hydratedLogs.length > 0) {
            this.logs.push(...hydratedLogs);
            const newest = hydratedLogs[hydratedLogs.length - 1];
            if (newest?.entryHash) {
              this.lastHash = newest.entryHash;
            }
          }
        }

        // 3. Hydrate open/recent security alerts on cold start
        if (this.alerts.length === 0) {
          const alertsSnap = await services.firestore
            .collection('securityAlerts')
            .orderBy('createdAt', 'desc')
            .limit(60)
            .get();
          for (const docSnap of alertsSnap.docs) {
            const d = docSnap.data() || {};
            const createdAtIso =
              d.createdAt && typeof d.createdAt.toDate === 'function'
                ? d.createdAt.toDate().toISOString()
                : String(d.createdAtIso || new Date().toISOString());
            const summary = String(d.summary || '');
            const triggerType = String(d.triggerType || d.alertType || 'security_event');
            const severity = (d.severity as SecuritySeverity) || 'medium';
            const wa = buildSanitizedWhatsAppAlertShare({ triggerType, severity, summary, createdAtIso });
            this.alerts.push({
              id: docSnap.id,
              triggerType,
              severity,
              summary,
              actorEmail: String(d.actorEmail || 'system'),
              actorUid: String(d.actorUid || 'system'),
              targetPath: String(d.targetPath || ''),
              ipHint: String(d.ipHint || 'unknown'),
              recipientEmails: Array.isArray(d.recipientEmails)
                ? d.recipientEmails.map(String)
                : [PRIMARY_ADMIN_EMAIL],
              emailStatus:
                d.emailStatus === 'sent_webhook' || d.emailStatus === 'webhook_failed'
                  ? d.emailStatus
                  : 'admin_center_only',
              whatsappManualUrl: String(d.whatsappManualUrl || wa.url),
              whatsappManualText: String(d.whatsappManualText || wa.text),
              occurrences: Number(d.occurrences || 1),
              createdAtIso,
              status:
                d.status === 'reviewed' || d.status === 'dismissed' ? d.status : 'open',
            });
          }
        }

        this.hydratedAtMs = this.nowFn();
      } catch {
        // Keep in-memory state available on transient Firestore outages
      } finally {
        this.hydratingPromise = null;
      }
    })();

    return this.hydratingPromise;
  }

  public async persistFeatureControl(state: FeatureBreakerState, idToken?: string): Promise<void> {
    if (!firebaseConfig.projectId) return;
    if (!isTestRuntime()) {
      const services = getAdminFirebaseServices();
      if (services.ok) {
        try {
          await services.firestore.collection('securityControls').doc(state.feature).set(
            {
              feature: state.feature,
              enabled: state.enabled,
              trippedAutomatically: state.trippedAutomatically,
              reason: state.reason,
              updatedAtIso: state.updatedAtIso,
              updatedByEmail: state.updatedByEmail,
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
          return;
        } catch {
          // Fall back cleanly if REST token provided
        }
      }
    }

    if (idToken) {
      await fetch(`${getFirestoreBaseUrl()}/documents:commit`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          writes: [
            {
              update: {
                name: getDocName('securityControls', state.feature),
                fields: {
                  feature: toFirestoreValue(state.feature),
                  enabled: toFirestoreValue(state.enabled),
                  trippedAutomatically: toFirestoreValue(state.trippedAutomatically),
                  reason: toFirestoreValue(state.reason),
                  updatedAtIso: toFirestoreValue(state.updatedAtIso),
                  updatedByEmail: toFirestoreValue(state.updatedByEmail),
                },
              },
              updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            },
          ],
        }),
      }).catch(() => undefined);
    }
  }

  public recordLog(params: {
    eventType: SecurityAlertTriggerType | string;
    severity: SecuritySeverity;
    actorUid?: string;
    actorEmail?: string;
    targetPath?: string;
    clientIp?: string;
    summary: string;
    outcome?: 'allowed' | 'blocked' | 'alert' | 'error';
    idToken?: string;
    createdAtMsOverride?: number;
  }): SecurityLogEntry {
    const nowMs = params.createdAtMsOverride ?? this.nowFn();
    const createdAtIso = new Date(nowMs).toISOString();
    const retainUntilIso = new Date(nowMs + SECURITY_LOG_RETENTION_MS).toISOString();
    const logId = `seclog_${nowMs}_${crypto.randomBytes(5).toString('hex')}`;

    const baseEntry: Omit<SecurityLogEntry, 'prevHash' | 'entryHash'> = {
      logId,
      eventType: String(params.eventType || 'security_event').slice(0, 80),
      severity: params.severity,
      actorUid: String(params.actorUid || 'system').slice(0, 128),
      actorEmail: scrubSensitiveSecurityText(params.actorEmail || 'system', 160),
      targetPath: scrubSensitiveSecurityText(params.targetPath || '', 180),
      ipHint: maskIpForSecurityLog(params.clientIp || 'unknown'),
      summary: scrubSensitiveSecurityText(params.summary, 420),
      outcome: params.outcome || 'alert',
      retentionDays: SECURITY_LOG_RETENTION_DAYS,
      createdAtIso,
      retainUntilIso,
    };

    const prevHash = this.lastHash;
    const entryHash = computeSecurityLogHash(prevHash, baseEntry);
    this.lastHash = entryHash;

    const fullEntry: SecurityLogEntry = {
      ...baseEntry,
      prevHash,
      entryHash,
    };

    this.logs.push(fullEntry);
    if (this.logs.length > 2000) {
      this.logs.shift();
    }

    if (firebaseConfig.projectId) {
      let wroteViaAdminSdk = false;
      if (!isTestRuntime()) {
        const services = getAdminFirebaseServices();
        if (services.ok) {
          wroteViaAdminSdk = true;
          this.trackWrite(
            services.firestore
              .collection('securityLogs')
              .doc(fullEntry.logId)
              .create({
                logId: fullEntry.logId,
                eventType: fullEntry.eventType,
                severity: fullEntry.severity,
                actorUid: fullEntry.actorUid,
                actorEmail: fullEntry.actorEmail,
                targetPath: fullEntry.targetPath,
                ipHint: fullEntry.ipHint,
                summary: fullEntry.summary,
                outcome: fullEntry.outcome,
                retentionDays: fullEntry.retentionDays,
                retainUntil: Timestamp.fromDate(new Date(fullEntry.retainUntilIso)),
                prevHash: fullEntry.prevHash,
                entryHash: fullEntry.entryHash,
                createdAt: FieldValue.serverTimestamp(),
              })
          );
        }
      }

      if (!wroteViaAdminSdk && params.idToken) {
        const fields: Record<string, unknown> = {
          logId: toFirestoreValue(fullEntry.logId),
          eventType: toFirestoreValue(fullEntry.eventType),
          severity: toFirestoreValue(fullEntry.severity),
          actorUid: toFirestoreValue(fullEntry.actorUid),
          actorEmail: toFirestoreValue(fullEntry.actorEmail),
          targetPath: toFirestoreValue(fullEntry.targetPath),
          ipHint: toFirestoreValue(fullEntry.ipHint),
          summary: toFirestoreValue(fullEntry.summary),
          outcome: toFirestoreValue(fullEntry.outcome),
          retentionDays: toFirestoreValue(fullEntry.retentionDays),
          retainUntil: { timestampValue: fullEntry.retainUntilIso },
          prevHash: toFirestoreValue(fullEntry.prevHash),
          entryHash: toFirestoreValue(fullEntry.entryHash),
        };
        this.trackWrite(
          fetch(`${getFirestoreBaseUrl()}/documents:commit`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${params.idToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              writes: [
                {
                  update: {
                    name: getDocName('securityLogs', fullEntry.logId),
                    fields,
                  },
                  currentDocument: { exists: false },
                  updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
                },
              ],
            }),
          })
        );
      }
    }

    return fullEntry;
  }

  public getLogsNewestFirst(limit = 100): SecurityLogEntry[] {
    return [...this.logs].reverse().slice(0, Math.max(1, limit));
  }

  public getChronologicalLogs(): SecurityLogEntry[] {
    return [...this.logs];
  }

  public pruneExpiredLogs(caller: Pick<VerifiedFirebaseUser, 'email' | 'isMainAdmin'>):
    | { ok: true; deletedCount: number; retainedCount: number }
    | { ok: false; status: 403; code: string; error: string } {
    if (caller.isMainAdmin !== true || !isMainAdminEmail(caller.email)) {
      return {
        ok: false,
        status: 403,
        code: 'MAIN_ADMIN_ONLY',
        error: 'Only the Main Admin may prune expired logs older than 90 days.',
      };
    }

    const nowMs = this.nowFn();
    let deletedCount = 0;
    const kept: SecurityLogEntry[] = [];
    for (const log of this.logs) {
      const retainMs = Date.parse(log.retainUntilIso);
      if (Number.isFinite(retainMs) && retainMs < nowMs) {
        deletedCount += 1;
      } else {
        kept.push(log);
      }
    }

    this.logs.length = 0;
    this.logs.push(...kept);

    return { ok: true, deletedCount, retainedCount: this.logs.length };
  }

  public async raiseAlert(params: {
    triggerType: SecurityAlertTriggerType | string;
    severity: SecuritySeverity;
    summary: string;
    actorUid?: string;
    actorEmail?: string;
    targetPath?: string;
    clientIp?: string;
    idToken?: string;
    secondaryAdminEmails?: readonly string[];
  }): Promise<EnrichedSecurityAlert> {
    const nowMs = this.nowFn();
    const nowIso = new Date(nowMs).toISOString();
    const recipients = resolveVerifiedAdminAlertRecipients(params.secondaryAdminEmails);
    const dedupeKey = `${params.triggerType}:${scrubSensitiveSecurityText(params.actorEmail || '', 80)}:${scrubSensitiveSecurityText(params.targetPath || '', 80)}`;
    const prevAt = this.dedupeAlertAt.get(dedupeKey) || 0;

    if (nowMs - prevAt < 60_000) {
      const existing = this.alerts.find(
        (a) =>
          a.triggerType === params.triggerType &&
          a.targetPath === scrubSensitiveSecurityText(params.targetPath || '', 180)
      );
      if (existing) {
        existing.occurrences += 1;
        return existing;
      }
    }
    this.dedupeAlertAt.set(dedupeKey, nowMs);

    const cleanSummary = scrubSensitiveSecurityText(params.summary, 400);
    const waShare = buildSanitizedWhatsAppAlertShare({
      triggerType: params.triggerType,
      severity: params.severity,
      summary: cleanSummary,
      createdAtIso: nowIso,
    });

    let emailStatus: EnrichedSecurityAlert['emailStatus'] = 'admin_center_only';
    const webhookUrl = (process.env.SECURITY_ALERT_EMAIL_WEBHOOK_URL || '').trim();
    if (webhookUrl && (webhookUrl.startsWith('https://') || webhookUrl.startsWith('http://'))) {
      try {
        const hookResp = await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            brand: 'NikZorah Group of Companies',
            triggerType: params.triggerType,
            severity: params.severity,
            recipients,
            summary: cleanSummary,
            targetPath: scrubSensitiveSecurityText(params.targetPath || '', 180),
            createdAtIso: nowIso,
          }),
        });
        emailStatus = hookResp.ok ? 'sent_webhook' : 'webhook_failed';
      } catch {
        emailStatus = 'webhook_failed';
      }
    }

    const alert: EnrichedSecurityAlert = {
      id: `nzalert_${nowMs}_${crypto.randomBytes(4).toString('hex')}`,
      triggerType: params.triggerType,
      severity: params.severity,
      summary: cleanSummary,
      actorUid: String(params.actorUid || 'system').slice(0, 128),
      actorEmail: scrubSensitiveSecurityText(params.actorEmail || 'system', 160),
      targetPath: scrubSensitiveSecurityText(params.targetPath || '', 180),
      ipHint: maskIpForSecurityLog(params.clientIp || 'unknown'),
      recipientEmails: recipients,
      emailStatus,
      whatsappManualUrl: waShare.url,
      whatsappManualText: waShare.text,
      occurrences: 1,
      createdAtIso: nowIso,
      status: 'open',
    };

    this.alerts.unshift(alert);
    if (this.alerts.length > 250) {
      this.alerts.length = 250;
    }

    this.recordLog({
      eventType: params.triggerType,
      severity: params.severity,
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      targetPath: params.targetPath,
      clientIp: params.clientIp,
      summary: cleanSummary,
      outcome: 'alert',
      idToken: params.idToken,
    });

    if (firebaseConfig.projectId) {
      let wroteAlert = false;
      if (!isTestRuntime()) {
        const services = getAdminFirebaseServices();
        if (services.ok) {
          wroteAlert = true;
          await services.firestore
            .collection('securityAlerts')
            .doc(alert.id)
            .set({
              alertType: alert.triggerType,
              triggerType: alert.triggerType,
              severity: alert.severity,
              actorEmail: alert.actorEmail,
              actorUid: alert.actorUid,
              targetPath: alert.targetPath,
              ipHint: alert.ipHint,
              summary: alert.summary,
              status: alert.status,
              recipientEmails: alert.recipientEmails,
              emailStatus: alert.emailStatus,
              occurrences: alert.occurrences,
              createdAtIso: alert.createdAtIso,
              createdAt: FieldValue.serverTimestamp(),
            })
            .catch(() => undefined);
        }
      }
      if (!wroteAlert && params.idToken) {
        await fetch(`${getFirestoreBaseUrl()}/documents:commit`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${params.idToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            writes: [
              {
                update: {
                  name: getDocName('securityAlerts', alert.id),
                  fields: {
                    alertType: toFirestoreValue(alert.triggerType),
                    severity: toFirestoreValue(alert.severity),
                    actorEmail: toFirestoreValue(alert.actorEmail),
                    actorUid: toFirestoreValue(alert.actorUid),
                    summary: toFirestoreValue(alert.summary),
                    status: toFirestoreValue(alert.status),
                  },
                },
                currentDocument: { exists: false },
                updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
              },
            ],
          }),
        }).catch(() => undefined);
      }
    }

    await this.flushPersistence();
    return alert;
  }

  public getAlerts(limit = 50): EnrichedSecurityAlert[] {
    return this.alerts.slice(0, Math.max(1, limit));
  }

  public isFeatureEnabled(feature: SensitiveFeatureKey): boolean {
    return this.breakers.get(feature)?.enabled !== false;
  }

  public getFeatureControls(): FeatureBreakerState[] {
    return Array.from(this.breakers.values());
  }

  public tripFeatureBreaker(params: {
    feature: SensitiveFeatureKey;
    reason: string;
    actorEmail?: string;
    actorUid?: string;
    idToken?: string;
    automatic?: boolean;
  }): FeatureBreakerState {
    const nowIso = new Date(this.nowFn()).toISOString();
    const state: FeatureBreakerState = {
      feature: params.feature,
      enabled: false,
      trippedAutomatically: params.automatic !== false,
      reason: scrubSensitiveSecurityText(params.reason, 280),
      updatedAtIso: nowIso,
      updatedByEmail: scrubSensitiveSecurityText(params.actorEmail || 'system_guard', 160),
    };
    this.breakers.set(params.feature, state);
    this.trackWrite(this.persistFeatureControl(state, params.idToken));

    void this.raiseAlert({
      triggerType: 'api_abuse_burst',
      severity: 'high',
      actorUid: params.actorUid || 'system_guard',
      actorEmail: params.actorEmail || 'system_guard',
      targetPath: `securityControls/${params.feature}`,
      summary: `Sensitive feature "${params.feature}" temporarily paused for protection (${state.reason}). Public storefront browsing remains active. Main Admin review required to restore.`,
      idToken: params.idToken,
    });

    return state;
  }

  public setFeatureEnabledByMainAdmin(params: {
    caller: VerifiedFirebaseUser;
    feature: SensitiveFeatureKey;
    enabled: boolean;
    reason: string;
    nowSec?: number;
  }):
    | { ok: true; state: FeatureBreakerState }
    | { ok: false; status: 400 | 403; code: string; error: string } {
    if (params.caller.isMainAdmin !== true || !isMainAdminEmail(params.caller.email)) {
      return {
        ok: false,
        status: 403,
        code: 'MAIN_ADMIN_ONLY',
        error: 'Only the Main Admin may pause or restore sensitive feature controls.',
      };
    }

    const reauth = verifyRecentAdminReauth(params.caller, ADMIN_REAUTH_MAX_AGE_SEC, params.nowSec);
    if (reauth.ok === false) {
      return {
        ok: false,
        status: 403,
        code: reauth.code,
        error: reauth.error,
      };
    }

    if (!SENSITIVE_FEATURE_KEYS.includes(params.feature)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_FEATURE_KEY',
        error: 'Unknown sensitive feature control key.',
      };
    }

    const nowIso = new Date(this.nowFn()).toISOString();
    const nextState: FeatureBreakerState = {
      feature: params.feature,
      enabled: params.enabled,
      trippedAutomatically: false,
      reason: scrubSensitiveSecurityText(
        params.reason || (params.enabled ? 'Restored after Main Admin review' : 'Paused by Main Admin'),
        280
      ),
      updatedAtIso: nowIso,
      updatedByEmail: params.caller.email,
    };
    this.breakers.set(params.feature, nextState);
    this.trackWrite(this.persistFeatureControl(nextState, params.caller.idToken));

    this.recordLog({
      eventType: 'api_abuse_burst',
      severity: 'medium',
      actorUid: params.caller.uid,
      actorEmail: params.caller.email,
      targetPath: `securityControls/${params.feature}`,
      summary: `Main Admin set feature "${params.feature}" enabled=${params.enabled} (${nextState.reason}).`,
      outcome: 'allowed',
      idToken: params.caller.idToken,
    });

    return { ok: true, state: nextState };
  }

  public recordSevereAnomalyBurst(params: {
    feature: SensitiveFeatureKey;
    ip: string;
    reason: string;
    threshold?: number;
  }): { tripped: boolean; count: number } {
    const threshold = Math.max(2, params.threshold ?? 4);
    const now = this.nowFn();
    const cutoff = now - 5 * 60 * 1000;
    const key = `${params.feature}:${params.ip}`;
    const list = (this.anomalyBurstByIpFeature.get(key) || []).filter((ts) => ts > cutoff);
    list.push(now);
    this.anomalyBurstByIpFeature.set(key, list);
    if (list.length >= threshold && this.isFeatureEnabled(params.feature)) {
      this.tripFeatureBreaker({
        feature: params.feature,
        reason: params.reason,
        automatic: true,
      });
      return { tripped: true, count: list.length };
    }
    return { tripped: false, count: list.length };
  }
}

export const defaultSecurityMonitoring = new SecurityMonitoringStore();

export function requireFeatureEnabled(
  feature: SensitiveFeatureKey,
  store: SecurityMonitoringStore = defaultSecurityMonitoring
): RequestHandler {
  return (_req: Request, res: Response, next: NextFunction): void => {
    const check = () => {
      if (!store.isFeatureEnabled(feature)) {
        res.status(503).json({
          success: false,
          ok: false,
          code: 'FEATURE_TEMPORARILY_PAUSED',
          feature,
          error:
            'This sensitive feature is temporarily paused for security review. Storefront browsing remains available.',
        });
        return;
      }
      next();
    };

    if (isTestRuntime()) {
      check();
      return;
    }

    void store.ensureHydrated().catch(() => undefined).then(check);
  };
}

export async function handleGetSecurityLogs(req: Request, res: Response): Promise<void> {
  const caller = await requireMainAdminCaller(req, res);
  if (!caller) return;

  await defaultSecurityMonitoring.ensureHydrated(true);

  let secondaryEmails: string[] = [];
  let firestoreLogs: SecurityLogEntry[] = [];
  if (firebaseConfig.projectId) {
    const reg = await readAdminRegistry(caller.idToken).catch(() => null);
    if (reg) secondaryEmails = reg.secondaryAdminEmails;

    let readViaAdminSdk = false;
    if (!isTestRuntime()) {
      const services = getAdminFirebaseServices();
      if (services.ok) {
        readViaAdminSdk = true;
        try {
          const snap = await services.firestore
            .collection('securityLogs')
            .orderBy('createdAt', 'desc')
            .limit(80)
            .get();
          firestoreLogs = snap.docs.map((docSnap) => {
            const parsed = docSnap.data() || {};
            const createdIso =
              parsed.createdAt && typeof parsed.createdAt.toDate === 'function'
                ? parsed.createdAt.toDate().toISOString()
                : String(parsed.createdAtIso || new Date().toISOString());
            const retainIso =
              parsed.retainUntil && typeof parsed.retainUntil.toDate === 'function'
                ? parsed.retainUntil.toDate().toISOString()
                : String(parsed.retainUntilIso || '');
            return {
              logId: String(parsed.logId || docSnap.id),
              eventType: String(parsed.eventType || 'security_event'),
              severity: (parsed.severity as SecuritySeverity) || 'low',
              actorUid: String(parsed.actorUid || ''),
              actorEmail: String(parsed.actorEmail || ''),
              targetPath: String(parsed.targetPath || ''),
              ipHint: String(parsed.ipHint || ''),
              summary: String(parsed.summary || ''),
              outcome: (parsed.outcome as SecurityLogEntry['outcome']) || 'alert',
              retentionDays: Number(parsed.retentionDays || SECURITY_LOG_RETENTION_DAYS),
              createdAtIso: createdIso,
              retainUntilIso: retainIso,
              prevHash: String(parsed.prevHash || ''),
              entryHash: String(parsed.entryHash || ''),
            };
          });
        } catch {
          firestoreLogs = [];
        }
      }
    }

    if (!readViaAdminSdk) {
      try {
        const resp = await fetch(
          `${getFirestoreBaseUrl()}/documents/securityLogs?pageSize=80`,
          { headers: { Authorization: `Bearer ${caller.idToken}` } }
        );
        if (resp.ok) {
          const data = (await resp.json()) as {
            documents?: Array<{ name?: string; fields?: Record<string, unknown> }>;
          };
          firestoreLogs = (data.documents || []).map((doc) => {
            const parsed: Record<string, unknown> = {};
            for (const [k, v] of Object.entries(doc.fields || {})) {
              parsed[k] = fromFirestoreValue(v);
            }
            return {
              logId: String(parsed.logId || doc.name?.split('/').pop() || ''),
              eventType: String(parsed.eventType || 'security_event'),
              severity: (parsed.severity as SecuritySeverity) || 'low',
              actorUid: String(parsed.actorUid || ''),
              actorEmail: String(parsed.actorEmail || ''),
              targetPath: String(parsed.targetPath || ''),
              ipHint: String(parsed.ipHint || ''),
              summary: String(parsed.summary || ''),
              outcome: (parsed.outcome as SecurityLogEntry['outcome']) || 'alert',
              retentionDays: Number(parsed.retentionDays || SECURITY_LOG_RETENTION_DAYS),
              createdAtIso: String(parsed.createdAt || new Date().toISOString()),
              retainUntilIso: String(parsed.retainUntil || ''),
              prevHash: String(parsed.prevHash || ''),
              entryHash: String(parsed.entryHash || ''),
            };
          });
        }
      } catch {
        firestoreLogs = [];
      }
    }
  }

  const byId = new Map<string, SecurityLogEntry>();
  for (const row of [...firestoreLogs, ...defaultSecurityMonitoring.getLogsNewestFirst(100)]) {
    if (row.logId && !byId.has(row.logId)) {
      byId.set(row.logId, row);
    }
  }
  const merged = Array.from(byId.values()).sort((a, b) =>
    b.createdAtIso.localeCompare(a.createdAtIso)
  );
  const chainStatus = verifySecurityLogChain(defaultSecurityMonitoring.getChronologicalLogs());

  res.json({
    ok: true,
    isMainAdmin: caller.isMainAdmin === true || isMainAdminEmail(caller.email),
    retentionPolicy: {
      days: SECURITY_LOG_RETENTION_DAYS,
      mode: 'append_only_hash_chained',
      ordinaryAdminsCanModifyOrDelete: false,
      mainAdminCanRewriteHistory: false,
      autoTtlBillingNote:
        'Firestore native automatic TTL deletion requires a Google Cloud TTL policy configured in Console; in-app 90-day retention protects active logs via rules and supports Main Admin purge only after retainUntil expires.',
    },
    alertChannels: {
      verifiedRecipients: resolveVerifiedAdminAlertRecipients(secondaryEmails),
      supportedTriggerCount: SECURITY_ALERT_TRIGGER_TYPES.length,
      supportedTriggers: SECURITY_ALERT_TRIGGER_TYPES,
      ...getSecurityPostureConfigStatus(),
    },
    hashChain: chainStatus,
    logs: merged.slice(0, 100),
    enrichedAlerts: defaultSecurityMonitoring.getAlerts(40),
  });
}

export async function handlePruneExpiredSecurityLogs(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  if (caller.isMainAdmin !== true || !isMainAdminEmail(caller.email)) {
    res.status(403).json({
      ok: false,
      code: 'MAIN_ADMIN_ONLY',
      error: 'Only the Main Admin may prune expired logs older than 90 days.',
    });
    return;
  }

  const reauth = verifyRecentAdminReauth(caller, ADMIN_REAUTH_MAX_AGE_SEC);
  if (reauth.ok === false) {
    res.status(reauth.status).json({
      ok: false,
      code: reauth.code,
      error: reauth.error,
    });
    return;
  }

  const memPrune = defaultSecurityMonitoring.pruneExpiredLogs(caller);
  if (memPrune.ok === false) {
    res.status(memPrune.status).json({ ok: false, code: memPrune.code, error: memPrune.error });
    return;
  }

  let firestoreDeleted = 0;
  if (firebaseConfig.projectId) {
    try {
      const resp = await fetch(
        `${getFirestoreBaseUrl()}/documents/securityLogs?pageSize=100`,
        { headers: { Authorization: `Bearer ${caller.idToken}` } }
      );
      if (resp.ok) {
        const data = (await resp.json()) as {
          documents?: Array<{ name?: string; fields?: Record<string, unknown> }>;
        };
        const nowMs = Date.now();
        const writes: Array<Record<string, unknown>> = [];
        for (const doc of data.documents || []) {
          const docId = doc.name?.split('/').pop() || '';
          const retainRaw = doc.fields?.retainUntil ? fromFirestoreValue(doc.fields.retainUntil) : '';
          const retainMs = typeof retainRaw === 'string' ? Date.parse(retainRaw) : NaN;
          if (docId && Number.isFinite(retainMs) && retainMs < nowMs) {
            writes.push({ delete: getDocName('securityLogs', docId) });
          }
        }
        if (writes.length > 0) {
          const delResp = await fetch(`${getFirestoreBaseUrl()}/documents:commit`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${caller.idToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ writes: writes.slice(0, 400) }),
          });
          if (delResp.ok) {
            firestoreDeleted = Math.min(writes.length, 400);
          }
        }
      }
    } catch {
      // Non-fatal
    }
  }

  defaultSecurityMonitoring.recordLog({
    eventType: 'critical_system_error',
    severity: 'low',
    actorUid: caller.uid,
    actorEmail: caller.email,
    targetPath: 'securityLogs',
    clientIp: extractClientIp(req),
    summary: `Main Admin purged expired (>90-day) logs: memory=${memPrune.deletedCount}, firestore=${firestoreDeleted}. Active 90-day logs untouched.`,
    outcome: 'allowed',
    idToken: caller.idToken,
  });
  await defaultSecurityMonitoring.flushPersistence();

  res.json({
    ok: true,
    deletedMemory: memPrune.deletedCount,
    deletedFirestore: firestoreDeleted,
    retainedCount: memPrune.retainedCount,
  });
}

export async function handleGetFeatureControls(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  await defaultSecurityMonitoring.ensureHydrated(true);

  res.json({
    ok: true,
    isMainAdmin: caller.isMainAdmin === true || isMainAdminEmail(caller.email),
    controls: defaultSecurityMonitoring.getFeatureControls(),
    securityPosture: getSecurityPostureConfigStatus(),
  });
}

export async function handleUpdateFeatureControl(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  await defaultSecurityMonitoring.ensureHydrated();

  const body = (req.body || {}) as {
    feature?: SensitiveFeatureKey;
    enabled?: boolean;
    reason?: string;
  };
  const result = defaultSecurityMonitoring.setFeatureEnabledByMainAdmin({
    caller,
    feature: body.feature as SensitiveFeatureKey,
    enabled: Boolean(body.enabled),
    reason: typeof body.reason === 'string' ? body.reason : '',
  });

  if (result.ok === false) {
    res.status(result.status).json({
      ok: false,
      code: result.code,
      error: result.error,
    });
    return;
  }

  await defaultSecurityMonitoring.persistFeatureControl(result.state, caller.idToken);
  await defaultSecurityMonitoring.flushPersistence();

  res.json({
    ok: true,
    control: result.state,
  });
}

export async function handleManualSecurityReviewSnapshot(req: Request, res: Response): Promise<void> {
  const caller = await requireMainAdminCaller(req, res);
  if (!caller) return;

  await defaultSecurityMonitoring.ensureHydrated(true);

  const posture = getSecurityPostureConfigStatus();
  const chain = verifySecurityLogChain(defaultSecurityMonitoring.getChronologicalLogs());
  const openAlertsCount = defaultSecurityMonitoring.getAlerts(250).filter((a) => a.status === 'open').length;

  defaultSecurityMonitoring.recordLog({
    eventType: 'security_rule_violation',
    severity: 'low',
    actorUid: caller.uid,
    actorEmail: caller.email,
    targetPath: 'securityReview/manual',
    clientIp: extractClientIp(req),
    summary: `Owner/Admin ran manual on-demand security review checklist (no paid scheduled monitors active). Chain intact=${chain.intact}, openAlerts=${openAlertsCount}.`,
    outcome: 'allowed',
    idToken: caller.idToken,
  });
  await defaultSecurityMonitoring.flushPersistence();

  res.json({
    ok: true,
    scheduledPaidReviewEnabled: false,
    manualReviewCompletedAt: new Date().toISOString(),
    hashChain: chain,
    openAlertsCount,
    posture,
    checklist: [
      { item: 'Four-Admin limit (1 Main + max 3 Secondary)', status: 'active' },
      { item: '90-day append-only security log retention', status: 'active' },
      { item: 'Paid monitoring / paid messaging flags disabled', status: !posture.whatsappPaidAutomationEnabled ? 'verified' : 'check' },
      { item: 'App Check rollout posture', status: posture.appCheck.mode },
      { item: 'Rate limit store mode', status: posture.rateLimitStore.mode },
    ],
  });
}
