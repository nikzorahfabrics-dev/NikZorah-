import crypto from 'crypto';
import type { Request, Response } from 'express';
import {
  ADMIN_PERSISTENT_SESSION_TTL_MS,
  ADMIN_SESSION_COOKIE_NAME,
  normalizeEmail,
} from '../shared/businessPolicy.js';
import { getAdminFirebaseServices } from './firebaseAdmin.js';

export interface AdminSessionPayload {
  v: 1;
  sessionId: string;
  uid: string;
  email: string;
  role: 'main_admin' | 'secondary_admin';
  provider: 'admin_password' | 'google';
  authTime: number;
  issuedAtMs: number;
  expiresAtMs: number;
  nonce: string;
}

export interface PersistedAdminSessionRecord {
  sessionId: string;
  uid: string;
  email: string;
  role: 'main_admin' | 'secondary_admin';
  provider: 'admin_password' | 'google';
  createdAtMs: number;
  lastSeenAtMs: number;
  expiresAtMs: number;
  revokedAtMs: number;
  revokedBy?: string;
  ipAddress?: string;
  userAgent?: string;
}

const MEMORY_ADMIN_SESSIONS = new Map<string, PersistedAdminSessionRecord>();

function isTestRuntime(): boolean {
  return Boolean(process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV === 'test');
}

export function resolveAdminSessionSigningSecret(explicitSecret?: string): string {
  const secret =
    explicitSecret ||
    process.env.CUSTOMER_SESSION_SECRET ||
    process.env.SESSION_SECRET ||
    process.env.ADMIN_SESSION_SECRET ||
    '';
  if (secret && secret.trim().length >= 16) {
    return secret.trim();
  }
  if (process.env.NODE_ENV === 'production') {
    const projectId = process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || 'nikzorah';
    return crypto
      .createHash('sha256')
      .update(`${projectId}:${process.env.FIREBASE_SERVICE_ACCOUNT_JSON ? 'sa' : 'default'}:adm_sess_v1`)
      .digest('hex');
  }
  return 'nikzorah_dev_only_admin_session_signing_secret_2026';
}

export function parseAdminCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function extractAdminSessionTokenFromRequest(req: Request): string | undefined {
  const cookies = parseAdminCookieHeader(req.headers.cookie);
  return cookies[ADMIN_SESSION_COOKIE_NAME] || undefined;
}

export function setAdminSessionCookie(
  req: Request,
  res: Response,
  token: string,
  ttlMs: number = ADMIN_PERSISTENT_SESSION_TTL_MS
): void {
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  const isHttps = req.secure || proto === 'https';
  const maxAgeSec = Math.max(60, Math.floor(ttlMs / 1000));
  const parts = [
    `${ADMIN_SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${maxAgeSec}`,
    'HttpOnly',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isHttps) {
    parts.push('Secure');
    parts.push('Partitioned');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearAdminSessionCookie(req: Request, res: Response): void {
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  const isHttps = req.secure || proto === 'https';
  const parts = [
    `${ADMIN_SESSION_COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isHttps) {
    parts.push('Secure');
    parts.push('Partitioned');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function createAdminSessionToken(
  params: {
    sessionId: string;
    uid: string;
    email: string;
    role: 'main_admin' | 'secondary_admin';
    provider: 'admin_password' | 'google';
    authTime?: number;
    ttlMs?: number;
  },
  signingSecret?: string,
  nowMs: number = Date.now()
): { token: string; payload: AdminSessionPayload } {
  const ttlMs =
    typeof params.ttlMs === 'number' && params.ttlMs > 0
      ? params.ttlMs
      : ADMIN_PERSISTENT_SESSION_TTL_MS;
  const payload: AdminSessionPayload = {
    v: 1,
    sessionId: params.sessionId,
    uid: params.uid,
    email: normalizeEmail(params.email) || params.email,
    role: params.role,
    provider: params.provider,
    authTime: params.authTime ?? Math.floor(nowMs / 1000),
    issuedAtMs: nowMs,
    expiresAtMs: nowMs + ttlMs,
    nonce: crypto.randomBytes(16).toString('hex'),
  };
  const secret = resolveAdminSessionSigningSecret(signingSecret);
  const bodyB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = crypto.createHmac('sha256', secret).update(bodyB64).digest('base64url');
  return { token: `${bodyB64}.${sigB64}`, payload };
}

export function verifyAdminSessionTokenSignature(
  token: string | undefined,
  signingSecret?: string,
  nowMs: number = Date.now()
): { ok: true; payload: AdminSessionPayload } | { ok: false; code: string; error: string } {
  if (!token || typeof token !== 'string') {
    return { ok: false, code: 'AUTH_REQUIRED', error: 'Admin session missing.' };
  }
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) {
    return { ok: false, code: 'AUTH_INVALID_OR_EXPIRED', error: 'Malformed Admin session.' };
  }
  const bodyB64 = token.slice(0, dotIdx);
  const sigB64 = token.slice(dotIdx + 1);
  const secret = resolveAdminSessionSigningSecret(signingSecret);
  const expectedSig = crypto.createHmac('sha256', secret).update(bodyB64).digest('base64url');

  const sigBuf = Buffer.from(sigB64, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return { ok: false, code: 'AUTH_INVALID_OR_EXPIRED', error: 'Invalid Admin session signature.' };
  }

  let parsed: AdminSessionPayload;
  try {
    parsed = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf8')) as AdminSessionPayload;
  } catch {
    return { ok: false, code: 'AUTH_INVALID_OR_EXPIRED', error: 'Malformed Admin session payload.' };
  }

  if (parsed.v !== 1 || !parsed.sessionId || !parsed.uid || !parsed.email) {
    return { ok: false, code: 'AUTH_INVALID_OR_EXPIRED', error: 'Incomplete Admin session payload.' };
  }
  if (!Number.isFinite(parsed.expiresAtMs) || nowMs > parsed.expiresAtMs) {
    return { ok: false, code: 'ADMIN_SESSION_EXPIRED', error: 'Admin session expired.' };
  }

  return { ok: true, payload: parsed };
}

export async function registerPersistedAdminSession(
  record: PersistedAdminSessionRecord
): Promise<void> {
  MEMORY_ADMIN_SESSIONS.set(record.sessionId, record);
  if (isTestRuntime()) return;
  const services = getAdminFirebaseServices();
  if (!services.ok) return;
  try {
    await services.firestore.collection('adminSessions').doc(record.sessionId).set(record);
  } catch (err) {
    console.warn(
      '[adminSessionToken] Failed to persist Admin session:',
      err instanceof Error ? err.message : String(err)
    );
  }
}

export async function getPersistedAdminSession(
  sessionId: string
): Promise<PersistedAdminSessionRecord | null> {
  if (!/^[a-zA-Z0-9_-]{8,128}$/.test(sessionId)) return null;
  if (!isTestRuntime()) {
    const services = getAdminFirebaseServices();
    if (services.ok) {
      try {
        const snap = await services.firestore.collection('adminSessions').doc(sessionId).get();
        if (snap.exists) {
          const data = snap.data() as PersistedAdminSessionRecord;
          MEMORY_ADMIN_SESSIONS.set(sessionId, data);
          return data;
        }
      } catch {
        // Fall through to memory cache
      }
    }
  }
  return MEMORY_ADMIN_SESSIONS.get(sessionId) || null;
}

export async function revokePersistedAdminSessionById(
  sessionId: string,
  revokedBy: string
): Promise<boolean> {
  const nowMs = Date.now();
  const existing = await getPersistedAdminSession(sessionId);
  if (existing) {
    existing.revokedAtMs = nowMs;
    existing.revokedBy = revokedBy;
    MEMORY_ADMIN_SESSIONS.set(sessionId, existing);
  }
  if (!isTestRuntime()) {
    const services = getAdminFirebaseServices();
    if (services.ok) {
      try {
        await services.firestore.collection('adminSessions').doc(sessionId).set(
          {
            revokedAtMs: nowMs,
            revokedBy,
            updatedAtIso: new Date(nowMs).toISOString(),
          },
          { merge: true }
        );
      } catch {
        // Best effort
      }
    }
  }
  return Boolean(existing);
}

export async function revokeAllPersistedAdminSessionsForEmail(
  targetEmail: string,
  revokedBy: string
): Promise<number> {
  const norm = normalizeEmail(targetEmail);
  if (!norm) return 0;
  const nowMs = Date.now();
  let count = 0;

  for (const [sid, rec] of MEMORY_ADMIN_SESSIONS.entries()) {
    if (normalizeEmail(rec.email) === norm && rec.revokedAtMs === 0) {
      rec.revokedAtMs = nowMs;
      rec.revokedBy = revokedBy;
      MEMORY_ADMIN_SESSIONS.set(sid, rec);
      count += 1;
    }
  }

  if (!isTestRuntime()) {
    const services = getAdminFirebaseServices();
    if (services.ok) {
      try {
        const snap = await services.firestore
          .collection('adminSessions')
          .where('email', '==', norm)
          .where('revokedAtMs', '==', 0)
          .get();
        if (!snap.empty) {
          const batch = services.firestore.batch();
          for (const doc of snap.docs) {
            batch.set(
              doc.ref,
              {
                revokedAtMs: nowMs,
                revokedBy,
                updatedAtIso: new Date(nowMs).toISOString(),
              },
              { merge: true }
            );
            count += 1;
          }
          await batch.commit();
        }
      } catch {
        // Best effort
      }
    }
  }

  return count;
}

export async function listActivePersistedAdminSessions(): Promise<PersistedAdminSessionRecord[]> {
  if (!isTestRuntime()) {
    const services = getAdminFirebaseServices();
    if (services.ok) {
      try {
        const snap = await services.firestore
          .collection('adminSessions')
          .where('revokedAtMs', '==', 0)
          .limit(50)
          .get();
        return snap.docs.map((d) => d.data() as PersistedAdminSessionRecord);
      } catch {
        // Fallback
      }
    }
  }
  return Array.from(MEMORY_ADMIN_SESSIONS.values()).filter((s) => s.revokedAtMs === 0);
}

export function resetMemoryAdminSessionsForTests(): void {
  MEMORY_ADMIN_SESSIONS.clear();
}
