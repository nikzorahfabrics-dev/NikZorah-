import crypto from 'crypto';
import type { Request, Response } from 'express';
import {
  ADMIN_PERSISTENT_SESSION_TTL_MS,
  DEFAULT_SECONDARY_ADMIN_PERMISSIONS,
  PRIMARY_ADMIN_EMAIL,
  isMainAdminEmail,
  isValidAsciiEmail,
  normalizeEmail,
  normalizeSecondaryAdminList,
  normalizeSecondaryAdminPermissions,
  validateCustomerPasswordPolicy,
  type SecondaryAdminPermissions,
} from '../shared/businessPolicy.js';
import {
  authenticateProductAdmin,
  firebaseConfig,
  requireMainAdminCaller,
  revokeAdminSession,
  verifyFirebaseIdToken,
  verifyRecentAdminReauth,
  type VerifiedFirebaseUser,
} from './aiProductAssistant.js';
import {
  clearAdminSessionCookie,
  createAdminSessionToken,
  listActivePersistedAdminSessions,
  registerPersistedAdminSession,
  revokeAllPersistedAdminSessionsForEmail,
  revokePersistedAdminSessionById,
  setAdminSessionCookie,
} from './adminSessionToken.js';
import { getAdminFirebaseServices } from './firebaseAdmin.js';
import { extractClientIp } from './securityMiddleware.js';
import { defaultSecurityMonitoring } from './securityMonitoring.js';

export interface AdminCredentialRecord {
  email: string;
  passwordHash: string;
  salt: string;
  algo: 'scrypt_v1';
  updatedAtMs: number;
  updatedAtIso: string;
  updatedBy: string;
}

const MEMORY_ADMIN_CREDENTIALS = new Map<string, AdminCredentialRecord>();

function isTestRuntime(): boolean {
  return Boolean(process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV === 'test');
}

export function hashAdminCredentialKey(email: string): string {
  const norm = normalizeEmail(email);
  return crypto.createHash('sha256').update(`admin_cred:${norm}`).digest('hex');
}

export function hashSeparateAdminPassword(
  password: string,
  saltHex?: string
): { salt: string; passwordHash: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return {
    salt,
    passwordHash: derived.toString('hex'),
  };
}

export function verifySeparateAdminPasswordHash(
  password: string,
  record: Pick<AdminCredentialRecord, 'salt' | 'passwordHash'>
): boolean {
  if (!password || !record?.salt || !record?.passwordHash) return false;
  try {
    const derived = crypto.scryptSync(password, record.salt, 64, { N: 16384, r: 8, p: 1 });
    const expected = Buffer.from(record.passwordHash, 'hex');
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export async function getAdminCredentialRecord(email: string): Promise<AdminCredentialRecord | null> {
  const norm = normalizeEmail(email);
  if (!norm) return null;
  const docId = hashAdminCredentialKey(norm);

  if (!isTestRuntime()) {
    const services = getAdminFirebaseServices();
    if (services.ok) {
      try {
        const snap = await services.firestore.collection('adminCredentials').doc(docId).get();
        if (snap.exists) {
          const rec = snap.data() as AdminCredentialRecord;
          MEMORY_ADMIN_CREDENTIALS.set(docId, rec);
          return rec;
        }
      } catch {
        // Fallback to memory cache
      }
    }
  }

  return MEMORY_ADMIN_CREDENTIALS.get(docId) || null;
}

export async function setAdminCredentialRecord(
  email: string,
  plainPassword: string,
  updatedBy: string
): Promise<AdminCredentialRecord> {
  const norm = normalizeEmail(email);
  const docId = hashAdminCredentialKey(norm);
  const { salt, passwordHash } = hashSeparateAdminPassword(plainPassword);
  const nowMs = Date.now();
  const record: AdminCredentialRecord = {
    email: norm,
    passwordHash,
    salt,
    algo: 'scrypt_v1',
    updatedAtMs: nowMs,
    updatedAtIso: new Date(nowMs).toISOString(),
    updatedBy,
  };

  MEMORY_ADMIN_CREDENTIALS.set(docId, record);

  if (!isTestRuntime()) {
    const services = getAdminFirebaseServices();
    if (services.ok) {
      await services.firestore.collection('adminCredentials').doc(docId).set(record);
    }
  }

  return record;
}

export function resetMemoryAdminCredentialsForTests(): void {
  MEMORY_ADMIN_CREDENTIALS.clear();
}

export interface AdminRegistrySnapshot {
  secondaryAdminEmails: string[];
  pausedSecondaryAdmins: string[];
  secondaryAdminPermissions: Record<string, SecondaryAdminPermissions>;
}

async function loadAdminRegistrySnapshot(): Promise<AdminRegistrySnapshot> {
  const empty: AdminRegistrySnapshot = {
    secondaryAdminEmails: [],
    pausedSecondaryAdmins: [],
    secondaryAdminPermissions: {},
  };
  if (isTestRuntime()) return empty;
  const services = getAdminFirebaseServices();
  if (!services.ok) return empty;
  try {
    const snap = await services.firestore.collection('adminConfig').doc('registry').get();
    if (!snap.exists) return empty;
    const data = snap.data() || {};
    const secondaryAdminEmails = normalizeSecondaryAdminList(
      Array.isArray(data.secondaryAdminEmails)
        ? data.secondaryAdminEmails.filter((v): v is string => typeof v === 'string')
        : []
    );
    const pausedSecondaryAdmins = Array.isArray(data.pausedSecondaryAdmins)
      ? data.pausedSecondaryAdmins
          .filter((v): v is string => typeof v === 'string')
          .map((e) => normalizeEmail(e))
          .filter(Boolean)
      : [];
    const permsOut: Record<string, SecondaryAdminPermissions> = {};
    if (data.secondaryAdminPermissions && typeof data.secondaryAdminPermissions === 'object') {
      for (const [k, v] of Object.entries(data.secondaryAdminPermissions as Record<string, unknown>)) {
        const norm = normalizeEmail(k);
        if (norm) permsOut[norm] = normalizeSecondaryAdminPermissions(v);
      }
    }
    return {
      secondaryAdminEmails,
      pausedSecondaryAdmins,
      secondaryAdminPermissions: permsOut,
    };
  } catch {
    return empty;
  }
}

export interface AdminAuthAdapter {
  getRegistry(): Promise<AdminRegistrySnapshot>;
  getUidForAdminEmail(email: string): Promise<string | null>;
  createCustomToken(uid: string): Promise<string | null>;
  verifyFirebasePasswordFallback(email: string, password: string): Promise<boolean>;
  revokeFirebaseRefreshTokens(uid: string): Promise<void>;
}

class FirebaseAdminAuthAdapter implements AdminAuthAdapter {
  getRegistry(): Promise<AdminRegistrySnapshot> {
    return loadAdminRegistrySnapshot();
  }

  async getUidForAdminEmail(email: string): Promise<string | null> {
    const services = getAdminFirebaseServices();
    if (!services.ok) return null;
    try {
      const user = await services.auth.getUserByEmail(email);
      return user.uid;
    } catch {
      try {
        const created = await services.auth.createUser({
          email,
          emailVerified: true,
        });
        return created.uid;
      } catch {
        return null;
      }
    }
  }

  async createCustomToken(uid: string): Promise<string | null> {
    const services = getAdminFirebaseServices();
    if (!services.ok) return null;
    try {
      return await services.auth.createCustomToken(uid);
    } catch {
      return null;
    }
  }

  async verifyFirebasePasswordFallback(email: string, password: string): Promise<boolean> {
    if (!firebaseConfig.apiKey) return false;
    try {
      const resp = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email,
            password,
            returnSecureToken: true,
          }),
        }
      );
      return resp.ok;
    } catch {
      return false;
    }
  }

  async revokeFirebaseRefreshTokens(uid: string): Promise<void> {
    const services = getAdminFirebaseServices();
    if (!services.ok || !uid) return;
    try {
      await services.auth.revokeRefreshTokens(uid);
    } catch {
      // Best effort
    }
  }
}

export const defaultAdminAuthAdapter: AdminAuthAdapter = new FirebaseAdminAuthAdapter();

function resolveAdminRoleAndPermissions(
  email: string,
  registry: AdminRegistrySnapshot
):
  | { authorized: true; role: 'main_admin' | 'secondary_admin'; permissions: SecondaryAdminPermissions }
  | { authorized: false; code: 'ADMIN_EMAIL_REQUIRED' | 'ADMIN_ACCESS_PAUSED'; error: string } {
  const norm = normalizeEmail(email);
  if (!norm) {
    return {
      authorized: false,
      code: 'ADMIN_EMAIL_REQUIRED',
      error: 'Valid Admin email address required.',
    };
  }
  if (isMainAdminEmail(norm)) {
    return {
      authorized: true,
      role: 'main_admin',
      permissions: { ...DEFAULT_SECONDARY_ADMIN_PERMISSIONS },
    };
  }
  if (!registry.secondaryAdminEmails.includes(norm)) {
    return {
      authorized: false,
      code: 'ADMIN_EMAIL_REQUIRED',
      error: 'Access denied. Only Main Admin and approved Secondary Admins may sign in here.',
    };
  }
  if (registry.pausedSecondaryAdmins.includes(norm)) {
    return {
      authorized: false,
      code: 'ADMIN_ACCESS_PAUSED',
      error: 'Your Secondary Admin access has been paused by the Main Admin.',
    };
  }
  return {
    authorized: true,
    role: 'secondary_admin',
    permissions: registry.secondaryAdminPermissions[norm]
      ? { ...registry.secondaryAdminPermissions[norm] }
      : { ...DEFAULT_SECONDARY_ADMIN_PERMISSIONS },
  };
}

async function issuePersistentAdminSessionResponse(params: {
  req: Request;
  res: Response;
  uid: string;
  email: string;
  role: 'main_admin' | 'secondary_admin';
  provider: 'admin_password' | 'google';
  permissions: SecondaryAdminPermissions;
  customToken?: string | null;
}): Promise<void> {
  const nowMs = Date.now();
  const sessionId = `asess_${crypto.randomBytes(16).toString('hex')}`;
  const { token, payload } = createAdminSessionToken(
    {
      sessionId,
      uid: params.uid,
      email: params.email,
      role: params.role,
      provider: params.provider,
      authTime: Math.floor(nowMs / 1000),
      ttlMs: ADMIN_PERSISTENT_SESSION_TTL_MS,
    },
    undefined,
    nowMs
  );

  await registerPersistedAdminSession({
    sessionId,
    uid: params.uid,
    email: normalizeEmail(params.email) || params.email,
    role: params.role,
    provider: params.provider,
    createdAtMs: nowMs,
    lastSeenAtMs: nowMs,
    expiresAtMs: payload.expiresAtMs,
    revokedAtMs: 0,
    ipAddress: extractClientIp(params.req),
    userAgent:
      typeof params.req.headers['user-agent'] === 'string'
        ? params.req.headers['user-agent']
        : '',
  });

  setAdminSessionCookie(params.req, params.res, token, ADMIN_PERSISTENT_SESSION_TTL_MS);

  defaultSecurityMonitoring.recordLog({
    eventType: 'admin_login_success',
    severity: 'low',
    actorUid: params.uid,
    actorEmail: params.email,
    targetPath: `admin/auth/${params.provider}`,
    clientIp: extractClientIp(params.req),
    outcome: 'allowed',
    summary: `Admin signed in via ${params.provider === 'google' ? 'Google' : 'Separate Admin Password'} (${params.role}).`,
  });
  await defaultSecurityMonitoring.flushPersistence();

  params.res.json({
    ok: true,
    authorized: true,
    role: params.role,
    isMainAdmin: params.role === 'main_admin',
    uid: params.uid,
    email: params.email,
    permissions: params.permissions,
    adminEmail: PRIMARY_ADMIN_EMAIL,
    ...(params.customToken ? { customToken: params.customToken } : {}),
    persistent: true,
  });
}

export async function handleAdminPasswordLogin(
  req: Request,
  res: Response,
  deps?: { adapter?: AdminAuthAdapter }
): Promise<void> {
  const body = (req.body || {}) as { email?: string; password?: string };
  const rawEmail = typeof body.email === 'string' ? body.email.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!isValidAsciiEmail(rawEmail) || !password) {
    res.status(400).json({
      ok: false,
      authorized: false,
      code: 'CREDENTIALS_REQUIRED',
      error: 'Admin email and Admin password are required.',
    });
    return;
  }

  const email = normalizeEmail(rawEmail);
  const adapter = deps?.adapter || defaultAdminAuthAdapter;
  const registry = await adapter.getRegistry();
  const roleCheck = resolveAdminRoleAndPermissions(email, registry);

  if (roleCheck.authorized === false) {
    defaultSecurityMonitoring.recordLog({
      eventType: 'unauthorized_admin_login_attempt',
      severity: 'medium',
      actorEmail: email,
      targetPath: '/api/admin/auth/login',
      clientIp: extractClientIp(req),
      outcome: 'blocked',
      summary: `Rejected unauthorized Admin login attempt for ${email}.`,
    });
    await defaultSecurityMonitoring.flushPersistence();
    res.status(403).json({
      ok: false,
      authorized: false,
      code: roleCheck.code,
      error: roleCheck.error,
    });
    return;
  }

  const credRecord = await getAdminCredentialRecord(email);
  let passwordValid = false;

  if (credRecord) {
    passwordValid = verifySeparateAdminPasswordHash(password, credRecord);
  } else if (roleCheck.role === 'main_admin') {
    // Bootstrap compatibility if Main Admin hasn't customized separate Admin password in Firestore yet
    passwordValid = await adapter.verifyFirebasePasswordFallback(email, password);
  } else {
    res.status(403).json({
      ok: false,
      authorized: false,
      code: 'ADMIN_PASSWORD_NOT_SET',
      error:
        'A Separate Admin Password has not been set for this Secondary Admin yet. Sign in with Google or ask the Main Admin to set your Admin password.',
    });
    return;
  }

  if (!passwordValid) {
    // CRITICAL REQUIREMENT:
    // Wrong Admin password attempts NEVER auto-lock Admin accounts and NEVER trigger security alerts after 3 attempts (audit-log only).
    defaultSecurityMonitoring.recordLog({
      eventType: 'admin_login_failed_audit',
      severity: 'low',
      actorEmail: email,
      targetPath: '/api/admin/auth/login',
      clientIp: extractClientIp(req),
      outcome: 'blocked',
      summary: `Audit: Wrong Admin password entered for ${email} (no lockout or alert triggered).`,
    });
    await defaultSecurityMonitoring.flushPersistence();
    res.status(401).json({
      ok: false,
      authorized: false,
      locked: false,
      code: 'INVALID_ADMIN_CREDENTIALS',
      error: 'Incorrect Admin email or Admin password.',
    });
    return;
  }

  const uid =
    (await adapter.getUidForAdminEmail(email)) ||
    `adm_${hashAdminCredentialKey(email).slice(0, 20)}`;
  const customToken = await adapter.createCustomToken(uid);

  await issuePersistentAdminSessionResponse({
    req,
    res,
    uid,
    email,
    role: roleCheck.role,
    provider: 'admin_password',
    permissions: roleCheck.permissions,
    customToken,
  });
}

export async function handleAdminGoogleLogin(
  req: Request,
  res: Response,
  deps?: { adapter?: AdminAuthAdapter }
): Promise<void> {
  const body = (req.body || {}) as { idToken?: string };
  const headerToken = (req.headers.authorization || '').match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || '';
  const idToken = (typeof body.idToken === 'string' && body.idToken.trim()) || headerToken;

  if (!idToken) {
    res.status(401).json({
      ok: false,
      authorized: false,
      code: 'AUTH_REQUIRED',
      error: 'Google authentication token is required.',
    });
    return;
  }

  let caller: VerifiedFirebaseUser;
  try {
    caller = await verifyFirebaseIdToken(idToken);
  } catch {
    res.status(401).json({
      ok: false,
      authorized: false,
      code: 'AUTH_INVALID_OR_EXPIRED',
      error: 'Google sign-in session is invalid or expired. Please try again.',
    });
    return;
  }

  if (caller.signInProvider !== 'google.com' || caller.emailVerified !== true || !caller.email) {
    res.status(403).json({
      ok: false,
      authorized: false,
      code: 'GOOGLE_VERIFIED_REQUIRED',
      error: 'Verified Google account sign-in is required for Admin access.',
    });
    return;
  }

  const adapter = deps?.adapter || defaultAdminAuthAdapter;
  const registry = await adapter.getRegistry();
  const roleCheck = resolveAdminRoleAndPermissions(caller.email, registry);

  if (roleCheck.authorized === false) {
    defaultSecurityMonitoring.recordLog({
      eventType: 'unauthorized_admin_google_attempt',
      severity: 'medium',
      actorUid: caller.uid,
      actorEmail: caller.email,
      targetPath: '/api/admin/auth/google',
      clientIp: extractClientIp(req),
      outcome: 'blocked',
      summary: `Blocked unauthorized Google account from Admin login: ${caller.email}.`,
    });
    await defaultSecurityMonitoring.flushPersistence();
    res.status(403).json({
      ok: false,
      authorized: false,
      code: roleCheck.code,
      error: roleCheck.error,
    });
    return;
  }

  await issuePersistentAdminSessionResponse({
    req,
    res,
    uid: caller.uid,
    email: caller.email,
    role: roleCheck.role,
    provider: 'google',
    permissions: roleCheck.permissions,
  });
}

export async function handleAdminEstablishSession(
  req: Request,
  res: Response
): Promise<void> {
  const authResult = await authenticateProductAdmin(req);
  if ('status' in authResult) {
    res.status(authResult.status).json({
      ok: false,
      authorized: false,
      code: authResult.code,
      error: authResult.details,
    });
    return;
  }
  const caller = authResult.caller;
  await issuePersistentAdminSessionResponse({
    req,
    res,
    uid: caller.uid,
    email: caller.email,
    role: caller.isMainAdmin ? 'main_admin' : 'secondary_admin',
    provider: caller.signInProvider === 'google.com' ? 'google' : 'admin_password',
    permissions: caller.adminPermissions || { ...DEFAULT_SECONDARY_ADMIN_PERMISSIONS },
  });
}

export async function handleAdminRenewSession(req: Request, res: Response): Promise<void> {
  const authResult = await authenticateProductAdmin(req);
  if ('status' in authResult) {
    clearAdminSessionCookie(req, res);
    res.status(authResult.status).json({
      ok: false,
      authorized: false,
      code: authResult.code,
      error: authResult.details,
    });
    return;
  }
  const caller = authResult.caller;
  const nowMs = Date.now();
  const sessionId = caller.adminSessionId || `asess_${crypto.randomBytes(16).toString('hex')}`;
  const { token, payload } = createAdminSessionToken(
    {
      sessionId,
      uid: caller.uid,
      email: caller.email,
      role: caller.isMainAdmin ? 'main_admin' : 'secondary_admin',
      provider: caller.signInProvider === 'google.com' ? 'google' : 'admin_password',
      authTime: caller.authTime,
      ttlMs: ADMIN_PERSISTENT_SESSION_TTL_MS,
    },
    undefined,
    nowMs
  );
  if (!caller.adminSessionId) {
    await registerPersistedAdminSession({
      sessionId,
      uid: caller.uid,
      email: normalizeEmail(caller.email) || caller.email,
      role: caller.isMainAdmin ? 'main_admin' : 'secondary_admin',
      provider: caller.signInProvider === 'google.com' ? 'google' : 'admin_password',
      createdAtMs: nowMs,
      lastSeenAtMs: nowMs,
      expiresAtMs: payload.expiresAtMs,
      revokedAtMs: 0,
    });
  }
  setAdminSessionCookie(req, res, token, ADMIN_PERSISTENT_SESSION_TTL_MS);
  res.json({
    ok: true,
    authorized: true,
    role: caller.adminRole,
    isMainAdmin: caller.isMainAdmin === true,
    permissions: caller.adminPermissions || DEFAULT_SECONDARY_ADMIN_PERMISSIONS,
    expiresAtMs: payload.expiresAtMs,
    persistent: true,
  });
}

export async function handleAdminLogoutAllSessions(req: Request, res: Response): Promise<void> {
  const authResult = await authenticateProductAdmin(req);
  if ('status' in authResult) {
    res.status(authResult.status).json({
      ok: false,
      code: authResult.code,
      error: authResult.details,
    });
    return;
  }
  const caller = authResult.caller;
  const revokedCount = await revokeAllPersistedAdminSessionsForEmail(
    caller.email,
    caller.email
  );
  await revokeAdminSession(caller);
  clearAdminSessionCookie(req, res);

  defaultSecurityMonitoring.recordLog({
    eventType: 'admin_logout_all',
    severity: 'low',
    actorUid: caller.uid,
    actorEmail: caller.email,
    targetPath: 'admin/auth/logout-all',
    clientIp: extractClientIp(req),
    outcome: 'allowed',
    summary: `Admin logged out of all active sessions (${revokedCount} session records revoked).`,
  });
  await defaultSecurityMonitoring.flushPersistence();

  res.json({
    ok: true,
    revokedCount,
  });
}

export async function handleMainAdminSetSeparatePassword(
  req: Request,
  res: Response,
  deps?: { adapter?: AdminAuthAdapter }
): Promise<void> {
  const caller = await requireMainAdminCaller(req, res);
  if (!caller) return;

  // Fresh reauth required when using raw Bearer (or verify session password below / recent authTime)
  if (!caller.adminSessionId) {
    const reauth = verifyRecentAdminReauth(caller);
    if (reauth.ok === false) {
      res.status(403).json({
        ok: false,
        code: reauth.code,
        error: 'Please re-authenticate before setting or changing an Admin Password.',
      });
      return;
    }
  }

  const body = (req.body || {}) as {
    targetEmail?: string;
    newPassword?: string;
    confirmPassword?: string;
    revokeExistingSessions?: boolean;
  };
  const rawTarget = typeof body.targetEmail === 'string' ? body.targetEmail.trim() : caller.email;
  const targetEmail = normalizeEmail(rawTarget);
  if (!targetEmail) {
    res.status(400).json({ ok: false, code: 'INVALID_EMAIL', error: 'Enter a valid Admin email.' });
    return;
  }

  const adapter = deps?.adapter || defaultAdminAuthAdapter;
  const registry = await adapter.getRegistry();
  const isTargetMain = isMainAdminEmail(targetEmail);
  const isTargetSecondary = registry.secondaryAdminEmails.includes(targetEmail);
  if (!isTargetMain && !isTargetSecondary) {
    res.status(404).json({
      ok: false,
      code: 'ADMIN_NOT_FOUND',
      error: 'Target email is not an authorized Main Admin or approved Secondary Admin.',
    });
    return;
  }

  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
  const confirmPassword =
    typeof body.confirmPassword === 'string' ? body.confirmPassword : newPassword;
  const policy = validateCustomerPasswordPolicy(newPassword);
  if (!policy.valid) {
    res.status(400).json({
      ok: false,
      code: 'WEAK_ADMIN_PASSWORD',
      error:
        policy.error ||
        'Admin Password must be at least 8 characters and include at least 1 special character.',
    });
    return;
  }
  if (newPassword !== confirmPassword) {
    res.status(400).json({
      ok: false,
      code: 'PASSWORD_MISMATCH',
      error: 'New Admin Password and confirmation do not match.',
    });
    return;
  }

  await setAdminCredentialRecord(targetEmail, newPassword, caller.email);

  let revokedSessions = 0;
  if (body.revokeExistingSessions !== false && !isTargetMain) {
    revokedSessions = await revokeAllPersistedAdminSessionsForEmail(targetEmail, caller.email);
  }

  defaultSecurityMonitoring.recordLog({
    eventType: 'admin_separate_password_updated',
    severity: 'medium',
    actorUid: caller.uid,
    actorEmail: caller.email,
    targetPath: `adminCredentials/${targetEmail}`,
    clientIp: extractClientIp(req),
    outcome: 'allowed',
    summary: `Main Admin set Separate Admin Password for ${targetEmail}.`,
  });
  await defaultSecurityMonitoring.flushPersistence();

  res.json({
    ok: true,
    targetEmail,
    revokedSessions,
    message: `Separate Admin Password updated for ${targetEmail}.`,
  });
}

export async function handleMainAdminListAdminSessions(req: Request, res: Response): Promise<void> {
  const caller = await requireMainAdminCaller(req, res);
  if (!caller) return;
  const sessions = await listActivePersistedAdminSessions();
  res.json({
    ok: true,
    sessions: sessions.map((s) => ({
      sessionId: s.sessionId,
      email: s.email,
      role: s.role,
      provider: s.provider,
      createdAtMs: s.createdAtMs,
      lastSeenAtMs: s.lastSeenAtMs,
      ipAddress: s.ipAddress || '',
    })),
  });
}

export async function handleMainAdminRevokeAdminSession(
  req: Request,
  res: Response,
  deps?: { adapter?: AdminAuthAdapter }
): Promise<void> {
  const caller = await requireMainAdminCaller(req, res);
  if (!caller) return;
  const body = (req.body || {}) as { sessionId?: string; targetEmail?: string };
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
  const targetEmail = normalizeEmail(typeof body.targetEmail === 'string' ? body.targetEmail : '');

  if (!sessionId && !targetEmail) {
    res.status(400).json({
      ok: false,
      code: 'TARGET_REQUIRED',
      error: 'Provide sessionId or targetEmail to revoke.',
    });
    return;
  }

  if (targetEmail && isMainAdminEmail(targetEmail)) {
    res.status(403).json({
      ok: false,
      code: 'MAIN_ADMIN_IMMUTABLE',
      error: 'Use manual logout to close your own Main Admin sessions.',
    });
    return;
  }

  let revoked = 0;
  if (sessionId) {
    const ok = await revokePersistedAdminSessionById(sessionId, caller.email);
    if (ok) revoked += 1;
  }
  if (targetEmail) {
    revoked += await revokeAllPersistedAdminSessionsForEmail(targetEmail, caller.email);
    const adapter = deps?.adapter || defaultAdminAuthAdapter;
    const uid = await adapter.getUidForAdminEmail(targetEmail);
    if (uid) {
      await adapter.revokeFirebaseRefreshTokens(uid);
    }
  }

  defaultSecurityMonitoring.recordLog({
    eventType: 'admin_session_revoked_by_main_admin',
    severity: 'medium',
    actorUid: caller.uid,
    actorEmail: caller.email,
    targetPath: 'adminSessions',
    clientIp: extractClientIp(req),
    outcome: 'allowed',
    summary: `Main Admin revoked ${revoked} Admin session(s) (${targetEmail || sessionId}).`,
  });
  await defaultSecurityMonitoring.flushPersistence();

  res.json({
    ok: true,
    revokedCount: revoked,
  });
}

export async function handleAdminVerifyReauthPassword(req: Request, res: Response): Promise<void> {
  const authResult = await authenticateProductAdmin(req);
  if ('status' in authResult) {
    res.status(authResult.status).json({
      ok: false,
      reauthenticated: false,
      code: authResult.code,
      error: authResult.details,
    });
    return;
  }
  const caller = authResult.caller;
  const body = (req.body || {}) as { password?: string };
  const password = typeof body.password === 'string' ? body.password : '';
  if (!password) {
    res.status(400).json({
      ok: false,
      reauthenticated: false,
      code: 'PASSWORD_REQUIRED',
      error: 'Enter your Admin password.',
    });
    return;
  }

  const cred = await getAdminCredentialRecord(caller.email);
  let valid = false;
  if (cred) {
    valid = verifySeparateAdminPasswordHash(password, cred);
  } else if (caller.isMainAdmin) {
    valid = await defaultAdminAuthAdapter.verifyFirebasePasswordFallback(caller.email, password);
  }

  if (!valid) {
    defaultSecurityMonitoring.recordLog({
      eventType: 'admin_reauth_failed_audit',
      severity: 'low',
      actorUid: caller.uid,
      actorEmail: caller.email,
      targetPath: '/api/admin/auth/reauth-password',
      clientIp: extractClientIp(req),
      outcome: 'blocked',
      summary: `Audit: Wrong Admin password during re-authentication check for ${caller.email}.`,
    });
    await defaultSecurityMonitoring.flushPersistence();
    res.status(401).json({
      ok: false,
      reauthenticated: false,
      locked: false,
      code: 'INVALID_ADMIN_CREDENTIALS',
      error: 'Incorrect Admin password.',
    });
    return;
  }

  res.json({
    ok: true,
    reauthenticated: true,
    verifiedAtSec: Math.floor(Date.now() / 1000),
  });
}
