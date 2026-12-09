import crypto from 'crypto';
import type { Request, Response } from 'express';
import {
  ADMIN_REAUTH_MAX_AGE_SEC,
  PRIMARY_ADMIN_EMAIL,
  isMainAdminEmail,
} from '../shared/businessPolicy.js';
import {
  firebaseConfig,
  fromFirestoreValue,
  toFirestoreValue,
  verifyProductAdminCaller,
  verifyRecentAdminReauth,
  type VerifiedFirebaseUser,
} from './aiProductAssistant.js';
import { FieldValue, getAdminFirebaseServices } from './firebaseAdmin.js';
import { extractClientIp } from './securityMiddleware.js';
import { defaultSecurityMonitoring } from './securityMonitoring.js';

function isTestRuntime(): boolean {
  return Boolean(process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV === 'test');
}

export interface SecurityAlertItem {
  id: string;
  alertType: string;
  severity: 'low' | 'medium' | 'high';
  actorEmail: string;
  actorUid: string;
  summary: string;
  status: 'open' | 'reviewed' | 'dismissed';
  createdAtIso: string;
  reviewedByEmail?: string;
  reviewedAtIso?: string;
  resolutionNote?: string;
}

const SENSITIVE_SUMMARY_PATTERNS: RegExp[] = [
  /bearer\s+[a-z0-9._-]+/gi,
  /\b(password|passwd|pwd|secret|token|apikey|api_key|otp|pin|cvv|cvc)\s*[:=]\s*[^\s,;]+/gi,
  /\b(?:\d[ -]*?){13,19}\b/g,
];

export function sanitizeAuditSummary(raw: unknown, maxLen = 450): string {
  let text = typeof raw === 'string' ? raw : String(raw || '');
  text = text.replace(/[\r\n\t\0]+/g, ' ').trim();
  for (const rx of SENSITIVE_SUMMARY_PATTERNS) {
    text = text.replace(rx, '[REDACTED]');
  }
  return text.slice(0, maxLen);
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

function generateId(prefix: string): string {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(5).toString('hex')}`;
}

export function buildServerAdminAuditWrite(params: {
  action: string;
  actorUid: string;
  actorEmail: string;
  targetEmail?: string;
  targetPath?: string;
  summary: string;
  result?: 'success' | 'denied' | 'error';
  correlationId?: string;
}): Record<string, unknown> {
  const logId = generateId('admaudit');
  const fields: Record<string, unknown> = {
    action: toFirestoreValue(String(params.action || 'admin_event').slice(0, 80)),
    actorEmail: toFirestoreValue(String(params.actorEmail || '').slice(0, 200)),
    actorUid: toFirestoreValue(String(params.actorUid || '').slice(0, 128)),
    targetEmail: toFirestoreValue(String(params.targetEmail || '').slice(0, 200)),
    targetPath: toFirestoreValue(String(params.targetPath || '').slice(0, 200)),
    summary: toFirestoreValue(sanitizeAuditSummary(params.summary, 480)),
    result: toFirestoreValue(params.result || 'success'),
    correlationId: toFirestoreValue(String(params.correlationId || crypto.randomBytes(6).toString('hex')).slice(0, 64)),
  };

  return {
    update: {
      name: getDocName('adminAuditLogs', logId),
      fields,
    },
    currentDocument: { exists: false },
    updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
  };
}

export async function recordServerAdminAudit(params: {
  idToken: string;
  action: string;
  caller: Pick<VerifiedFirebaseUser, 'uid' | 'email'>;
  targetEmail?: string;
  targetPath?: string;
  summary: string;
  result?: 'success' | 'denied' | 'error';
  correlationId?: string;
}): Promise<boolean> {
  if (!firebaseConfig.projectId) return false;

  if (!process.env.NODE_TEST_CONTEXT && process.env.NODE_ENV !== 'test') {
    const services = getAdminFirebaseServices();
    if (services.ok) {
      try {
        const logId = generateId('admaudit');
        await services.firestore.collection('adminAuditLogs').doc(logId).create({
          action: String(params.action || 'admin_event').slice(0, 80),
          actorEmail: String(params.caller.email || '').slice(0, 200),
          actorUid: String(params.caller.uid || '').slice(0, 128),
          targetEmail: String(params.targetEmail || '').slice(0, 200),
          targetPath: String(params.targetPath || '').slice(0, 200),
          summary: sanitizeAuditSummary(params.summary, 480),
          result: params.result || 'success',
          correlationId: String(
            params.correlationId || crypto.randomBytes(6).toString('hex')
          ).slice(0, 64),
          createdAt: FieldValue.serverTimestamp(),
        });
        return true;
      } catch {
        // Non-blocking audit logging; fall back to REST below if needed
      }
    }
  }

  if (!params.idToken) return false;
  const writeOp = buildServerAdminAuditWrite({
    action: params.action,
    actorUid: params.caller.uid,
    actorEmail: params.caller.email,
    targetEmail: params.targetEmail,
    targetPath: params.targetPath,
    summary: params.summary,
    result: params.result,
    correlationId: params.correlationId,
  });

  try {
    const resp = await fetch(`${getFirestoreBaseUrl()}/documents:commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ writes: [writeOp] }),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

// --- Risk-Based Suspicious Activity Tracker (Non-blocking alerts for Main Admin review) ---
const securityAlertsBuffer: SecurityAlertItem[] = [];
const failedAdminAttemptsByKey = new Map<string, number[]>();

export function recordSuspiciousAdminSignal(params: {
  alertType: string;
  severity: 'low' | 'medium' | 'high';
  actorEmail?: string;
  actorUid?: string;
  summary: string;
  idToken?: string;
}): SecurityAlertItem {
  const alert: SecurityAlertItem = {
    id: generateId('sec_alert'),
    alertType: String(params.alertType || 'admin_anomaly').slice(0, 80),
    severity: params.severity,
    actorEmail: String(params.actorEmail || 'unknown').slice(0, 120),
    actorUid: String(params.actorUid || 'unknown').slice(0, 128),
    summary: sanitizeAuditSummary(params.summary, 400),
    status: 'open',
    createdAtIso: new Date().toISOString(),
  };

  securityAlertsBuffer.unshift(alert);
  if (securityAlertsBuffer.length > 100) {
    securityAlertsBuffer.length = 100;
  }

  void defaultSecurityMonitoring.raiseAlert({
    triggerType:
      params.alertType === 'failed_admin_login_burst'
        ? 'auth_failure_burst'
        : params.alertType === 'unauthorized_admin_access'
        ? 'unauthorized_admin_access'
        : 'suspicious_login',
    severity: params.severity,
    actorEmail: alert.actorEmail,
    actorUid: alert.actorUid,
    targetPath: `securityAlerts/${alert.id}`,
    summary: alert.summary,
    idToken: params.idToken,
  });

  // Persist to Firestore if an authenticated Admin idToken is available
  if (firebaseConfig.projectId && params.idToken) {
    const fields: Record<string, unknown> = {
      alertType: toFirestoreValue(alert.alertType),
      severity: toFirestoreValue(alert.severity),
      actorEmail: toFirestoreValue(alert.actorEmail),
      actorUid: toFirestoreValue(alert.actorUid),
      summary: toFirestoreValue(alert.summary),
      status: toFirestoreValue('open'),
    };
    void fetch(`${getFirestoreBaseUrl()}/documents:commit`, {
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
              fields,
            },
            currentDocument: { exists: false },
            updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          },
        ],
      }),
    }).catch(() => undefined);
  }

  return alert;
}

export function trackFailedAdminLoginSignal(email: string, clientIp: string): {
  escalated: boolean;
  attemptsInWindow: number;
} {
  const now = Date.now();
  const cutoff = now - 15 * 60 * 1000;
  const key = `${String(email || '').toLowerCase().slice(0, 120)}|${clientIp}`;
  const list = (failedAdminAttemptsByKey.get(key) || []).filter((ts) => ts > cutoff);
  list.push(now);
  failedAdminAttemptsByKey.set(key, list);

  if (failedAdminAttemptsByKey.size > 3000) {
    const oldest = failedAdminAttemptsByKey.keys().next().value;
    if (oldest) failedAdminAttemptsByKey.delete(oldest);
  }

  if (list.length >= 3) {
    // Risk signal ONLY — never auto-disables Admin permanently; Main Admin reviews
    recordSuspiciousAdminSignal({
      alertType: 'failed_admin_login_burst',
      severity: list.length >= 5 ? 'high' : 'medium',
      actorEmail: String(email || 'unknown').slice(0, 120),
      actorUid: 'unauthenticated',
      summary: `Repeated failed Admin sign-in attempts detected (${list.length} in 15m). Manual Main Admin review recommended.`,
    });
    return { escalated: true, attemptsInWindow: list.length };
  }
  return { escalated: false, attemptsInWindow: list.length };
}

export async function trackFailedAdminLoginSignalPersistent(
  email: string,
  clientIp: string
): Promise<{ escalated: boolean; attemptsInWindow: number }> {
  const local = trackFailedAdminLoginSignal(email, clientIp);
  if (isTestRuntime() || !firebaseConfig.projectId) {
    return local;
  }

  const services = getAdminFirebaseServices();
  if (!services.ok) {
    return local;
  }

  const now = Date.now();
  const cutoff = now - 15 * 60 * 1000;
  const bucketKey = crypto
    .createHash('sha256')
    .update(`${String(email || '').toLowerCase().slice(0, 120)}|${clientIp}`)
    .digest('hex')
    .slice(0, 40);

  let count = local.attemptsInWindow;
  try {
    const docRef = services.firestore.collection('adminLoginAttemptBuckets').doc(bucketKey);
    count = await services.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      const existingRaw = snap.exists && Array.isArray(snap.data()?.timestamps)
        ? (snap.data()?.timestamps as number[])
        : [];
      const kept = existingRaw.filter((ts) => typeof ts === 'number' && ts > cutoff);
      kept.push(now);
      tx.set(docRef, {
        timestamps: kept.slice(-25),
        updatedAt: FieldValue.serverTimestamp(),
      });
      return kept.length;
    });
  } catch {
    count = local.attemptsInWindow;
  }

  if (count >= 3 && !local.escalated) {
    await defaultSecurityMonitoring.raiseAlert({
      triggerType: 'auth_failure_burst',
      severity: count >= 5 ? 'high' : 'medium',
      actorEmail: String(email || 'unknown').slice(0, 120),
      actorUid: 'unauthenticated',
      clientIp,
      targetPath: 'admin/login',
      summary: `Repeated failed Admin sign-in attempts detected (${count} in 15m). Manual Main Admin review recommended.`,
    });
    return { escalated: true, attemptsInWindow: count };
  }

  if (local.escalated) {
    await defaultSecurityMonitoring.flushPersistence();
  }
  return { escalated: count >= 3, attemptsInWindow: Math.max(count, local.attemptsInWindow) };
}

export async function handleAdminReauthCheck(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  const check = verifyRecentAdminReauth(caller, ADMIN_REAUTH_MAX_AGE_SEC);
  if (check.ok === false) {
    res.status(check.status).json({
      reauthenticated: false,
      code: check.code,
      error: check.error,
      ageSec: check.ageSec,
      maxAgeSec: ADMIN_REAUTH_MAX_AGE_SEC,
    });
    return;
  }

  void recordServerAdminAudit({
    idToken: caller.idToken,
    action: 'admin_reauth_verified',
    caller,
    targetPath: 'admin/reauth',
    summary: `Admin password reauthentication confirmed (token age ${check.ageSec}s).`,
    result: 'success',
  });

  res.json({
    reauthenticated: true,
    ageSec: check.ageSec,
    maxAgeSec: ADMIN_REAUTH_MAX_AGE_SEC,
  });
}

const ALLOWED_CLIENT_AUDIT_ACTIONS = new Set([
  'admin_login',
  'admin_logout',
  'order_view',
  'order_status_update',
  'customer_view',
  'settings_update',
  'coupon_change',
  'category_delete',
  'expense_delete',
  'policy_delete',
  'backup_export',
  'backup_restore',
]);

export async function handleRecordAdminAuditEvent(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  const body = (req.body || {}) as {
    action?: string;
    targetPath?: string;
    targetEmail?: string;
    summary?: string;
    result?: 'success' | 'denied' | 'error';
  };

  const action = typeof body.action === 'string' ? body.action.trim() : '';
  if (!ALLOWED_CLIENT_AUDIT_ACTIONS.has(action)) {
    res.status(400).json({ ok: false, code: 'INVALID_AUDIT_ACTION', error: 'Invalid audit action.' });
    return;
  }

  const summary = sanitizeAuditSummary(body.summary || `${action} performed by ${caller.email}`);
  const ok = await recordServerAdminAudit({
    idToken: caller.idToken,
    action,
    caller,
    targetEmail: typeof body.targetEmail === 'string' ? body.targetEmail : '',
    targetPath: typeof body.targetPath === 'string' ? body.targetPath : '',
    summary,
    result: body.result === 'denied' || body.result === 'error' ? body.result : 'success',
  });

  res.json({ ok });
}

export async function handleRecordFailedAdminLoginAttempt(
  req: Request,
  res: Response
): Promise<void> {
  const body = (req.body || {}) as { attemptedEmail?: string; reason?: string };
  const clientIp = extractClientIp(req);
  const cleanEmail = sanitizeAuditSummary(body.attemptedEmail || 'unknown', 120);
  const sig = await trackFailedAdminLoginSignalPersistent(cleanEmail, clientIp);
  res.json({
    recorded: true,
    escalated: sig.escalated,
  });
}

export async function handleGetSecurityAlerts(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  let firestoreAlerts: SecurityAlertItem[] = [];
  if (firebaseConfig.projectId) {
    let readViaAdminSdk = false;
    if (!isTestRuntime()) {
      const services = getAdminFirebaseServices();
      if (services.ok) {
        readViaAdminSdk = true;
        try {
          const snap = await services.firestore
            .collection('securityAlerts')
            .orderBy('createdAt', 'desc')
            .limit(50)
            .get();
          firestoreAlerts = snap.docs.map((docSnap) => {
            const out = docSnap.data() || {};
            const createdIso =
              out.createdAt && typeof out.createdAt.toDate === 'function'
                ? out.createdAt.toDate().toISOString()
                : String(out.createdAtIso || new Date().toISOString());
            const reviewedIso =
              out.reviewedAt && typeof out.reviewedAt.toDate === 'function'
                ? out.reviewedAt.toDate().toISOString()
                : typeof out.reviewedAt === 'string'
                ? out.reviewedAt
                : undefined;
            return {
              id: docSnap.id,
              alertType: String(out.alertType || out.triggerType || 'admin_anomaly'),
              severity:
                out.severity === 'high' || out.severity === 'low' ? out.severity : 'medium',
              actorEmail: String(out.actorEmail || ''),
              actorUid: String(out.actorUid || ''),
              summary: String(out.summary || ''),
              status:
                out.status === 'reviewed' || out.status === 'dismissed' ? out.status : 'open',
              createdAtIso: createdIso,
              reviewedByEmail:
                typeof out.reviewedByEmail === 'string' ? out.reviewedByEmail : undefined,
              reviewedAtIso: reviewedIso,
              resolutionNote:
                typeof out.resolutionNote === 'string' ? out.resolutionNote : undefined,
            };
          });
        } catch {
          firestoreAlerts = [];
        }
      }
    }

    if (!readViaAdminSdk) {
      try {
        const url = `${getFirestoreBaseUrl()}/documents/securityAlerts?pageSize=50`;
        const resp = await fetch(url, {
          headers: { Authorization: `Bearer ${caller.idToken}` },
        });
        if (resp.ok) {
          const data = (await resp.json()) as {
            documents?: Array<{ name?: string; fields?: Record<string, unknown> }>;
          };
          firestoreAlerts = (data.documents || []).map((doc) => {
            const out: Record<string, unknown> = {};
            for (const [k, v] of Object.entries(doc.fields || {})) {
              out[k] = fromFirestoreValue(v);
            }
            const id = doc.name?.split('/').pop() || '';
            return {
              id,
              alertType: String(out.alertType || 'admin_anomaly'),
              severity:
                out.severity === 'high' || out.severity === 'low' ? out.severity : 'medium',
              actorEmail: String(out.actorEmail || ''),
              actorUid: String(out.actorUid || ''),
              summary: String(out.summary || ''),
              status:
                out.status === 'reviewed' || out.status === 'dismissed' ? out.status : 'open',
              createdAtIso: String(out.createdAt || new Date().toISOString()),
              reviewedByEmail:
                typeof out.reviewedByEmail === 'string' ? out.reviewedByEmail : undefined,
              reviewedAtIso:
                typeof out.reviewedAt === 'string' ? out.reviewedAt : undefined,
              resolutionNote:
                typeof out.resolutionNote === 'string' ? out.resolutionNote : undefined,
            };
          });
        }
      } catch {
        firestoreAlerts = [];
      }
    }
  }

  // Merge buffer + Firestore alerts without duplicates
  const byId = new Map<string, SecurityAlertItem>();
  for (const a of [...firestoreAlerts, ...securityAlertsBuffer]) {
    if (!byId.has(a.id)) byId.set(a.id, a);
  }
  const merged = Array.from(byId.values()).sort((a, b) =>
    b.createdAtIso.localeCompare(a.createdAtIso)
  );

  res.json({
    ok: true,
    isMainAdmin: caller.isMainAdmin === true || isMainAdminEmail(caller.email),
    primaryAdminEmail: PRIMARY_ADMIN_EMAIL,
    alerts: merged.slice(0, 50),
  });
}

export async function handleDecideSecurityAlert(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  if (caller.isMainAdmin !== true && !isMainAdminEmail(caller.email)) {
    res.status(403).json({
      ok: false,
      code: 'MAIN_ADMIN_ONLY',
      error: 'Only the Main Admin can resolve suspicious security alerts.',
    });
    return;
  }

  const alertId = String(req.params.alertId || '').trim();
  if (!/^[a-zA-Z0-9_-]{4,128}$/.test(alertId)) {
    res.status(400).json({ ok: false, code: 'INVALID_ALERT_ID', error: 'Invalid alert ID.' });
    return;
  }

  const body = (req.body || {}) as { status?: string; note?: string };
  const nextStatus = body.status === 'dismissed' ? 'dismissed' : 'reviewed';
  const note = sanitizeAuditSummary(body.note || '', 300);

  const memTarget = securityAlertsBuffer.find((a) => a.id === alertId);
  if (memTarget) {
    memTarget.status = nextStatus;
    memTarget.reviewedByEmail = caller.email;
    memTarget.reviewedAtIso = new Date().toISOString();
    memTarget.resolutionNote = note;
  }

  if (firebaseConfig.projectId) {
    let updatedViaAdminSdk = false;
    if (!isTestRuntime()) {
      const services = getAdminFirebaseServices();
      if (services.ok) {
        updatedViaAdminSdk = true;
        await services.firestore
          .collection('securityAlerts')
          .doc(alertId)
          .set(
            {
              status: nextStatus,
              reviewedByEmail: caller.email,
              resolutionNote: note,
              reviewedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          )
          .catch(() => undefined);
      }
    }
    if (!updatedViaAdminSdk) {
      await fetch(`${getFirestoreBaseUrl()}/documents:commit`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${caller.idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          writes: [
            {
              update: {
                name: getDocName('securityAlerts', alertId),
                fields: {
                  status: toFirestoreValue(nextStatus),
                  reviewedByEmail: toFirestoreValue(caller.email),
                  resolutionNote: toFirestoreValue(note),
                },
              },
              currentDocument: { exists: true },
              updateMask: { fieldPaths: ['status', 'reviewedByEmail', 'resolutionNote'] },
              updateTransforms: [{ fieldPath: 'reviewedAt', setToServerValue: 'REQUEST_TIME' }],
            },
          ],
        }),
      }).catch(() => undefined);
    }
  }

  await recordServerAdminAudit({
    idToken: caller.idToken,
    action: 'security_alert_decision',
    caller,
    targetPath: `securityAlerts/${alertId}`,
    summary: `Main Admin marked security alert ${alertId} as ${nextStatus}. ${note}`.trim(),
    result: 'success',
  });

  res.json({ ok: true, alertId, status: nextStatus });
}
