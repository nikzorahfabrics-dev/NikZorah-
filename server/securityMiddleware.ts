import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { getAdminFirebaseServices } from './firebaseAdmin.js';

function readProjectFirebaseConfig(): { projectId: string } {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
      return { projectId: String(parsed.projectId || '').trim() };
    }
  } catch {
    // Non-fatal fallback
  }
  return { projectId: String(process.env.FIREBASE_PROJECT_ID || '').trim() };
}

const projectFirebaseConfig = readProjectFirebaseConfig();

function isTestRuntime(): boolean {
  return Boolean(process.env.NODE_ENV === 'test' || process.env.NODE_TEST_CONTEXT);
}

export function buildContentSecurityPolicy(): string {
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "form-action 'self' https://accounts.google.com",
    "script-src 'self' 'unsafe-inline' https://apis.google.com https://www.gstatic.com https://www.google.com https://www.recaptcha.net",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https://*.googleusercontent.com https://*.ggpht.com https://res.cloudinary.com https://*.blob.vercel-storage.com https://firebasestorage.googleapis.com https://storage.googleapis.com https://images.unsplash.com",
    "media-src 'self' blob: https://res.cloudinary.com https://*.blob.vercel-storage.com https://firebasestorage.googleapis.com https://storage.googleapis.com",
    "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://*.cloudfunctions.net https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com https://firebaseappcheck.googleapis.com https://api.cloudinary.com https://blob.vercel-storage.com https://www.google.com https://www.recaptcha.net wss://*.firebaseio.com",
    "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com https://www.google.com https://www.recaptcha.net",
    "frame-ancestors 'self' https://aistudio.google.com https://*.aistudio.google.com https://*.googleusercontent.com",
  ].join('; ');
}

/**
 * Security headers middleware compatible with embedded AI Studio iframe previews & Vercel HTTPS
 * (omits X-Frame-Options: DENY/SAMEORIGIN so preview iframes work; uses CSP frame-ancestors + COOP popup support).
 */
export function securityHeadersMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), payment=(), usb=(), microphone=(self)');
  res.setHeader('X-XSS-Protection', '0');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('Content-Security-Policy', buildContentSecurityPolicy());

  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  if (req.secure || proto === 'https' || process.env.VERCEL === '1') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  }
  next();
}

function normalizeIpString(raw: string): string {
  const cleaned = raw.trim().replace(/^::ffff:/i, '');
  return cleaned.replace(/[^a-fA-F0-9.:]/g, '').slice(0, 64) || 'unknown';
}

/**
 * Proxy-aware client IP extraction resistant to client-spoofed leftmost X-Forwarded-For headers.
 * Priority:
 *  1. Vercel edge-injected `x-vercel-forwarded-for`
 *  2. Cloudflare edge-injected `cf-connecting-ip`
 *  3. Reverse proxy `x-real-ip`
 *  4. Rightmost proxy hop in `x-forwarded-for` (cannot be forged upstream by client before edge proxy)
 *  5. Direct socket address / `req.ip`
 */
export function extractClientIp(req: Request): string {
  const vercelFwd = req.headers['x-vercel-forwarded-for'];
  if (typeof vercelFwd === 'string' && vercelFwd.trim()) {
    const first = vercelFwd.split(',')[0] || '';
    if (first.trim()) return normalizeIpString(first);
  }

  const cfConnecting = req.headers['cf-connecting-ip'];
  if (typeof cfConnecting === 'string' && cfConnecting.trim()) {
    return normalizeIpString(cfConnecting);
  }

  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return normalizeIpString(realIp);
  }

  const xff = req.headers['x-forwarded-for'];
  const xffRaw =
    typeof xff === 'string'
      ? xff
      : Array.isArray(xff) && xff.length > 0
      ? xff.join(',')
      : '';
  if (xffRaw.trim()) {
    const parts = xffRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 0) {
      // Take rightmost hop added by the trusted reverse proxy closest to the server
      return normalizeIpString(parts[parts.length - 1]);
    }
  }

  return normalizeIpString(String(req.socket?.remoteAddress || req.ip || 'unknown'));
}

/**
 * Normalizes endpoint URL paths for rate-limit keys so query parameter variation,
 * trailing slashes, case tricks, or dynamic resource IDs do not bypass quotas.
 */
export function normalizeRateLimitPath(rawUrl: string): string {
  const withoutQuery = String(rawUrl || '/').split('?')[0].split('#')[0];
  let decoded = withoutQuery;
  try {
    decoded = decodeURIComponent(withoutQuery);
  } catch {
    decoded = withoutQuery;
  }
  const collapsed = decoded.replace(/\/+/g, '/').replace(/\/$/, '').toLowerCase() || '/';
  // Collapse dynamic IDs inside `/orders/:id/*`, `/admin/products/:id`, `/admin/*-requests/:id`, etc.
  return collapsed
    .replace(/\/orders\/[a-z0-9_-]+/g, '/orders/:id')
    .replace(/\/admin\/products\/[a-z0-9_-]+/g, '/admin/products/:id')
    .replace(/\/deletion-requests\/[a-z0-9_-]+/g, '/deletion-requests/:id')
    .replace(/\/security-alerts\/[a-z0-9_-]+/g, '/security-alerts/:id')
    .replace(/\/team\/requests\/[a-z0-9_-]+/g, '/team/requests/:id');
}

function extractNonAuthoritativeAccountBucketHint(req: Request): string {
  // ONLY used to partition rate-limit quota keys alongside IP — NEVER used for auth!
  const authHeader = String(req.headers.authorization || '').trim();
  const bearerMatch = authHeader.match(/^Bearer\s+([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i);
  if (bearerMatch) {
    try {
      const payloadJson = JSON.parse(
        Buffer.from(bearerMatch[1].split('.')[1], 'base64url').toString('utf8')
      ) as { user_id?: string; sub?: string };
      const uid = String(payloadJson.user_id || payloadJson.sub || '').trim();
      if (uid) {
        return crypto.createHash('sha256').update(`uid:${uid}`).digest('hex').slice(0, 16);
      }
    } catch {
      // Fallback to token digest
    }
    return crypto.createHash('sha256').update(bearerMatch[1]).digest('hex').slice(0, 16);
  }

  const body = req.body as Record<string, unknown> | undefined;
  if (body && typeof body === 'object') {
    const emailCandidate =
      typeof body.attemptedEmail === 'string'
        ? body.attemptedEmail
        : typeof body.email === 'string'
        ? body.email
        : '';
    if (emailCandidate.trim()) {
      return crypto
        .createHash('sha256')
        .update(`email:${emailCandidate.trim().toLowerCase()}`)
        .digest('hex')
        .slice(0, 16);
    }
  }
  return 'anon';
}

export function getRateLimitStoreStatus(): {
  mode: 'upstash_redis_rest' | 'firestore_distributed' | 'in_memory_single_instance';
  distributed: boolean;
  note: string;
} {
  const hasUpstash = Boolean(
    (process.env.UPSTASH_REDIS_REST_URL || '').trim() &&
      (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim()
  );
  if (hasUpstash) {
    return {
      mode: 'upstash_redis_rest',
      distributed: true,
      note: 'Distributed Redis REST sliding counter active across serverless instances.',
    };
  }
  if (!isTestRuntime() && getAdminFirebaseServices().ok) {
    return {
      mode: 'firestore_distributed',
      distributed: true,
      note: 'Distributed Firestore transaction rate-limit counter active across serverless instances.',
    };
  }
  return {
    mode: 'in_memory_single_instance',
    distributed: false,
    note: 'Single-instance memory rate limiting active. Configure UPSTASH_REDIS_REST_URL & UPSTASH_REDIS_REST_TOKEN or Firebase Admin credentials for multi-instance shared state.',
  };
}

async function incrementUpstashCounter(key: string, windowMs: number): Promise<number | null> {
  const baseUrl = (process.env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/+$/, '');
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  if (!baseUrl || !token) return null;

  try {
    const windowBucket = Math.floor(Date.now() / windowMs);
    const bucketKey = `nzrl:${key}:${windowBucket}`;
    const resp = await fetch(`${baseUrl}/pipeline`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify([
        ['INCR', bucketKey],
        ['PEXPIRE', bucketKey, String(windowMs)],
      ]),
    });
    if (!resp.ok) return null;
    const rows = (await resp.json()) as Array<{ result?: number }>;
    const count = Number(rows?.[0]?.result);
    return Number.isFinite(count) ? count : null;
  } catch {
    return null;
  }
}

export async function incrementFirestoreRateLimitCounter(
  key: string,
  windowMs: number
): Promise<number | null> {
  if (isTestRuntime()) return null;
  const services = getAdminFirebaseServices();
  if (!services.ok) return null;

  try {
    const now = Date.now();
    const windowBucket = Math.floor(now / windowMs);
    const docId = crypto
      .createHash('sha256')
      .update(`${key}:${windowBucket}`)
      .digest('hex')
      .slice(0, 48);
    const ref = services.firestore.collection('rateLimitCounters').doc(docId);

    const nextCount = await services.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const data = snap.exists ? (snap.data() as { count?: number } | undefined) : undefined;
      const current = typeof data?.count === 'number' && Number.isFinite(data.count) ? data.count : 0;
      const updated = current + 1;
      tx.set(
        ref,
        {
          count: updated,
          windowBucket,
          windowMs,
          expiresAtMs: (windowBucket + 2) * windowMs,
          updatedAtMs: now,
        },
        { merge: true }
      );
      return updated;
    });

    return Number.isFinite(nextCount) ? nextCount : null;
  } catch {
    return null;
  }
}

export interface RateLimiterOptions {
  name: string;
  windowMs: number;
  maxRequests: number;
  maxEntries?: number;
  scopeByAccount?: boolean;
  scopeByRoute?: boolean;
  distributedCounterOverride?: (key: string, windowMs: number) => Promise<number | null>;
  onLimitExceeded?: (info: {
    limiterName: string;
    ip: string;
    route: string;
    hitsInWindow: number;
    maxRequests: number;
  }) => void;
}

/**
 * Multi-signal sliding-window rate limiter supporting Upstash REST distributed counters
 * with automatic bounded in-memory fallback and burst alerting hook.
 */
export function createRateLimiter(options: RateLimiterOptions): RequestHandler {
  const windowMs = Math.max(1000, options.windowMs);
  const maxRequests = Math.max(1, options.maxRequests);
  const maxEntries = Math.max(100, options.maxEntries ?? 6000);
  const buckets = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const cutoff = now - windowMs;
    const clientIp = extractClientIp(req);
    const routeKey = options.scopeByRoute === false ? '*' : normalizeRateLimitPath(req.originalUrl || req.url || '/');
    const accountHint = options.scopeByAccount ? extractNonAuthoritativeAccountBucketHint(req) : '';
    const key = [options.name, clientIp, accountHint, routeKey].filter(Boolean).join(':');

    const finishWithMemory = () => {
      if (buckets.size >= maxEntries && !buckets.has(key)) {
        for (const [k, timestamps] of buckets.entries()) {
          if (timestamps.length === 0 || timestamps[timestamps.length - 1] < cutoff) {
            buckets.delete(k);
          }
          if (buckets.size < maxEntries) break;
        }
        if (buckets.size >= maxEntries) {
          const oldestKey = buckets.keys().next().value;
          if (oldestKey) buckets.delete(oldestKey);
        }
      }

      const existing = buckets.get(key) || [];
      const active = existing.filter((ts) => ts > cutoff);

      if (active.length >= maxRequests) {
        const oldestActive = active[0] || now;
        const retryAfterSec = Math.max(1, Math.ceil((oldestActive + windowMs - now) / 1000));
        res.setHeader('Retry-After', String(retryAfterSec));
        res.setHeader('X-RateLimit-Limit', String(maxRequests));
        res.setHeader('X-RateLimit-Remaining', '0');

        if (options.onLimitExceeded) {
          options.onLimitExceeded({
            limiterName: options.name,
            ip: clientIp,
            route: routeKey,
            hitsInWindow: active.length + 1,
            maxRequests,
          });
        }

        res.status(429).json({
          success: false,
          ok: false,
          code: 'RATE_LIMIT_EXCEEDED',
          error: 'Too many requests. Please wait a moment and try again.',
          retryAfterSeconds: retryAfterSec,
        });
        return;
      }

      active.push(now);
      buckets.set(key, active);
      res.setHeader('X-RateLimit-Limit', String(maxRequests));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, maxRequests - active.length)));
      next();
    };

    const finishWithDistributedCount = (distributedCount: number | null) => {
      if (distributedCount === null) {
        finishWithMemory();
        return;
      }
      if (distributedCount > maxRequests) {
        const retryAfterSec = Math.max(1, Math.ceil(windowMs / 1000));
        res.setHeader('Retry-After', String(retryAfterSec));
        res.setHeader('X-RateLimit-Limit', String(maxRequests));
        res.setHeader('X-RateLimit-Remaining', '0');
        if (options.onLimitExceeded) {
          options.onLimitExceeded({
            limiterName: options.name,
            ip: clientIp,
            route: routeKey,
            hitsInWindow: distributedCount,
            maxRequests,
          });
        }
        res.status(429).json({
          success: false,
          ok: false,
          code: 'RATE_LIMIT_EXCEEDED',
          error: 'Too many requests. Please wait a moment and try again.',
          retryAfterSeconds: retryAfterSec,
        });
        return;
      }
      res.setHeader('X-RateLimit-Limit', String(maxRequests));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, maxRequests - distributedCount)));
      next();
    };

    if (typeof options.distributedCounterOverride === 'function') {
      void options.distributedCounterOverride(key, windowMs).then(finishWithDistributedCount);
      return;
    }

    if (
      (process.env.UPSTASH_REDIS_REST_URL || '').trim() &&
      (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim()
    ) {
      void incrementUpstashCounter(key, windowMs).then(finishWithDistributedCount);
      return;
    }

    if (!isTestRuntime() && getAdminFirebaseServices().ok) {
      void incrementFirestoreRateLimitCounter(key, windowMs).then(finishWithDistributedCount);
      return;
    }

    finishWithMemory();
  };
}

// --- Firebase App Check Verification Preparation (Safe Conditional Enforcement) ---

interface AppCheckJwkEntry {
  kid: string;
  kty: string;
  n?: string;
  e?: string;
  alg?: string;
  use?: string;
}

let cachedAppCheckKeys: { fetchedAt: number; keys: AppCheckJwkEntry[] } | null = null;
const APP_CHECK_JWKS_URL = 'https://firebaseappcheck.googleapis.com/v1/jwks';

async function getFirebaseAppCheckJwks(): Promise<AppCheckJwkEntry[]> {
  const now = Date.now();
  if (cachedAppCheckKeys && now - cachedAppCheckKeys.fetchedAt < 60 * 60 * 1000) {
    return cachedAppCheckKeys.keys;
  }
  const resp = await fetch(APP_CHECK_JWKS_URL);
  if (!resp.ok) {
    throw new Error('Unable to fetch Firebase App Check public keys.');
  }
  const data = (await resp.json()) as { keys?: AppCheckJwkEntry[] };
  const keys = Array.isArray(data.keys) ? data.keys : [];
  cachedAppCheckKeys = { fetchedAt: now, keys };
  return keys;
}

function decodeBase64UrlJson<T>(segment: string): T {
  return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')) as T;
}

export async function verifyAppCheckJwt(
  token: string,
  options?: { projectNumber?: string; projectId?: string; nowSec?: number }
): Promise<{ valid: boolean; reason?: string; appId?: string }> {
  const clean = typeof token === 'string' ? token.trim() : '';
  const parts = clean.split('.');
  if (parts.length !== 3) {
    return { valid: false, reason: 'Malformed App Check token.' };
  }

  let header: { alg?: string; kid?: string; typ?: string };
  let payload: { iss?: string; aud?: string[]; sub?: string; exp?: number; iat?: number };
  try {
    header = decodeBase64UrlJson(parts[0]);
    payload = decodeBase64UrlJson(parts[1]);
  } catch {
    return { valid: false, reason: 'Invalid App Check token encoding.' };
  }

  if (header.alg !== 'RS256' || !header.kid) {
    return { valid: false, reason: 'Unsupported App Check signature algorithm.' };
  }

  const nowSec = options?.nowSec ?? Math.floor(Date.now() / 1000);
  if (!Number.isFinite(payload.exp) || (payload.exp as number) <= nowSec) {
    return { valid: false, reason: 'App Check token expired.' };
  }
  if (!payload.iss || !payload.iss.startsWith('https://firebaseappcheck.googleapis.com/')) {
    return { valid: false, reason: 'Untrusted App Check issuer.' };
  }

  const expectedProjectNumber = (options?.projectNumber || process.env.FIREBASE_PROJECT_NUMBER || '').trim();
  const expectedProjectId = (options?.projectId || projectFirebaseConfig.projectId || '').trim();
  const audList = Array.isArray(payload.aud) ? payload.aud : [];
  if (!expectedProjectNumber && !expectedProjectId) {
    return { valid: false, reason: 'Firebase project identity not configured for App Check verification.' };
  }
  const matchesProject = audList.some(
    (a) =>
      (expectedProjectNumber && a === `projects/${expectedProjectNumber}`) ||
      (expectedProjectId && a === `projects/${expectedProjectId}`)
  );
  if (!matchesProject) {
    return { valid: false, reason: 'App Check audience does not match NikZorah Firebase project.' };
  }

  try {
    const keys = await getFirebaseAppCheckJwks();
    const jwk = keys.find((k) => k.kid === header.kid);
    if (!jwk) {
      return { valid: false, reason: 'Matching App Check signing key not found.' };
    }
    const pubKey = crypto.createPublicKey({ key: jwk as unknown as crypto.JsonWebKey, format: 'jwk' });
    const sigOk = crypto
      .createVerify('RSA-SHA256')
      .update(`${parts[0]}.${parts[1]}`)
      .end()
      .verify(pubKey, Buffer.from(parts[2], 'base64url'));
    if (!sigOk) {
      return { valid: false, reason: 'App Check cryptographic signature invalid.' };
    }
    return { valid: true, appId: payload.sub || undefined };
  } catch {
    return { valid: false, reason: 'App Check verification service unavailable.' };
  }
}

export function isAppCheckEnforced(): boolean {
  return String(process.env.ENFORCE_APP_CHECK || '').trim().toLowerCase() === 'true';
}

export function createAppCheckMiddleware(options?: {
  enforcedOverride?: boolean;
  onRejected?: (info: { ip: string; route: string; reason: string }) => void;
}): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const enforced =
      typeof options?.enforcedOverride === 'boolean' ? options.enforcedOverride : isAppCheckEnforced();
    const rawHeader = req.headers['x-firebase-appcheck'];
    const token = typeof rawHeader === 'string' ? rawHeader.trim() : '';

    if (
      enforced &&
      !((process.env.FIREBASE_PROJECT_NUMBER || '').trim() || projectFirebaseConfig.projectId)
    ) {
      res.status(503).json({
        success: false,
        ok: false,
        code: 'APP_CHECK_NOT_CONFIGURED',
        error: 'App verification project configuration is missing on the server.',
      });
      return;
    }

    if (!token) {
      if (!enforced) {
        (req as Request & { appCheckStatus?: string }).appCheckStatus = 'not_provided_optional';
        next();
        return;
      }
      if (options?.onRejected) {
        options.onRejected({
          ip: extractClientIp(req),
          route: normalizeRateLimitPath(req.originalUrl || req.url || '/'),
          reason: 'missing_app_check_token',
        });
      }
      res.status(401).json({
        success: false,
        ok: false,
        code: 'APP_CHECK_REQUIRED',
        error: 'App verification token required for this endpoint.',
      });
      return;
    }

    const verified = await verifyAppCheckJwt(token);
    if (!verified.valid) {
      if (!enforced) {
        (req as Request & { appCheckStatus?: string }).appCheckStatus = `invalid_optional:${verified.reason || 'unknown'}`;
        next();
        return;
      }
      if (options?.onRejected) {
        options.onRejected({
          ip: extractClientIp(req),
          route: normalizeRateLimitPath(req.originalUrl || req.url || '/'),
          reason: verified.reason || 'invalid_app_check_token',
        });
      }
      res.status(403).json({
        success: false,
        ok: false,
        code: 'APP_CHECK_INVALID',
        error: 'App verification failed. Please reload the page and try again.',
      });
      return;
    }

    (req as Request & { appCheckStatus?: string }).appCheckStatus = 'verified';
    next();
  };
}

// --- CAPTCHA Verification Helper (Optional unless ENFORCE_SIGNUP_CAPTCHA=true) ---

export function isSignupCaptchaEnforced(): boolean {
  return String(process.env.ENFORCE_SIGNUP_CAPTCHA || '').trim().toLowerCase() === 'true';
}

export async function verifyRecaptchaToken(params: {
  token: string | undefined;
  remoteIp?: string;
  secretKey?: string;
  enforcedOverride?: boolean;
}): Promise<{ ok: boolean; enforced: boolean; score?: number; code?: string; error?: string }> {
  const secret = (params.secretKey ?? process.env.RECAPTCHA_SECRET_KEY ?? '').trim();
  const enforced =
    typeof params.enforcedOverride === 'boolean'
      ? params.enforcedOverride
      : isSignupCaptchaEnforced();

  if (!enforced) {
    return { ok: true, enforced: false };
  }
  if (!secret) {
    return {
      ok: false,
      enforced: true,
      code: 'CAPTCHA_NOT_CONFIGURED',
      error: 'CAPTCHA verification secret is not configured on the server.',
    };
  }

  const cleanToken = typeof params.token === 'string' ? params.token.trim() : '';
  if (!cleanToken) {
    return {
      ok: false,
      enforced: true,
      code: 'CAPTCHA_REQUIRED',
      error: 'Please complete the human verification challenge before continuing.',
    };
  }

  try {
    const form = new URLSearchParams();
    form.set('secret', secret);
    form.set('response', cleanToken);
    if (params.remoteIp && params.remoteIp !== 'unknown') {
      form.set('remoteip', params.remoteIp);
    }

    const resp = await fetch('https://www.google.com/recaptcha/api/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    if (!resp.ok) {
      return {
        ok: false,
        enforced: true,
        code: 'CAPTCHA_VERIFY_UNAVAILABLE',
        error: 'Human verification service returned an error. Please try again.',
      };
    }
    const result = (await resp.json()) as { success?: boolean; score?: number };
    const scoreOk = typeof result.score !== 'number' || result.score >= 0.4;
    if (!result.success || !scoreOk) {
      return {
        ok: false,
        enforced: true,
        score: result.score,
        code: 'CAPTCHA_FAILED',
        error: 'CAPTCHA challenge could not be verified. Please try again.',
      };
    }
    return { ok: true, enforced: true, score: result.score };
  } catch {
    return {
      ok: false,
      enforced: true,
      code: 'CAPTCHA_VERIFY_UNAVAILABLE',
      error: 'Unable to validate CAPTCHA right now. Please try again.',
    };
  }
}

export function getSecurityPostureConfigStatus() {
  const rateLimitStore = getRateLimitStoreStatus();
  return {
    rateLimitStore,
    appCheck: {
      enforced: isAppCheckEnforced(),
      clientSiteKeyConfigured: Boolean((process.env.VITE_FIREBASE_APPCHECK_SITE_KEY || '').trim()),
      mode: isAppCheckEnforced() ? 'enforced' : 'optional_ready',
    },
    signupCaptcha: {
      enforced: isSignupCaptchaEnforced(),
      secretConfigured: Boolean((process.env.RECAPTCHA_SECRET_KEY || '').trim()),
      phoneRecaptchaBuiltIn: true,
    },
    emailAlertWebhookConfigured: Boolean((process.env.SECURITY_ALERT_EMAIL_WEBHOOK_URL || '').trim()),
    whatsappPaidAutomationEnabled:
      String(process.env.FEATURE_WHATSAPP_CLOUD_API || '').trim().toLowerCase() === 'true',
  };
}

/**
 * Strict host/scheme validation for Vercel Blob cleanup URLs (blocks SSRF/arbitrary domain tricks).
 */
export function isValidHttpsBlobUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (host !== 'blob.vercel-storage.com' && !host.endsWith('.blob.vercel-storage.com')) {
      return false;
    }
    return parsed.pathname.length > 1;
  } catch {
    return false;
  }
}

/**
 * Verifies Meta WhatsApp Cloud API X-Hub-Signature-256 HMAC header using raw request bytes.
 */
export function verifyWhatsAppWebhookSignature(
  rawBody: Buffer | undefined,
  signatureHeader: string | undefined,
  appSecret: string | undefined
): { valid: boolean; reason?: string } {
  const secret = (appSecret || '').trim();
  if (!secret) {
    return { valid: false, reason: 'WHATSAPP_APP_SECRET is not configured on the server.' };
  }
  if (!rawBody || !Buffer.isBuffer(rawBody) || rawBody.length === 0) {
    return { valid: false, reason: 'Missing raw webhook body.' };
  }
  const sig = typeof signatureHeader === 'string' ? signatureHeader.trim() : '';
  if (!sig.startsWith('sha256=')) {
    return { valid: false, reason: 'Missing or malformed X-Hub-Signature-256 header.' };
  }
  const providedHex = sig.slice('sha256='.length).toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(providedHex)) {
    return { valid: false, reason: 'Invalid SHA-256 signature format.' };
  }
  const expectedHex = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const providedBuf = Buffer.from(providedHex, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (providedBuf.length !== expectedBuf.length) {
    return { valid: false, reason: 'Webhook signature length mismatch.' };
  }
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return { valid: false, reason: 'Webhook signature verification failed.' };
  }
  return { valid: true };
}

export function getSafeClientErrorMessage(fallback: string): string {
  return fallback;
}
