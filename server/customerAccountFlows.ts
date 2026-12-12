import crypto from 'crypto';
import type { Request, Response } from 'express';
import {
  CUSTOMER_PERSISTENT_SESSION_TTL_MS,
  isAuthorizedAdminEmail,
  isMainAdminEmail,
  isValidAsciiEmail,
  isValidFullName,
  normalizeEmail,
  normalizePhoneToE164,
  validateCustomerPasswordPolicy,
} from '../shared/businessPolicy.js';
import {
  authenticateFirebaseBearer,
  firebaseConfig,
  type VerifiedFirebaseUser,
} from './aiProductAssistant.js';
import { getAdminFirebaseServices, FieldValue } from './firebaseAdmin.js';
import { extractClientIp, verifyRecaptchaToken } from './securityMiddleware.js';
import {
  authenticateCustomerBearerOrCookie,
  clearCustomerSessionCookie,
  CustomerVerificationService,
  extractCustomerSessionTokenFromRequest,
  getDefaultCustomerVerificationService,
  isCustomerAccountDeletedInFirestore,
  setCustomerSessionCookie,
} from './customerAuthSecurity.js';
import {
  handleListCustomerActivityForSelf,
  maskPhoneForLog,
  recordCustomerActivity,
  type CustomerActivityLogStore,
} from './customerActivityLog.js';

export function hashPhoneLookupKey(e164Phone: string): string {
  return crypto.createHash('sha256').update(e164Phone.trim()).digest('hex');
}

export interface CustomerAuthUserRecord {
  uid: string;
  email: string;
  displayName: string;
  phoneNumber: string | null;
  disabled: boolean;
  accountStatus?: string;
}

export interface CustomerAuthBackendAdapter {
  getUserByEmail(email: string): Promise<CustomerAuthUserRecord | null>;
  getUserByPhone(e164Phone: string): Promise<CustomerAuthUserRecord | null>;
  getUserByUid(uid: string): Promise<CustomerAuthUserRecord | null>;
  createCustomerUser(params: {
    email: string;
    password: string;
    displayName: string;
    phoneNumber: string;
  }): Promise<
    | { ok: true; user: CustomerAuthUserRecord }
    | { ok: false; status: 409 | 400 | 503; code: string; error: string }
  >;
  verifyEmailPassword(
    email: string,
    password: string
  ): Promise<{ ok: true; idToken?: string } | { ok: false; code: string }>;
  createCustomToken(uid: string): Promise<string | null>;
  sendPasswordResetEmail(
    email: string
  ): Promise<{ ok: true } | { ok: false; code: string; error: string }>;
  confirmPasswordResetWithOobCode(
    oobCode: string,
    newPassword: string
  ): Promise<{ ok: true; email: string } | { ok: false; code: string; error: string }>;
  revokeRefreshTokens(uid: string): Promise<void>;
  updateCustomerProfile(
    uid: string,
    updates: { displayName?: string; phoneNumber?: string | null }
  ): Promise<
    | { ok: true; user: CustomerAuthUserRecord }
    | { ok: false; status: 400 | 409 | 503; code: string; error: string }
  >;
  syncGoogleProfile(caller: VerifiedFirebaseUser): Promise<void>;
}

class FirebaseCustomerAuthBackendAdapter implements CustomerAuthBackendAdapter {
  async getUserByEmail(email: string): Promise<CustomerAuthUserRecord | null> {
    const services = getAdminFirebaseServices();
    if (!services.ok) return null;
    try {
      const rec = await services.auth.getUserByEmail(email);
      const userSnap = await services.firestore.collection('users').doc(rec.uid).get();
      const userData = userSnap.exists ? userSnap.data() || {} : {};
      return {
        uid: rec.uid,
        email: rec.email || email,
        displayName: rec.displayName || String(userData.displayName || userData.fullName || ''),
        phoneNumber: rec.phoneNumber || (typeof userData.phoneNumber === 'string' ? userData.phoneNumber : null),
        disabled: Boolean(rec.disabled),
        accountStatus: typeof userData.accountStatus === 'string' ? userData.accountStatus : undefined,
      };
    } catch {
      return null;
    }
  }

  async getUserByPhone(e164Phone: string): Promise<CustomerAuthUserRecord | null> {
    const services = getAdminFirebaseServices();
    if (!services.ok) return null;

    const phoneHash = hashPhoneLookupKey(e164Phone);
    try {
      const idxSnap = await services.firestore.collection('customerPhoneIndex').doc(phoneHash).get();
      if (idxSnap.exists) {
        const uid = String(idxSnap.data()?.uid || '').trim();
        if (uid) {
          const byUid = await this.getUserByUid(uid);
          if (byUid) return byUid;
        }
      }
    } catch {
      // Fallback to Firebase Auth phone lookup
    }

    try {
      const rec = await services.auth.getUserByPhoneNumber(e164Phone);
      const userSnap = await services.firestore.collection('users').doc(rec.uid).get();
      const userData = userSnap.exists ? userSnap.data() || {} : {};
      // Backfill phone index for fast normalized future lookups
      if (rec.uid && rec.email) {
        await services.firestore.collection('customerPhoneIndex').doc(phoneHash).set(
          {
            uid: rec.uid,
            email: rec.email,
            phoneNumber: e164Phone,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        );
      }
      return {
        uid: rec.uid,
        email: rec.email || '',
        displayName: rec.displayName || String(userData.displayName || ''),
        phoneNumber: rec.phoneNumber || e164Phone,
        disabled: Boolean(rec.disabled),
        accountStatus: typeof userData.accountStatus === 'string' ? userData.accountStatus : undefined,
      };
    } catch {
      return null;
    }
  }

  async getUserByUid(uid: string): Promise<CustomerAuthUserRecord | null> {
    const services = getAdminFirebaseServices();
    if (!services.ok) return null;
    try {
      const rec = await services.auth.getUser(uid);
      const userSnap = await services.firestore.collection('users').doc(rec.uid).get();
      const userData = userSnap.exists ? userSnap.data() || {} : {};
      return {
        uid: rec.uid,
        email: rec.email || String(userData.email || ''),
        displayName: rec.displayName || String(userData.displayName || userData.fullName || ''),
        phoneNumber: rec.phoneNumber || (typeof userData.phoneNumber === 'string' ? userData.phoneNumber : null),
        disabled: Boolean(rec.disabled),
        accountStatus: typeof userData.accountStatus === 'string' ? userData.accountStatus : undefined,
      };
    } catch {
      return null;
    }
  }

  async createCustomerUser(params: {
    email: string;
    password: string;
    displayName: string;
    phoneNumber: string;
  }): Promise<
    | { ok: true; user: CustomerAuthUserRecord }
    | { ok: false; status: 409 | 400 | 503; code: string; error: string }
  > {
    const services = getAdminFirebaseServices();
    if (!services.ok) {
      return {
        ok: false,
        status: 503,
        code: 'AUTH_SERVICE_UNAVAILABLE',
        error: 'Account registration service is temporarily unavailable.',
      };
    }

    const phoneHash = hashPhoneLookupKey(params.phoneNumber);

    // Check email & phone uniqueness upfront
    const existingEmail = await this.getUserByEmail(params.email);
    if (existingEmail) {
      return {
        ok: false,
        status: 409,
        code: 'EMAIL_ALREADY_EXISTS',
        error: 'An account with this email address already exists. Please sign in instead.',
      };
    }
    const existingPhone = await this.getUserByPhone(params.phoneNumber);
    if (existingPhone) {
      return {
        ok: false,
        status: 409,
        code: 'PHONE_ALREADY_EXISTS',
        error: 'An account with this mobile number already exists. Please sign in or reset your password.',
      };
    }

    let createdUid = '';
    try {
      const rec = await services.auth.createUser({
        email: params.email,
        emailVerified: true,
        password: params.password,
        displayName: params.displayName,
        phoneNumber: params.phoneNumber,
      });
      createdUid = rec.uid;
    } catch (err) {
      const code = String((err as { code?: string })?.code || '');
      if (code.includes('email-already-exists')) {
        return {
          ok: false,
          status: 409,
          code: 'EMAIL_ALREADY_EXISTS',
          error: 'An account with this email address already exists.',
        };
      }
      if (code.includes('phone-number-already-exists')) {
        return {
          ok: false,
          status: 409,
          code: 'PHONE_ALREADY_EXISTS',
          error: 'An account with this mobile number already exists.',
        };
      }
      return {
        ok: false,
        status: 400,
        code: 'SIGNUP_FAILED',
        error: 'Could not create your account. Please check your details and try again.',
      };
    }

    const nowIso = new Date().toISOString();
    try {
      await services.firestore.runTransaction(async (tx) => {
        const phoneRef = services.firestore.collection('customerPhoneIndex').doc(phoneHash);
        const phoneSnap = await tx.get(phoneRef);
        if (phoneSnap.exists) {
          throw new Error('PHONE_CONFLICT');
        }
        const userRef = services.firestore.collection('users').doc(createdUid);
        const privateRef = userRef.collection('private').doc('profile');

        tx.set(phoneRef, {
          uid: createdUid,
          email: params.email,
          phoneNumber: params.phoneNumber,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        tx.set(userRef, {
          uid: createdUid,
          email: params.email,
          displayName: params.displayName,
          fullName: params.displayName,
          phoneNumber: params.phoneNumber,
          role: 'customer',
          loyaltyPoints: 0,
          createdAt: nowIso,
          updatedAt: nowIso,
          serverCreated: true,
        });
        tx.set(privateRef, {
          uid: createdUid,
          email: params.email,
          displayName: params.displayName,
          phoneNumber: params.phoneNumber,
          updatedAt: nowIso,
        });
      });
    } catch (err) {
      // Roll back Auth user if Firestore phone reservation failed
      await services.auth.deleteUser(createdUid).catch(() => undefined);
      if (err instanceof Error && err.message === 'PHONE_CONFLICT') {
        return {
          ok: false,
          status: 409,
          code: 'PHONE_ALREADY_EXISTS',
          error: 'An account with this mobile number already exists.',
        };
      }
      return {
        ok: false,
        status: 503,
        code: 'PERSISTENCE_UNAVAILABLE',
        error: 'Could not save account profile. Please try again.',
      };
    }

    return {
      ok: true,
      user: {
        uid: createdUid,
        email: params.email,
        displayName: params.displayName,
        phoneNumber: params.phoneNumber,
        disabled: false,
      },
    };
  }

  async verifyEmailPassword(
    email: string,
    password: string
  ): Promise<{ ok: true; idToken?: string } | { ok: false; code: string }> {
    const apiKey = firebaseConfig.apiKey;
    if (!apiKey) {
      return { ok: false, code: 'AUTH_CONFIG_ERROR' };
    }
    try {
      const resp = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`,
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
      const data = (await resp.json().catch(() => ({}))) as {
        idToken?: string;
        error?: { message?: string };
      };
      if (!resp.ok || !data.idToken) {
        return { ok: false, code: data.error?.message || 'INVALID_LOGIN_CREDENTIALS' };
      }
      return { ok: true, idToken: data.idToken };
    } catch {
      return { ok: false, code: 'AUTH_NETWORK_ERROR' };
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

  async sendPasswordResetEmail(
    email: string
  ): Promise<{ ok: true } | { ok: false; code: string; error: string }> {
    const apiKey = firebaseConfig.apiKey;
    if (!apiKey) {
      return {
        ok: false,
        code: 'AUTH_CONFIG_ERROR',
        error: 'Password reset service is not configured.',
      };
    }
    try {
      const resp = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requestType: 'PASSWORD_RESET',
            email,
          }),
        }
      );
      if (!resp.ok) {
        const data = (await resp.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        const msg = data.error?.message || '';
        // Non-enumerating: treat EMAIL_NOT_FOUND as handled cleanly
        if (msg === 'EMAIL_NOT_FOUND') {
          return { ok: true };
        }
        return {
          ok: false,
          code: msg || 'RESET_EMAIL_FAILED',
          error: 'Could not send password reset email right now. Please try again later.',
        };
      }
      return { ok: true };
    } catch {
      return {
        ok: false,
        code: 'RESET_EMAIL_NETWORK_ERROR',
        error: 'Could not reach authentication service. Please try again shortly.',
      };
    }
  }

  async confirmPasswordResetWithOobCode(
    oobCode: string,
    newPassword: string
  ): Promise<{ ok: true; email: string } | { ok: false; code: string; error: string }> {
    const apiKey = firebaseConfig.apiKey;
    if (!apiKey) {
      return {
        ok: false,
        code: 'AUTH_CONFIG_ERROR',
        error: 'Password reset service is not configured.',
      };
    }
    try {
      const resp = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:resetPassword?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            oobCode,
            newPassword,
          }),
        }
      );
      const data = (await resp.json().catch(() => ({}))) as {
        email?: string;
        error?: { message?: string };
      };
      if (!resp.ok || !data.email) {
        const msg = data.error?.message || 'INVALID_OOB_CODE';
        return {
          ok: false,
          code: msg,
          error:
            msg.includes('EXPIRED')
              ? 'This password reset link has expired. Please request a new reset link.'
              : 'This password reset link is invalid or has already been used.',
        };
      }
      return { ok: true, email: normalizeEmail(data.email) || data.email };
    } catch {
      return {
        ok: false,
        code: 'RESET_CONFIRM_FAILED',
        error: 'Unable to complete password reset right now. Please try again.',
      };
    }
  }

  async revokeRefreshTokens(uid: string): Promise<void> {
    const services = getAdminFirebaseServices();
    if (!services.ok || !uid) return;
    try {
      await services.auth.revokeRefreshTokens(uid);
    } catch {
      // Best-effort refresh token revocation
    }
  }

  async updateCustomerProfile(
    uid: string,
    updates: { displayName?: string; phoneNumber?: string | null }
  ): Promise<
    | { ok: true; user: CustomerAuthUserRecord }
    | { ok: false; status: 400 | 409 | 503; code: string; error: string }
  > {
    const services = getAdminFirebaseServices();
    if (!services.ok) {
      return {
        ok: false,
        status: 503,
        code: 'AUTH_SERVICE_UNAVAILABLE',
        error: 'Profile update service is unavailable.',
      };
    }

    const current = await this.getUserByUid(uid);
    if (!current) {
      return { ok: false, status: 400, code: 'ACCOUNT_NOT_FOUND', error: 'Account not found.' };
    }

    let nextPhone = current.phoneNumber;
    if (updates.phoneNumber !== undefined && updates.phoneNumber !== null && updates.phoneNumber !== '') {
      const normalized = normalizePhoneToE164(updates.phoneNumber);
      if (!normalized) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_PHONE',
          error: 'Enter a valid mobile number (e.g. 03001234567 or +923001234567).',
        };
      }
      if (normalized !== current.phoneNumber) {
        const existingOwner = await this.getUserByPhone(normalized);
        if (existingOwner && existingOwner.uid !== uid) {
          return {
            ok: false,
            status: 409,
            code: 'PHONE_ALREADY_EXISTS',
            error: 'This mobile number is already linked to another customer account.',
          };
        }
      }
      nextPhone = normalized;
    }

    const nextName =
      typeof updates.displayName === 'string' && isValidFullName(updates.displayName)
        ? updates.displayName.trim()
        : current.displayName;

    try {
      await services.auth.updateUser(uid, {
        displayName: nextName,
        ...(nextPhone && nextPhone !== current.phoneNumber ? { phoneNumber: nextPhone } : {}),
      });
    } catch (err) {
      const code = String((err as { code?: string })?.code || '');
      if (code.includes('phone-number-already-exists')) {
        return {
          ok: false,
          status: 409,
          code: 'PHONE_ALREADY_EXISTS',
          error: 'This mobile number is already linked to another customer account.',
        };
      }
      // Still continue updating Firestore name/phone if Firebase Auth format differs
    }

    const nowIso = new Date().toISOString();
    await services.firestore.runTransaction(async (tx) => {
      if (nextPhone && nextPhone !== current.phoneNumber) {
        const newHash = hashPhoneLookupKey(nextPhone);
        const newIdxRef = services.firestore.collection('customerPhoneIndex').doc(newHash);
        const newIdxSnap = await tx.get(newIdxRef);
        if (newIdxSnap.exists && String(newIdxSnap.data()?.uid || '') !== uid) {
          throw new Error('PHONE_CONFLICT');
        }
        if (current.phoneNumber) {
          const oldNorm = normalizePhoneToE164(current.phoneNumber);
          if (oldNorm) {
            tx.delete(services.firestore.collection('customerPhoneIndex').doc(hashPhoneLookupKey(oldNorm)));
          }
        }
        tx.set(newIdxRef, {
          uid,
          email: current.email,
          phoneNumber: nextPhone,
          updatedAt: nowIso,
        });
      }

      const userRef = services.firestore.collection('users').doc(uid);
      tx.set(
        userRef,
        {
          uid,
          displayName: nextName,
          fullName: nextName,
          ...(nextPhone ? { phoneNumber: nextPhone } : {}),
          updatedAt: nowIso,
          updatedAtMs: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      tx.set(
        userRef.collection('private').doc('profile'),
        {
          uid,
          displayName: nextName,
          ...(nextPhone ? { phoneNumber: nextPhone } : {}),
          updatedAt: nowIso,
        },
        { merge: true }
      );
    });

    return {
      ok: true,
      user: {
        uid,
        email: current.email,
        displayName: nextName,
        phoneNumber: nextPhone,
        disabled: current.disabled,
      },
    };
  }

  async syncGoogleProfile(caller: VerifiedFirebaseUser): Promise<void> {
    const services = getAdminFirebaseServices();
    if (!services.ok || !caller.uid) return;
    const nowIso = new Date().toISOString();
    const userRef = services.firestore.collection('users').doc(caller.uid);
    const snap = await userRef.get().catch(() => null);
    if (!snap || !snap.exists) {
      await userRef.set(
        {
          uid: caller.uid,
          email: caller.email || '',
          displayName: '',
          phoneNumber: caller.phoneNumber || '',
          role: 'customer',
          loyaltyPoints: 0,
          createdAt: nowIso,
          updatedAt: nowIso,
          serverCreated: true,
        },
        { merge: true }
      );
    } else {
      await userRef.set(
        {
          email: caller.email || snap.data()?.email || '',
          updatedAt: nowIso,
        },
        { merge: true }
      );
    }
    if (caller.phoneNumber) {
      const norm = normalizePhoneToE164(caller.phoneNumber);
      if (norm) {
        const phoneHash = hashPhoneLookupKey(norm);
        await services.firestore.collection('customerPhoneIndex').doc(phoneHash).set(
          {
            uid: caller.uid,
            email: caller.email || '',
            phoneNumber: norm,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      }
    }
  }
}

export const defaultCustomerAuthAdapter: CustomerAuthBackendAdapter =
  new FirebaseCustomerAuthBackendAdapter();

async function issueCustomerSessionResponse(params: {
  req: Request;
  res: Response;
  svc: CustomerVerificationService;
  adapter: CustomerAuthBackendAdapter;
  uid: string;
  email: string;
  displayName?: string;
  phoneNumber?: string | null;
  provider: 'password' | 'google' | 'phone';
  activityType: 'signup' | 'login_success' | 'google_login';
  activitySummary: string;
  activityStore?: CustomerActivityLogStore;
}): Promise<void> {
  const now = Date.now();
  const sessionEpoch = await params.svc.getSessionEpoch(params.uid);
  const sessionId = `csess_${crypto.randomBytes(16).toString('hex')}`;
  const expiresAtMs = now + CUSTOMER_PERSISTENT_SESSION_TTL_MS;

  const sessionToken = params.svc.createCustomerSessionToken({
    uid: params.uid,
    email: params.email,
    phoneNumber: params.phoneNumber || null,
    provider: params.provider,
    sessionId,
    sessionEpoch,
    ttlMs: CUSTOMER_PERSISTENT_SESSION_TTL_MS,
  });

  await params.svc.registerCustomerSession({
    sessionId,
    uid: params.uid,
    email: params.email,
    phoneNumber: params.phoneNumber || null,
    provider: params.provider,
    sessionEpoch,
    expiresAtMs,
    ipAddress: extractClientIp(params.req),
    userAgent:
      typeof params.req.headers['user-agent'] === 'string'
        ? params.req.headers['user-agent']
        : '',
  });

  setCustomerSessionCookie(
    params.req,
    params.res,
    sessionToken,
    CUSTOMER_PERSISTENT_SESSION_TTL_MS
  );

  const customToken = await params.adapter.createCustomToken(params.uid);

  await recordCustomerActivity({
    uid: params.uid,
    email: params.email,
    phoneNumber: params.phoneNumber || undefined,
    eventType: params.activityType,
    method: params.provider === 'google' ? 'google' : params.provider === 'phone' ? 'phone' : 'email',
    summary: params.activitySummary,
    req: params.req,
    store: params.activityStore,
    metadata: { sessionId },
  });

  params.res.json({
    ok: true,
    verified: true,
    uid: params.uid,
    email: params.email,
    displayName: params.displayName || '',
    phoneNumber: params.phoneNumber || null,
    provider: params.provider,
    customToken,
    verifiedAtMs: now,
    expiresAtMs,
    persistent: true,
  });
}

export async function handleCustomerSignup(
  req: Request,
  res: Response,
  deps?: {
    service?: CustomerVerificationService;
    adapter?: CustomerAuthBackendAdapter;
    activityStore?: CustomerActivityLogStore;
  }
): Promise<void> {
  const body = (req.body || {}) as {
    fullName?: string;
    email?: string;
    phone?: string;
    phoneNumber?: string;
    password?: string;
    confirmPassword?: string;
    captchaToken?: string;
  };

  const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
  const rawEmail = typeof body.email === 'string' ? body.email.trim() : '';
  const rawPhone = typeof (body.phone ?? body.phoneNumber) === 'string' ? String(body.phone ?? body.phoneNumber).trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';

  if (!isValidFullName(fullName)) {
    res.status(400).json({
      ok: false,
      code: 'INVALID_FULL_NAME',
      error: 'Please enter your full name (at least 2 characters).',
    });
    return;
  }

  if (!isValidAsciiEmail(rawEmail)) {
    res.status(400).json({
      ok: false,
      code: 'INVALID_EMAIL',
      error: 'Please enter a valid email address.',
    });
    return;
  }
  const email = normalizeEmail(rawEmail);

  if (isMainAdminEmail(email) || isAuthorizedAdminEmail(email)) {
    res.status(403).json({
      ok: false,
      code: 'ADMIN_SEPARATE_LOGIN',
      error: 'Admin emails cannot be used to register customer accounts.',
    });
    return;
  }

  const canonicalPhone = normalizePhoneToE164(rawPhone);
  if (!canonicalPhone) {
    res.status(400).json({
      ok: false,
      code: 'INVALID_PHONE',
      error: 'Please enter a valid mobile number (e.g. 03001234567 or +923001234567).',
    });
    return;
  }

  const pwPolicy = validateCustomerPasswordPolicy(password);
  if (!pwPolicy.valid) {
    res.status(400).json({
      ok: false,
      code: 'WEAK_PASSWORD',
      error:
        pwPolicy.error ||
        'Password must be at least 8 characters long and include at least 1 special character.',
    });
    return;
  }

  if (password !== confirmPassword) {
    res.status(400).json({
      ok: false,
      code: 'PASSWORD_MISMATCH',
      error: 'Password and Confirm Password do not match.',
    });
    return;
  }

  const captchaCheck = await verifyRecaptchaToken({
    token: body.captchaToken,
    remoteIp: extractClientIp(req),
  });
  if (!captchaCheck.ok) {
    res.status(400).json({
      ok: false,
      code: captchaCheck.code || 'CAPTCHA_FAILED',
      error: captchaCheck.error || 'Please complete the verification check.',
    });
    return;
  }

  const adapter = deps?.adapter || defaultCustomerAuthAdapter;
  const svc = deps?.service || getDefaultCustomerVerificationService();

  const created = await adapter.createCustomerUser({
    email,
    password,
    displayName: fullName,
    phoneNumber: canonicalPhone,
  });

  if (created.ok === false) {
    res.status(created.status).json({
      ok: false,
      code: created.code,
      error: created.error,
    });
    return;
  }

  await svc.recordSuccessfulPasswordLogin({
    identifier: created.user.uid,
    email,
    uid: created.user.uid,
  });

  await issueCustomerSessionResponse({
    req,
    res,
    svc,
    adapter,
    uid: created.user.uid,
    email: created.user.email,
    displayName: created.user.displayName,
    phoneNumber: created.user.phoneNumber,
    provider: 'password',
    activityType: 'signup',
    activitySummary: 'Customer registered and activated account immediately without OTP.',
    activityStore: deps?.activityStore,
  });
}

export async function handleCustomerLogin(
  req: Request,
  res: Response,
  deps?: {
    service?: CustomerVerificationService;
    adapter?: CustomerAuthBackendAdapter;
    activityStore?: CustomerActivityLogStore;
  }
): Promise<void> {
  const body = (req.body || {}) as {
    method?: 'email' | 'phone';
    identifier?: string;
    email?: string;
    phone?: string;
    phoneNumber?: string;
    password?: string;
  };

  const password = typeof body.password === 'string' ? body.password : '';
  const rawIdentifier =
    typeof body.identifier === 'string' && body.identifier.trim()
      ? body.identifier.trim()
      : body.method === 'phone'
      ? String(body.phone ?? body.phoneNumber ?? '').trim()
      : String(body.email ?? body.phone ?? body.phoneNumber ?? '').trim();

  const loginMethod: 'email' | 'phone' =
    body.method === 'phone'
      ? 'phone'
      : body.method === 'email'
      ? 'email'
      : rawIdentifier.includes('@')
      ? 'email'
      : 'phone';

  if (!rawIdentifier || !password) {
    res.status(400).json({
      ok: false,
      code: 'CREDENTIALS_REQUIRED',
      error: 'Please enter your login credentials and password.',
    });
    return;
  }

  const svc = deps?.service || getDefaultCustomerVerificationService();
  const adapter = deps?.adapter || defaultCustomerAuthAdapter;
  const clientIp = extractClientIp(req);

  let lockIdentifier = '';
  let targetUser: CustomerAuthUserRecord | null = null;

  if (loginMethod === 'email') {
    if (!isValidAsciiEmail(rawIdentifier)) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_EMAIL',
        error: 'Please enter a valid email address.',
      });
      return;
    }
    const normEmail = normalizeEmail(rawIdentifier);
    if (isMainAdminEmail(normEmail) || isAuthorizedAdminEmail(normEmail)) {
      clearCustomerSessionCookie(req, res);
      res.status(403).json({
        ok: false,
        isAdmin: true,
        code: 'ADMIN_SEPARATE_LOGIN',
        error: 'Administrator accounts must sign in through the dedicated Admin Login page (/admin/login).',
      });
      return;
    }
    lockIdentifier = normEmail;
    targetUser = await adapter.getUserByEmail(normEmail);
  } else {
    const canonicalPhone = normalizePhoneToE164(rawIdentifier);
    if (!canonicalPhone) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_PHONE',
        error: 'Please enter a valid mobile number (e.g. 03001234567 or +923001234567).',
      });
      return;
    }
    lockIdentifier = canonicalPhone;
    targetUser = await adapter.getUserByPhone(canonicalPhone);
    if (targetUser?.email && (isMainAdminEmail(targetUser.email) || isAuthorizedAdminEmail(targetUser.email))) {
      clearCustomerSessionCookie(req, res);
      res.status(403).json({
        ok: false,
        isAdmin: true,
        code: 'ADMIN_SEPARATE_LOGIN',
        error: 'Administrator accounts must sign in through the dedicated Admin Login page (/admin/login).',
      });
      return;
    }
  }

  // Never leak email or account existence for unauthenticated lookup
  if (!targetUser || !targetUser.email) {
    res.status(401).json({
      ok: false,
      code: 'INVALID_CREDENTIALS',
      error:
        loginMethod === 'phone'
          ? 'Invalid mobile number or password.'
          : 'Invalid email address or password.',
    });
    return;
  }

  if (targetUser.accountStatus === 'deleted' || targetUser.disabled) {
    res.status(403).json({
      ok: false,
      code: 'ACCOUNT_DELETED',
      error: 'This account has been deactivated. Register a new account to continue.',
    });
    return;
  }

  // Enforce persistent lockout across UID, normalized email, and phone
  const lockCheck = await svc.checkPasswordLockout(targetUser.uid);
  const emailLockCheck = await svc.checkPasswordLockout(targetUser.email);
  const activeLock = lockCheck.locked ? lockCheck : emailLockCheck;
  if (activeLock.locked) {
    clearCustomerSessionCookie(req, res);
    res.status(423).json({
      ok: false,
      locked: true,
      code: 'CUSTOMER_LOCKED_OUT',
      error: activeLock.error || 'Account is temporarily locked due to failed attempts.',
      lockedUntilMs: activeLock.lockedUntilMs,
      remainingSeconds: activeLock.remainingSeconds,
    });
    return;
  }

  const verifyOutcome = await adapter.verifyEmailPassword(targetUser.email, password);
  if (verifyOutcome.ok === false) {
    const failure = await svc.recordFailedPasswordAttempt({
      identifier: targetUser.uid,
      email: targetUser.email,
      clientIp,
    });
    await recordCustomerActivity({
      uid: targetUser.uid,
      email: targetUser.email,
      phoneNumber: targetUser.phoneNumber || lockIdentifier,
      eventType: failure.locked ? 'account_locked' : 'login_failed',
      method: loginMethod,
      summary: failure.locked
        ? `Account locked after 3 consecutive failed ${loginMethod} login attempts.`
        : `Failed customer ${loginMethod} login attempt (${failure.attemptsRemaining} remaining).`,
      req,
      store: deps?.activityStore,
    });

    res.status(failure.status).json({
      ok: false,
      code: failure.code,
      error: failure.locked
        ? failure.error
        : loginMethod === 'phone'
        ? `Invalid mobile number or password. ${failure.attemptsRemaining} attempt(s) remaining before temporary lockout.`
        : `Invalid email address or password. ${failure.attemptsRemaining} attempt(s) remaining before temporary lockout.`,
      attemptsRemaining: failure.attemptsRemaining,
      locked: failure.locked,
      remainingSeconds: failure.remainingSeconds || 0,
      lockedUntilMs: failure.lockedUntilMs || 0,
    });
    return;
  }

  // Clear any prior wrong attempt counters across all identifiers
  await svc.recordSuccessfulPasswordLogin({
    identifier: targetUser.uid,
    email: targetUser.email,
    uid: targetUser.uid,
  });
  if (lockIdentifier && lockIdentifier !== targetUser.email && lockIdentifier !== targetUser.uid) {
    await svc.recordSuccessfulPasswordLogin({ identifier: lockIdentifier, uid: targetUser.uid });
  }

  await issueCustomerSessionResponse({
    req,
    res,
    svc,
    adapter,
    uid: targetUser.uid,
    email: targetUser.email,
    displayName: targetUser.displayName,
    phoneNumber: targetUser.phoneNumber,
    provider: loginMethod === 'phone' ? 'phone' : 'password',
    activityType: 'login_success',
    activitySummary: `Customer logged in using ${loginMethod === 'phone' ? `Phone (${maskPhoneForLog(targetUser.phoneNumber || lockIdentifier)})` : 'Email'} + Password.`,
    activityStore: deps?.activityStore,
  });
}

export async function handleCustomerForgotPassword(
  req: Request,
  res: Response,
  deps?: {
    adapter?: CustomerAuthBackendAdapter;
    activityStore?: CustomerActivityLogStore;
  }
): Promise<void> {
  const body = (req.body || {}) as {
    email?: string;
    phone?: string;
    method?: string;
  };

  if (body.method === 'phone' || (body.phone && !body.email)) {
    res.status(400).json({
      ok: false,
      code: 'EMAIL_RESET_ONLY',
      error:
        'Password reset is sent via Email Reset Link only (even if you registered with a mobile number). Please enter your registered email address.',
    });
    return;
  }

  const rawEmail = typeof body.email === 'string' ? body.email.trim() : '';
  if (!isValidAsciiEmail(rawEmail)) {
    res.status(400).json({
      ok: false,
      code: 'INVALID_EMAIL',
      error: 'Please enter a valid email address to receive your password reset link.',
    });
    return;
  }

  const email = normalizeEmail(rawEmail);
  // Generic non-enumerating success for Admin or missing emails without sending customer resets for Admins
  if (isMainAdminEmail(email) || isAuthorizedAdminEmail(email)) {
    res.json({
      ok: true,
      message: 'If a customer account exists for that email address, a password reset link has been sent.',
    });
    return;
  }

  const adapter = deps?.adapter || defaultCustomerAuthAdapter;
  const user = await adapter.getUserByEmail(email);
  const sendOutcome = await adapter.sendPasswordResetEmail(email);
  if (sendOutcome.ok === false) {
    res.status(503).json({
      ok: false,
      code: sendOutcome.code,
      error: sendOutcome.error,
    });
    return;
  }

  if (user) {
    await recordCustomerActivity({
      uid: user.uid,
      email: user.email,
      eventType: 'password_reset_requested',
      method: 'email',
      summary: 'Customer requested an email password reset link.',
      req,
      store: deps?.activityStore,
    });
  }

  res.json({
    ok: true,
    message: 'If an account exists for that email address, a password reset link has been sent. Please check your inbox and spam folder.',
  });
}

export async function handleCustomerConfirmPasswordReset(
  req: Request,
  res: Response,
  deps?: {
    service?: CustomerVerificationService;
    adapter?: CustomerAuthBackendAdapter;
    activityStore?: CustomerActivityLogStore;
  }
): Promise<void> {
  const body = (req.body || {}) as {
    oobCode?: string;
    newPassword?: string;
    confirmPassword?: string;
  };
  const oobCode = typeof body.oobCode === 'string' ? body.oobCode.trim() : '';
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
  const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';

  if (!oobCode || oobCode.length > 512) {
    res.status(400).json({
      ok: false,
      code: 'INVALID_RESET_CODE',
      error: 'Reset link token is missing or invalid.',
    });
    return;
  }

  const policy = validateCustomerPasswordPolicy(newPassword);
  if (!policy.valid) {
    res.status(400).json({
      ok: false,
      code: 'WEAK_PASSWORD',
      error: policy.error || 'Password must be at least 8 characters and include at least 1 special character.',
    });
    return;
  }

  if (confirmPassword !== undefined && newPassword !== confirmPassword) {
    res.status(400).json({
      ok: false,
      code: 'PASSWORD_MISMATCH',
      error: 'New password and confirmation do not match.',
    });
    return;
  }

  const adapter = deps?.adapter || defaultCustomerAuthAdapter;
  const svc = deps?.service || getDefaultCustomerVerificationService();

  const confirmed = await adapter.confirmPasswordResetWithOobCode(oobCode, newPassword);
  if (confirmed.ok === false) {
    res.status(400).json({
      ok: false,
      code: confirmed.code,
      error: confirmed.error,
    });
    return;
  }

  const user = await adapter.getUserByEmail(confirmed.email);
  if (user) {
    await svc.bumpSessionEpochAndClearLockout(user.uid, user.email);
    await adapter.revokeRefreshTokens(user.uid);
    await recordCustomerActivity({
      uid: user.uid,
      email: user.email,
      eventType: 'password_reset',
      method: 'email',
      summary: 'Customer reset password via email link; prior sessions revoked and lockouts cleared.',
      req,
      store: deps?.activityStore,
    });
  } else {
    await svc.resetPasswordLockout(confirmed.email, confirmed.email);
  }

  clearCustomerSessionCookie(req, res);
  res.json({
    ok: true,
    reset: true,
    sessionsRevoked: true,
    message: 'Your password has been updated. Please sign in with your new password.',
  });
}

export async function handleCustomerPasswordResetComplete(
  req: Request,
  res: Response,
  deps?: {
    service?: CustomerVerificationService;
    adapter?: CustomerAuthBackendAdapter;
    activityStore?: CustomerActivityLogStore;
  }
): Promise<void> {
  const base = await authenticateFirebaseBearer(req);
  if ('status' in base) {
    res.status(base.status).json({ ok: false, code: base.code, error: base.details });
    return;
  }
  const caller = base.caller;
  const svc = deps?.service || getDefaultCustomerVerificationService();
  const adapter = deps?.adapter || defaultCustomerAuthAdapter;

  await svc.bumpSessionEpochAndClearLockout(caller.uid, caller.email);
  await adapter.revokeRefreshTokens(caller.uid);
  clearCustomerSessionCookie(req, res);
  await recordCustomerActivity({
    uid: caller.uid,
    email: caller.email || undefined,
    eventType: 'password_reset',
    method: 'email',
    summary: 'Customer completed password reset; lockout cleared and prior sessions invalidated.',
    req,
    store: deps?.activityStore,
  });

  res.json({
    ok: true,
    lockoutCleared: true,
    sessionsRevoked: true,
  });
}

export async function handleCustomerRenewSession(
  req: Request,
  res: Response,
  deps?: {
    service?: CustomerVerificationService;
  }
): Promise<void> {
  const svc = deps?.service || getDefaultCustomerVerificationService();
  const base = await authenticateCustomerBearerOrCookie(req, svc);
  if ('status' in base) {
    res.status(base.status).json({ ok: false, verified: false, code: base.code, error: base.details });
    return;
  }
  const caller = base.caller;
  const token = extractCustomerSessionTokenFromRequest(req);
  const verified = svc.verifyCustomerSessionToken(token, caller.uid);
  if (verified.ok === false) {
    res.status(401).json({ ok: false, verified: false, code: verified.code, error: verified.error });
    return;
  }

  const persisted = await svc.validatePersistedSession(verified.session);
  if (persisted.ok === false) {
    clearCustomerSessionCookie(req, res);
    res.status(403).json({ ok: false, verified: false, code: persisted.code, error: persisted.error });
    return;
  }

  const now = Date.now();
  const refreshedToken = svc.createCustomerSessionToken({
    uid: caller.uid,
    email: caller.email,
    phoneNumber: verified.session.phoneNumber,
    provider: verified.session.provider || 'password',
    sessionId: verified.session.sessionId,
    sessionEpoch: verified.session.sessionEpoch,
    ttlMs: CUSTOMER_PERSISTENT_SESSION_TTL_MS,
  });
  setCustomerSessionCookie(req, res, refreshedToken, CUSTOMER_PERSISTENT_SESSION_TTL_MS);

  res.json({
    ok: true,
    verified: true,
    uid: caller.uid,
    expiresAtMs: now + CUSTOMER_PERSISTENT_SESSION_TTL_MS,
    persistent: true,
  });
}

export async function handleCustomerLogoutAllSessions(
  req: Request,
  res: Response,
  deps?: {
    service?: CustomerVerificationService;
    adapter?: CustomerAuthBackendAdapter;
    activityStore?: CustomerActivityLogStore;
  }
): Promise<void> {
  const svc = deps?.service || getDefaultCustomerVerificationService();
  const adapter = deps?.adapter || defaultCustomerAuthAdapter;

  let uid = '';
  let email = '';

  const base = await authenticateFirebaseBearer(req);
  if (!('status' in base)) {
    uid = base.caller.uid;
    email = base.caller.email;
  } else {
    const cookieToken = extractCustomerSessionTokenFromRequest(req);
    const decoded = svc.decodeSessionTokenUnchecked(cookieToken);
    if (decoded?.uid) {
      const check = svc.verifyCustomerSessionToken(cookieToken, decoded.uid);
      if (check.ok) {
        uid = check.session.uid;
        email = check.session.email || '';
      }
    }
  }

  if (!uid) {
    res.status(401).json({
      ok: false,
      code: 'AUTH_REQUIRED',
      error: 'Sign in first to log out from all sessions.',
    });
    return;
  }

  const token = extractCustomerSessionTokenFromRequest(req);
  const decoded = svc.decodeSessionTokenUnchecked(token);
  if (decoded?.sessionId) {
    await svc.revokeCustomerSession(decoded.sessionId, uid);
  }

  await svc.bumpSessionEpochAndClearLockout(uid, email || undefined);
  await adapter.revokeRefreshTokens(uid);
  clearCustomerSessionCookie(req, res);

  await recordCustomerActivity({
    uid,
    email: email || undefined,
    eventType: 'logout_all',
    method: 'session',
    summary: 'Customer logged out from all active sessions across devices.',
    req,
    store: deps?.activityStore,
  });

  res.json({
    ok: true,
    loggedOutAll: true,
  });
}

export async function handleCustomerUpdateProfile(
  req: Request,
  res: Response,
  deps?: {
    service?: CustomerVerificationService;
    adapter?: CustomerAuthBackendAdapter;
    activityStore?: CustomerActivityLogStore;
  }
): Promise<void> {
  const svc = deps?.service || getDefaultCustomerVerificationService();
  const base = await authenticateCustomerBearerOrCookie(req, svc);
  if ('status' in base) {
    res.status(base.status).json({ ok: false, code: base.code, error: base.details });
    return;
  }
  const caller = base.caller;
  const deleted = await isCustomerAccountDeletedInFirestore(caller.uid, caller.idToken);
  if (deleted) {
    res.status(403).json({ ok: false, code: 'ACCOUNT_DELETED', error: 'Account has been deactivated.' });
    return;
  }

  const body = (req.body || {}) as {
    fullName?: string;
    displayName?: string;
    phoneNumber?: string;
    phone?: string;
  };
  const nextName = typeof (body.fullName ?? body.displayName) === 'string'
    ? String(body.fullName ?? body.displayName).trim()
    : undefined;
  const nextPhoneRaw = typeof (body.phoneNumber ?? body.phone) === 'string'
    ? String(body.phoneNumber ?? body.phone).trim()
    : undefined;

  if (nextName !== undefined && !isValidFullName(nextName)) {
    res.status(400).json({
      ok: false,
      code: 'INVALID_FULL_NAME',
      error: 'Please enter a valid full name (at least 2 characters).',
    });
    return;
  }

  const adapter = deps?.adapter || defaultCustomerAuthAdapter;
  const updated = await adapter.updateCustomerProfile(caller.uid, {
    displayName: nextName,
    phoneNumber: nextPhoneRaw,
  });
  if (updated.ok === false) {
    res.status(updated.status).json({
      ok: false,
      code: updated.code,
      error: updated.error,
    });
    return;
  }

  await recordCustomerActivity({
    uid: caller.uid,
    email: updated.user.email || caller.email || undefined,
    phoneNumber: updated.user.phoneNumber || undefined,
    eventType: 'profile_updated',
    method: 'session',
    summary: 'Customer updated profile details.',
    req,
    store: deps?.activityStore,
  });

  res.json({
    ok: true,
    user: updated.user,
  });
}

export async function handleCustomerSyncGoogleProfile(
  req: Request,
  res: Response,
  deps?: { adapter?: CustomerAuthBackendAdapter }
): Promise<void> {
  const base = await authenticateFirebaseBearer(req);
  if ('status' in base) {
    res.status(base.status).json({ ok: false, code: base.code, error: base.details });
    return;
  }
  const adapter = deps?.adapter || defaultCustomerAuthAdapter;
  await adapter.syncGoogleProfile(base.caller);
  res.json({ ok: true });
}

export async function handleGetSelfCustomerActivityLogs(
  req: Request,
  res: Response,
  deps?: { activityStore?: CustomerActivityLogStore }
): Promise<void> {
  const base = await authenticateCustomerBearerOrCookie(req);
  if ('status' in base) {
    res.status(base.status).json({ ok: false, code: base.code, error: base.details });
    return;
  }
  await handleListCustomerActivityForSelf(base.caller.uid, req, res, deps?.activityStore);
}
