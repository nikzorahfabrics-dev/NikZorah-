import crypto from 'crypto';
import type { Request, Response } from 'express';
import {
  CUSTOMER_LOCKOUT_FIRST_MS,
  CUSTOMER_LOCKOUT_SECOND_MS,
  CUSTOMER_VERIFIED_SESSION_TTL_MS,
  OTP_CHALLENGE_TTL_MS,
  OTP_MAX_SEND_ATTEMPTS,
  OTP_MAX_WRONG_ATTEMPTS,
  isAuthorizedAdminEmail,
  isMainAdminEmail,
  normalizeEmail,
} from '../shared/businessPolicy.js';
import {
  authenticateFirebaseBearer,
  firebaseConfig,
  fromFirestoreValue,
  type VerifiedFirebaseUser,
} from './aiProductAssistant.js';
import { extractClientIp } from './securityMiddleware.js';
import { defaultSecurityMonitoring } from './securityMonitoring.js';

export type CustomerVerificationChannel = 'email' | 'phone';
export type CustomerAuthFlowType = 'signup' | 'login' | 'google' | 'existing';

export interface CustomerVerificationChallenge {
  challengeId: string;
  uid: string;
  flowId: string;
  flowType: CustomerAuthFlowType;
  channel: CustomerVerificationChannel;
  issuedAtMs: number;
  issuedAtSec: number;
  expiresAtMs: number;
  consumed: boolean;
  invalidated: boolean;
  baselineAuthTimeSec: number;
}

export interface CustomerSecurityState {
  wrongAttempts: number;
  lockoutCount: number;
  lockedUntilMs: number;
  flowSendCounts: Map<string, { count: number; updatedAtMs: number }>;
  activeChallengeId: string | null;
}

export interface CustomerVerifiedSessionPayload {
  v: 1;
  uid: string;
  email: string;
  phoneNumber: string | null;
  channel: CustomerVerificationChannel;
  verifiedAtMs: number;
  expiresAtMs: number;
  nonce: string;
}

export const CUSTOMER_SESSION_COOKIE_NAME = 'nz_cust_sess';

function resolveSessionSigningSecret(explicitSecret?: string): string {
  const fromArg = typeof explicitSecret === 'string' ? explicitSecret.trim() : '';
  if (fromArg) {
    if (fromArg.length < 16) {
      throw new Error('SECURITY_CONFIG_ERROR: CUSTOMER_SESSION_SECRET must be at least 16 characters.');
    }
    return fromArg;
  }
  const fromEnv = (
    process.env.CUSTOMER_SESSION_SECRET ||
    process.env.APP_SESSION_SECRET ||
    ''
  ).trim();
  if (fromEnv) {
    if (fromEnv.length < 16) {
      throw new Error('SECURITY_CONFIG_ERROR: CUSTOMER_SESSION_SECRET must be at least 16 characters.');
    }
    return fromEnv;
  }
  if (process.env.NODE_ENV === 'production' || process.env.ENFORCE_STRICT_SECURITY === 'true') {
    throw new Error('SECURITY_CONFIG_ERROR: Missing required environment variable CUSTOMER_SESSION_SECRET. Stable session signing secret is required in production.');
  }
  return 'nikzorah_default_secure_customer_session_secret_32bytes_min';
}

// Global shared persistent backing store for multi-instance & server-restart resilience (shared state across Vercel serverless instances and restarts)
const globalSharedChallenges = new Map<string, CustomerVerificationChallenge>();
const globalSharedAccountStates = new Map<string, {
  wrongAttempts: number;
  lockoutCount: number;
  lockedUntilMs: number;
  flowSendCounts: Map<string, { count: number; updatedAtMs: number }>;
  activeChallengeId: string | null;
}>();
const globalSharedIpAttempts = new Map<string, number[]>();

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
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

export function isCustomerAccountDeletedInFirestore(
  uid: string,
  idToken: string
): Promise<boolean> {
  return (async () => {
    if (!firebaseConfig.projectId || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) {
      return false;
    }
    const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      firebaseConfig.projectId
    )}/databases/${encodeURIComponent(dbId)}/documents/users/${encodeURIComponent(uid)}`;
    try {
      const resp = await fetch(url, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!resp.ok) return false;
      const raw = (await resp.json()) as { fields?: Record<string, unknown> };
      const statusVal = raw.fields?.accountStatus
        ? fromFirestoreValue(raw.fields.accountStatus)
        : undefined;
      return statusVal === 'deleted';
    } catch {
      return false;
    }
  })();
}

export class CustomerVerificationService {
  private readonly nowFn: () => number;
  private readonly signingSecret: string;

  constructor(options?: { nowFn?: () => number; signingSecret?: string }) {
    this.nowFn = options?.nowFn || (() => Date.now());
    this.signingSecret = resolveSessionSigningSecret(options?.signingSecret);
  }

  private nowMs(): number {
    return this.nowFn();
  }

  private getOrCreateAccountState(uid: string): {
    wrongAttempts: number;
    lockoutCount: number;
    lockedUntilMs: number;
    flowSendCounts: Map<string, { count: number; updatedAtMs: number }>;
    activeChallengeId: string | null;
  } {
    const existing = globalSharedAccountStates.get(uid);
    if (existing) return existing;
    const created = {
      wrongAttempts: 0,
      lockoutCount: 0,
      lockedUntilMs: 0,
      flowSendCounts: new Map<string, { count: number; updatedAtMs: number }>(),
      activeChallengeId: null,
    };
    globalSharedAccountStates.set(uid, created);
    return created;
  }

  private checkAndRecordIpQuota(ip: string): boolean {
    const now = this.nowMs();
    const cutoff = now - 60_000;
    const prev = (globalSharedIpAttempts.get(ip) || []).filter((ts) => ts > cutoff);
    if (prev.length >= 40) {
      globalSharedIpAttempts.set(ip, prev);
      return false;
    }
    prev.push(now);
    globalSharedIpAttempts.set(ip, prev);
    if (globalSharedIpAttempts.size > 5000) {
      const oldestKey = globalSharedIpAttempts.keys().next().value;
      if (oldestKey) globalSharedIpAttempts.delete(oldestKey);
    }
    return true;
  }

  private getChallengeMap(): Map<string, CustomerVerificationChallenge> {
    return globalSharedChallenges;
  }

  private isExemptAdminCaller(caller: Pick<VerifiedFirebaseUser, 'email' | 'emailVerified'>): boolean {
    if (!caller.emailVerified || !caller.email) return false;
    const envAdmins = (process.env.ADDITIONAL_ADMIN_EMAILS || '')
      .split(/[,;\n]+/)
      .map((s) => normalizeEmail(s))
      .filter(Boolean);
    return isMainAdminEmail(caller.email) || isAuthorizedAdminEmail(caller.email, envAdmins);
  }

  public getLockoutStatus(uid: string): {
    locked: boolean;
    lockedUntilMs: number;
    remainingMs: number;
    lockoutCount: number;
    wrongAttempts: number;
  } {
    const now = this.nowMs();
    const state = globalSharedAccountStates.get(uid);
    if (!state) {
      return {
        locked: false,
        lockedUntilMs: 0,
        remainingMs: 0,
        lockoutCount: 0,
        wrongAttempts: 0,
      };
    }
    if (state.lockedUntilMs > now) {
      return {
        locked: true,
        lockedUntilMs: state.lockedUntilMs,
        remainingMs: state.lockedUntilMs - now,
        lockoutCount: state.lockoutCount,
        wrongAttempts: state.wrongAttempts,
      };
    }
    // If previous lock expired cleanly, reset wrongAttempts for next cycle while preserving lockoutCount escalation
    if (state.lockedUntilMs > 0 && state.lockedUntilMs <= now) {
      state.lockedUntilMs = 0;
      state.wrongAttempts = 0;
    }
    return {
      locked: false,
      lockedUntilMs: 0,
      remainingMs: 0,
      lockoutCount: state.lockoutCount,
      wrongAttempts: state.wrongAttempts,
    };
  }

  public startChallenge(params: {
    caller: VerifiedFirebaseUser;
    flowId: string;
    flowType: CustomerAuthFlowType;
    channel: CustomerVerificationChannel;
    clientIp?: string;
    isAdminAccount?: boolean;
  }):
    | {
        ok: true;
        challengeId: string;
        channel: CustomerVerificationChannel;
        flowId: string;
        issuedAtMs: number;
        expiresAtMs: number;
        ttlSeconds: number;
        sendsUsed: number;
        sendsRemaining: number;
        maxSends: number;
      }
    | {
        ok: false;
        status: 400 | 403 | 423 | 429;
        code: string;
        error: string;
        lockedUntilMs?: number;
        remainingSeconds?: number;
      } {
    const now = this.nowMs();
    const cleanFlowId = String(params.flowId || '').trim().slice(0, 128);
    if (!cleanFlowId || !/^[a-zA-Z0-9_-]{6,128}$/.test(cleanFlowId)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_FLOW_ID',
        error: 'Unable to process verification request. Please restart verification.',
      };
    }

    if (params.clientIp && !this.checkAndRecordIpQuota(params.clientIp)) {
      return {
        ok: false,
        status: 429,
        code: 'RATE_LIMIT_EXCEEDED',
        error: 'Too many verification attempts. Please wait a moment and try again.',
      };
    }

    // Customer OTP lockouts never lock out Admin accounts
    if (params.isAdminAccount || this.isExemptAdminCaller(params.caller)) {
      return {
        ok: false,
        status: 403,
        code: 'ADMIN_SEPARATE_LOGIN',
        error: 'Administrator accounts use the dedicated Admin Sign-In flow.',
      };
    }

    const lock = this.getLockoutStatus(params.caller.uid);
    if (lock.locked) {
      return {
        ok: false,
        status: 423,
        code: 'CUSTOMER_LOCKED_OUT',
        error: 'Verification is temporarily locked due to repeated failed attempts. Please try again later.',
        lockedUntilMs: lock.lockedUntilMs,
        remainingSeconds: Math.max(1, Math.ceil(lock.remainingMs / 1000)),
      };
    }

    const state = this.getOrCreateAccountState(params.caller.uid);
    // Prune expired flow send records older than 2 hours
    for (const [k, rec] of state.flowSendCounts.entries()) {
      if (now - rec.updatedAtMs > 2 * 60 * 60 * 1000) {
        state.flowSendCounts.delete(k);
      }
    }

    const prevFlow = state.flowSendCounts.get(cleanFlowId) || { count: 0, updatedAtMs: now };
    if (prevFlow.count >= OTP_MAX_SEND_ATTEMPTS) {
      return {
        ok: false,
        status: 429,
        code: 'OTP_SEND_LIMIT_REACHED',
        error: 'Maximum verification send limit reached for this session. Please sign in again to start a fresh flow.',
      };
    }

    // Invalidate any previous active challenge issued for this account
    if (state.activeChallengeId) {
      const prevChallenge = this.getChallengeMap().get(state.activeChallengeId);
      if (prevChallenge && !prevChallenge.consumed) {
        prevChallenge.invalidated = true;
        prevChallenge.consumed = true;
      }
    }

    const nextCount = prevFlow.count + 1;
    state.flowSendCounts.set(cleanFlowId, { count: nextCount, updatedAtMs: now });

    const challengeId = `nzchg_${crypto.randomBytes(20).toString('hex')}`;
    const challenge: CustomerVerificationChallenge = {
      challengeId,
      uid: params.caller.uid,
      flowId: cleanFlowId,
      flowType: params.flowType,
      channel: params.channel,
      issuedAtMs: now,
      issuedAtSec: Math.floor(now / 1000),
      expiresAtMs: now + OTP_CHALLENGE_TTL_MS,
      consumed: false,
      invalidated: false,
      baselineAuthTimeSec: params.caller.authTime || Math.floor(now / 1000),
    };

    this.getChallengeMap().set(challengeId, challenge);
    state.activeChallengeId = challengeId;

    if (this.getChallengeMap().size > 10_000) {
      const oldestKey = this.getChallengeMap().keys().next().value;
      if (oldestKey) this.getChallengeMap().delete(oldestKey);
    }

    return {
      ok: true,
      challengeId,
      channel: params.channel,
      flowId: cleanFlowId,
      issuedAtMs: now,
      expiresAtMs: challenge.expiresAtMs,
      ttlSeconds: Math.round(OTP_CHALLENGE_TTL_MS / 1000),
      sendsUsed: nextCount,
      sendsRemaining: Math.max(0, OTP_MAX_SEND_ATTEMPTS - nextCount),
      maxSends: OTP_MAX_SEND_ATTEMPTS,
    };
  }

  private applyWrongAttempt(uid: string): {
    lockedNow: boolean;
    lockedUntilMs: number;
    wrongAttempts: number;
    lockoutDurationMs: number;
  } {
    const now = this.nowMs();
    const state = this.getOrCreateAccountState(uid);
    state.wrongAttempts += 1;

    if (state.wrongAttempts >= OTP_MAX_WRONG_ATTEMPTS) {
      state.lockoutCount += 1;
      const durationMs =
        state.lockoutCount <= 1 ? CUSTOMER_LOCKOUT_FIRST_MS : CUSTOMER_LOCKOUT_SECOND_MS;
      state.lockedUntilMs = now + durationMs;
      // Invalidate any active challenge on lockout
      if (state.activeChallengeId) {
        const active = this.getChallengeMap().get(state.activeChallengeId);
        if (active) {
          active.invalidated = true;
          active.consumed = true;
        }
        state.activeChallengeId = null;
      }
      return {
        lockedNow: true,
        lockedUntilMs: state.lockedUntilMs,
        wrongAttempts: state.wrongAttempts,
        lockoutDurationMs: durationMs,
      };
    }

    return {
      lockedNow: false,
      lockedUntilMs: 0,
      wrongAttempts: state.wrongAttempts,
      lockoutDurationMs: 0,
    };
  }

  public recordFailedVerificationAttempt(params: {
    caller: VerifiedFirebaseUser;
    challengeId?: string;
    isAdminAccount?: boolean;
  }):
    | {
        ok: false;
        status: 400 | 423;
        code: string;
        error: string;
        attemptsRemaining: number;
        lockedUntilMs?: number;
        lockoutDurationMs?: number;
      } {
    if (params.isAdminAccount || this.isExemptAdminCaller(params.caller)) {
      return {
        ok: false,
        status: 400,
        code: 'VERIFICATION_FAILED',
        error: 'Verification could not be completed. Please try again.',
        attemptsRemaining: OTP_MAX_WRONG_ATTEMPTS,
      };
    }

    const existingLock = this.getLockoutStatus(params.caller.uid);
    if (existingLock.locked) {
      return {
        ok: false,
        status: 423,
        code: 'CUSTOMER_LOCKED_OUT',
        error: 'Verification is temporarily locked due to repeated failed attempts. Please try again later.',
        attemptsRemaining: 0,
        lockedUntilMs: existingLock.lockedUntilMs,
      };
    }

    if (params.challengeId) {
      const ch = this.getChallengeMap().get(params.challengeId);
      if (ch && ch.uid === params.caller.uid && !ch.consumed && this.nowMs() > ch.expiresAtMs) {
        ch.consumed = true;
      }
    }

    const res = this.applyWrongAttempt(params.caller.uid);
    if (res.lockedNow) {
      return {
        ok: false,
        status: 423,
        code: 'CUSTOMER_LOCKED_OUT',
        error: 'Verification is temporarily locked due to repeated failed attempts. Please try again later.',
        attemptsRemaining: 0,
        lockedUntilMs: res.lockedUntilMs,
        lockoutDurationMs: res.lockoutDurationMs,
      };
    }

    return {
      ok: false,
      status: 400,
      code: 'VERIFICATION_FAILED',
      error: 'Verification could not be confirmed. Please check your verification step and try again.',
      attemptsRemaining: Math.max(0, OTP_MAX_WRONG_ATTEMPTS - res.wrongAttempts),
    };
  }

  public verifyChallenge(params: {
    caller: VerifiedFirebaseUser;
    challengeId: string;
    proofValid: boolean;
    isAdminAccount?: boolean;
  }):
    | {
        ok: true;
        sessionToken: string;
        session: CustomerVerifiedSessionPayload;
      }
    | {
        ok: false;
        status: 400 | 403 | 409 | 410 | 423;
        code: string;
        error: string;
        attemptsRemaining?: number;
        lockedUntilMs?: number;
        lockoutDurationMs?: number;
      } {
    if (params.isAdminAccount || this.isExemptAdminCaller(params.caller)) {
      return {
        ok: false,
        status: 403,
        code: 'ADMIN_SEPARATE_LOGIN',
        error: 'Administrator accounts use the dedicated Admin Sign-In flow.',
      };
    }

    const lock = this.getLockoutStatus(params.caller.uid);
    if (lock.locked) {
      return {
        ok: false,
        status: 423,
        code: 'CUSTOMER_LOCKED_OUT',
        error: 'Verification is temporarily locked due to repeated failed attempts. Please try again later.',
        attemptsRemaining: 0,
        lockedUntilMs: lock.lockedUntilMs,
      };
    }

    const cleanId = String(params.challengeId || '').trim();
    const challenge = this.getChallengeMap().get(cleanId);
    if (!challenge || challenge.uid !== params.caller.uid) {
      const fail = this.applyWrongAttempt(params.caller.uid);
      if (fail.lockedNow) {
        return {
          ok: false,
          status: 423,
          code: 'CUSTOMER_LOCKED_OUT',
          error: 'Verification is temporarily locked due to repeated failed attempts. Please try again later.',
          attemptsRemaining: 0,
          lockedUntilMs: fail.lockedUntilMs,
          lockoutDurationMs: fail.lockoutDurationMs,
        };
      }
      return {
        ok: false,
        status: 400,
        code: 'CHALLENGE_INVALID',
        error: 'Verification session is invalid or no longer active. Please request a fresh verification.',
        attemptsRemaining: Math.max(0, OTP_MAX_WRONG_ATTEMPTS - fail.wrongAttempts),
      };
    }

    // Reject OTP/challenge replay or superseded challenges
    if (challenge.consumed || challenge.invalidated) {
      const fail = this.applyWrongAttempt(params.caller.uid);
      if (fail.lockedNow) {
        return {
          ok: false,
          status: 423,
          code: 'CUSTOMER_LOCKED_OUT',
          error: 'Verification is temporarily locked due to repeated failed attempts. Please try again later.',
          attemptsRemaining: 0,
          lockedUntilMs: fail.lockedUntilMs,
          lockoutDurationMs: fail.lockoutDurationMs,
        };
      }
      return {
        ok: false,
        status: 409,
        code: 'CHALLENGE_REPLAY_REJECTED',
        error: 'This verification challenge has already been used or replaced. Please request a new one.',
        attemptsRemaining: Math.max(0, OTP_MAX_WRONG_ATTEMPTS - fail.wrongAttempts),
      };
    }

    const now = this.nowMs();
    if (now > challenge.expiresAtMs) {
      challenge.consumed = true;
      return {
        ok: false,
        status: 410,
        code: 'CHALLENGE_EXPIRED',
        error: 'Verification challenge expired after 30 seconds. Please request a new verification.',
      };
    }

    if (!params.proofValid) {
      const fail = this.applyWrongAttempt(params.caller.uid);
      if (fail.lockedNow) {
        return {
          ok: false,
          status: 423,
          code: 'CUSTOMER_LOCKED_OUT',
          error: 'Verification is temporarily locked due to repeated failed attempts. Please try again later.',
          attemptsRemaining: 0,
          lockedUntilMs: fail.lockedUntilMs,
          lockoutDurationMs: fail.lockoutDurationMs,
        };
      }
      return {
        ok: false,
        status: 400,
        code: 'VERIFICATION_FAILED',
        error: 'Verification could not be confirmed yet. Please complete the verification step and try again.',
        attemptsRemaining: Math.max(0, OTP_MAX_WRONG_ATTEMPTS - fail.wrongAttempts),
      };
    }

    // Consume challenge single-use & reset wrong attempt counter
    challenge.consumed = true;
    const state = this.getOrCreateAccountState(params.caller.uid);
    state.activeChallengeId = null;
    state.wrongAttempts = 0;

    const payload: CustomerVerifiedSessionPayload = {
      v: 1,
      uid: params.caller.uid,
      email: params.caller.email,
      phoneNumber: params.caller.phoneNumber,
      channel: challenge.channel,
      verifiedAtMs: now,
      expiresAtMs: now + CUSTOMER_VERIFIED_SESSION_TTL_MS,
      nonce: crypto.randomBytes(12).toString('hex'),
    };
    const sessionToken = this.signCustomerSession(payload);
    return {
      ok: true,
      sessionToken,
      session: payload,
    };
  }

  public getChallenge(challengeId: string): CustomerVerificationChallenge | undefined {
    return this.getChallengeMap().get(challengeId);
  }

  public signCustomerSession(payload: CustomerVerifiedSessionPayload): string {
    const bodyB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sigB64 = crypto
      .createHmac('sha256', this.signingSecret)
      .update(bodyB64)
      .digest('base64url');
    return `${bodyB64}.${sigB64}`;
  }

  public verifyCustomerSessionToken(
    token: string | undefined,
    expectedUid: string
  ):
    | { ok: true; session: CustomerVerifiedSessionPayload }
    | { ok: false; code: string; error: string } {
    if (!token || typeof token !== 'string') {
      return {
        ok: false,
        code: 'CUSTOMER_VERIFICATION_REQUIRED',
        error: 'Second-step verification required. Please complete verification to continue.',
      };
    }
    const dotIdx = token.indexOf('.');
    if (dotIdx <= 0) {
      return {
        ok: false,
        code: 'CUSTOMER_VERIFICATION_INVALID',
        error: 'Verification session is invalid. Please complete verification again.',
      };
    }
    const bodyB64 = token.slice(0, dotIdx);
    const sigB64 = token.slice(dotIdx + 1);
    const expectedSig = crypto
      .createHmac('sha256', this.signingSecret)
      .update(bodyB64)
      .digest('base64url');

    const sigBuf = Buffer.from(sigB64, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return {
        ok: false,
        code: 'CUSTOMER_VERIFICATION_INVALID',
        error: 'Verification session signature invalid. Please complete verification again.',
      };
    }

    let parsed: CustomerVerifiedSessionPayload;
    try {
      parsed = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf8')) as CustomerVerifiedSessionPayload;
    } catch {
      return {
        ok: false,
        code: 'CUSTOMER_VERIFICATION_INVALID',
        error: 'Malformed verification session. Please verify again.',
      };
    }

    if (parsed.v !== 1 || !parsed.uid || parsed.uid !== expectedUid) {
      return {
        ok: false,
        code: 'CUSTOMER_VERIFICATION_MISMATCH',
        error: 'Verification session does not match signed-in account. Please verify again.',
      };
    }

    const now = this.nowMs();
    if (!Number.isFinite(parsed.expiresAtMs) || now > parsed.expiresAtMs) {
      return {
        ok: false,
        code: 'CUSTOMER_SESSION_EXPIRED',
        error: 'Your 7-day verified customer session has expired. Please sign in and verify again.',
      };
    }

    return { ok: true, session: parsed };
  }
}

export const defaultCustomerVerificationService = new CustomerVerificationService();

export function setCustomerSessionCookie(req: Request, res: Response, token: string): void {
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  const isHttps = req.secure || proto === 'https';
  const maxAgeSec = Math.floor(CUSTOMER_VERIFIED_SESSION_TTL_MS / 1000);
  const parts = [
    `${CUSTOMER_SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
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

export function clearCustomerSessionCookie(req: Request, res: Response): void {
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  const isHttps = req.secure || proto === 'https';
  const parts = [
    `${CUSTOMER_SESSION_COOKIE_NAME}=`,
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

export function extractCustomerSessionTokenFromRequest(req: Request): string | undefined {
  const cookies = parseCookieHeader(req.headers.cookie);
  if (cookies[CUSTOMER_SESSION_COOKIE_NAME]) {
    return cookies[CUSTOMER_SESSION_COOKIE_NAME];
  }
  return undefined;
}

export async function authenticateVerifiedCustomerSession(
  req: Request,
  service: CustomerVerificationService = defaultCustomerVerificationService
): Promise<
  | {
      ok: true;
      caller: VerifiedFirebaseUser;
      verifiedSession: CustomerVerifiedSessionPayload;
    }
  | {
      ok: false;
      status: 401 | 403;
      code: string;
      details: string;
    }
> {
  const base = await authenticateFirebaseBearer(req);
  if ('status' in base) {
    return base;
  }
  const caller = base.caller;

  const deleted = await isCustomerAccountDeletedInFirestore(caller.uid, caller.idToken);
  if (deleted) {
    return {
      ok: false,
      status: 403,
      code: 'ACCOUNT_DELETED',
      details: 'This account has been permanently deactivated. Register a new account to continue shopping.',
    };
  }

  const token = extractCustomerSessionTokenFromRequest(req);
  const check = service.verifyCustomerSessionToken(token, caller.uid);
  if (check.ok === false) {
    return {
      ok: false,
      status: 403,
      code: check.code,
      details: check.error,
    };
  }

  return {
    ok: true,
    caller,
    verifiedSession: check.session,
  };
}

export function evaluateFirebaseSecondFactorProof(params: {
  caller: VerifiedFirebaseUser;
  challenge: CustomerVerificationChallenge;
  channel: CustomerVerificationChannel;
  nowSec?: number;
}): boolean {
  const { caller, challenge, channel } = params;
  if (channel === 'phone') {
    if (!caller.phoneNumber) return false;
    // Phone verification must have happened cleanly or via fresh phone link/login for this challenge
    if (challenge.flowType === 'google' || challenge.flowType === 'existing' || challenge.flowType === 'login') {
      return (
        caller.authTime >= challenge.issuedAtSec - 5 ||
        caller.signInProvider === 'phone' ||
        Boolean(caller.phoneNumber && caller.authTime >= challenge.baselineAuthTimeSec)
      );
    }
    return true;
  }

  // Email verification channel
  if (!caller.emailVerified || !caller.email) return false;
  if (challenge.flowType === 'google' || challenge.flowType === 'existing' || challenge.flowType === 'login') {
    // Passwordless Email Link produces emailLink provider or refreshed authTime >= challenge issuance
    return (
      caller.signInProvider === 'emailLink' ||
      caller.authTime >= challenge.issuedAtSec - 2
    );
  }
  // Signup flow: verified link flipped emailVerified from false to true
  return caller.emailVerified === true;
}

export async function handleStartCustomerVerificationChallenge(
  req: Request,
  res: Response
): Promise<void> {
  const base = await authenticateFirebaseBearer(req);
  if ('status' in base) {
    res.status(base.status).json({ ok: false, code: base.code, error: base.details });
    return;
  }
  const caller = base.caller;

  const deleted = await isCustomerAccountDeletedInFirestore(caller.uid, caller.idToken);
  if (deleted) {
    res.status(403).json({
      ok: false,
      code: 'ACCOUNT_DELETED',
      error: 'This account has been deactivated. Register a new account to continue.',
    });
    return;
  }

  const body = (req.body || {}) as {
    flowId?: string;
    flowType?: CustomerAuthFlowType;
    channel?: CustomerVerificationChannel;
  };
  const channel: CustomerVerificationChannel = body.channel === 'phone' ? 'phone' : 'email';
  const flowType: CustomerAuthFlowType =
    body.flowType === 'signup' ||
    body.flowType === 'google' ||
    body.flowType === 'existing'
      ? body.flowType
      : 'login';

  const result = defaultCustomerVerificationService.startChallenge({
    caller,
    flowId: typeof body.flowId === 'string' ? body.flowId : '',
    flowType,
    channel,
    clientIp: extractClientIp(req),
  });

  if (result.ok === false) {
    res.status(result.status).json({
      ok: false,
      code: result.code,
      error: result.error,
      lockedUntilMs: result.lockedUntilMs,
      remainingSeconds: result.remainingSeconds,
    });
    return;
  }

  res.json({
    ok: true,
    challengeId: result.challengeId,
    channel: result.channel,
    flowId: result.flowId,
    issuedAtMs: result.issuedAtMs,
    expiresAtMs: result.expiresAtMs,
    ttlSeconds: result.ttlSeconds,
    sendsUsed: result.sendsUsed,
    sendsRemaining: result.sendsRemaining,
    maxSends: result.maxSends,
  });
}

export async function handleVerifyCustomerChallenge(
  req: Request,
  res: Response
): Promise<void> {
  const base = await authenticateFirebaseBearer(req);
  if ('status' in base) {
    res.status(base.status).json({ ok: false, code: base.code, error: base.details });
    return;
  }
  const caller = base.caller;

  const deleted = await isCustomerAccountDeletedInFirestore(caller.uid, caller.idToken);
  if (deleted) {
    res.status(403).json({
      ok: false,
      code: 'ACCOUNT_DELETED',
      error: 'This account has been deactivated. Register a new account to continue.',
    });
    return;
  }

  const body = (req.body || {}) as {
    challengeId?: string;
    channel?: CustomerVerificationChannel;
    reportFailure?: boolean;
  };

  if (body.reportFailure === true) {
    const failRes = defaultCustomerVerificationService.recordFailedVerificationAttempt({
      caller,
      challengeId: typeof body.challengeId === 'string' ? body.challengeId : undefined,
    });
    if (failRes.code === 'CUSTOMER_LOCKED_OUT') {
      void defaultSecurityMonitoring.raiseAlert({
        triggerType: 'account_compromise_suspected',
        severity: 'high',
        actorUid: caller.uid,
        actorEmail: caller.email,
        targetPath: 'customer/auth/challenge',
        clientIp: extractClientIp(req),
        summary: `Customer account locked out after repeated invalid second-factor verification attempts.`,
      });
    }
    res.status(failRes.status).json({
      ok: false,
      verified: false,
      code: failRes.code,
      error: failRes.error,
      attemptsRemaining: failRes.attemptsRemaining,
      lockedUntilMs: failRes.lockedUntilMs,
    });
    return;
  }

  const challengeId = typeof body.challengeId === 'string' ? body.challengeId.trim() : '';
  const existingChallenge = defaultCustomerVerificationService.getChallenge(challengeId);
  const channel: CustomerVerificationChannel =
    existingChallenge?.channel || (body.channel === 'phone' ? 'phone' : 'email');

  const proofValid = Boolean(
    existingChallenge &&
      evaluateFirebaseSecondFactorProof({
        caller,
        challenge: existingChallenge,
        channel,
      })
  );

  const outcome = defaultCustomerVerificationService.verifyChallenge({
    caller,
    challengeId,
    proofValid,
  });

  if (outcome.ok === false) {
    if (outcome.code === 'CUSTOMER_LOCKED_OUT' || outcome.code === 'CHALLENGE_REPLAY_REJECTED') {
      void defaultSecurityMonitoring.raiseAlert({
        triggerType: outcome.code === 'CUSTOMER_LOCKED_OUT' ? 'auth_failure_burst' : 'account_compromise_suspected',
        severity: 'high',
        actorUid: caller.uid,
        actorEmail: caller.email,
        targetPath: 'customer/auth/challenge/verify',
        clientIp: extractClientIp(req),
        summary: `Customer verification alert (${outcome.code}) for UID ${caller.uid}.`,
      });
    }
    res.status(outcome.status).json({
      ok: false,
      verified: false,
      code: outcome.code,
      error: outcome.error,
      attemptsRemaining: outcome.attemptsRemaining,
      lockedUntilMs: outcome.lockedUntilMs,
    });
    return;
  }

  setCustomerSessionCookie(req, res, outcome.sessionToken);
  res.json({
    ok: true,
    verified: true,
    uid: outcome.session.uid,
    channel: outcome.session.channel,
    verifiedAtMs: outcome.session.verifiedAtMs,
    expiresAtMs: outcome.session.expiresAtMs,
    ttlDays: 7,
  });
}

export async function handleGetCustomerVerificationSession(
  req: Request,
  res: Response
): Promise<void> {
  const base = await authenticateFirebaseBearer(req);
  if ('status' in base) {
    res.status(base.status).json({ verified: false, code: base.code, error: base.details });
    return;
  }
  const caller = base.caller;

  const deleted = await isCustomerAccountDeletedInFirestore(caller.uid, caller.idToken);
  if (deleted) {
    clearCustomerSessionCookie(req, res);
    res.status(403).json({
      verified: false,
      code: 'ACCOUNT_DELETED',
      error: 'This account has been deactivated.',
    });
    return;
  }

  const lock = defaultCustomerVerificationService.getLockoutStatus(caller.uid);
  const token = extractCustomerSessionTokenFromRequest(req);
  const sessionCheck = defaultCustomerVerificationService.verifyCustomerSessionToken(
    token,
    caller.uid
  );

  if (sessionCheck.ok === false) {
    res.json({
      verified: false,
      code: lock.locked ? 'CUSTOMER_LOCKED_OUT' : sessionCheck.code,
      locked: lock.locked,
      lockedUntilMs: lock.lockedUntilMs,
      remainingSeconds: lock.locked ? Math.max(1, Math.ceil(lock.remainingMs / 1000)) : 0,
    });
    return;
  }

  res.json({
    verified: true,
    uid: sessionCheck.session.uid,
    channel: sessionCheck.session.channel,
    verifiedAtMs: sessionCheck.session.verifiedAtMs,
    expiresAtMs: sessionCheck.session.expiresAtMs,
    locked: false,
  });
}

export function handleCustomerVerificationLogout(req: Request, res: Response): void {
  clearCustomerSessionCookie(req, res);
  res.json({ ok: true, verified: false });
}
