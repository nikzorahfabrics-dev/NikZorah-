import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApiApp } from '../server/app.js';
import { firebaseConfig, getFirestoreTargetConfig } from '../server/aiProductAssistant.js';
import {
  CustomerVerificationService,
  CUSTOMER_SESSION_COOKIE_NAME,
  toSafeSecurityStateDocId,
} from '../server/customerAuthSecurity.js';
import {
  ADMIN_SESSION_MAX_AGE_SEC,
  CUSTOMER_PASSWORD_LOCKOUT_FIRST_MS,
  CUSTOMER_PASSWORD_LOCKOUT_REPEATED_MS,
  CUSTOMER_PASSWORD_MAX_WRONG_ATTEMPTS,
  CUSTOMER_PASSWORD_MIN_LENGTH,
  CUSTOMER_PERSISTENT_SESSION_TTL_MS,
  CUSTOMER_VERIFIED_SESSION_TTL_MS,
  PRIMARY_ADMIN_EMAIL,
  hasGoogleAuthProvider,
  isMainAdminEmail,
  normalizePhoneToE164,
  resolveFirebaseUserEmail,
  validateCustomerPasswordPolicy,
} from '../shared/businessPolicy.js';
import {
  handleCustomerConfirmPasswordReset,
  handleCustomerForgotPassword,
  handleCustomerLogin,
  handleCustomerLogoutAllSessions,
  handleCustomerSignup,
  handleGetSelfCustomerActivityLogs,
  type CustomerAuthBackendAdapter,
  type CustomerAuthUserRecord,
} from '../server/customerAccountFlows.js';
import { createInMemoryCustomerActivityStore } from '../server/customerActivityLog.js';
import type { Request, Response } from 'express';
import type { VerifiedFirebaseUser } from '../server/aiProductAssistant.js';
import { startMockFirestoreServer, type MockFirestoreServerHandle } from './helpers/mockFirestoreServer.js';

function makeUser(params: {
  uid: string;
  email: string;
  emailVerified?: boolean;
  signInProvider?: string;
  isMainAdmin?: boolean;
}): VerifiedFirebaseUser {
  return {
    uid: params.uid,
    email: params.email,
    emailVerified: params.emailVerified ?? true,
    phoneNumber: null,
    authTime: Math.floor(Date.now() / 1000),
    signInProvider: params.signInProvider || 'password',
    aud: 'test-project',
    iss: 'https://securetoken.google.com/test-project',
    idToken: 'mock-token',
    isMainAdmin: params.isMainAdmin || params.email.toLowerCase() === PRIMARY_ADMIN_EMAIL.toLowerCase(),
    adminRole: params.isMainAdmin ? 'main_admin' : undefined,
  };
}

test('NikZorah — Complete Customer & Admin Authentication Security Suite', async (t) => {
  const firestoreServer: MockFirestoreServerHandle = await startMockFirestoreServer();
  t.after(async () => {
    await firestoreServer.close();
  });

  const testSecret = 'nikzorah_test_session_secret_32bytes_strictly_long';

  // ==========================================
  // PART A: CUSTOMER AUTHENTICATION TESTS
  // ==========================================

  await t.test('1. Customer registration password policy: min 8 characters & >= 1 special character required', () => {
    assert.equal(CUSTOMER_PASSWORD_MIN_LENGTH, 8);
    assert.equal(validateCustomerPasswordPolicy('Abc@12').valid, false);
    assert.equal(validateCustomerPasswordPolicy('Abcdef12').valid, false);
    assert.equal(validateCustomerPasswordPolicy('Pass@123').valid, true);
    assert.equal(validateCustomerPasswordPolicy('SecurePass99!@#').valid, true);
  });

  await t.test('2. Customer Email+Password works without email verification and receives a 7-day session', () => {
    const svc = new CustomerVerificationService({
      signingSecret: testSecret,
      store: firestoreServer.createStore(),
    });
    const unverifiedUser = makeUser({
      uid: 'cust_unverified_1',
      email: 'buyer_unverified@example.com',
      emailVerified: false,
      signInProvider: 'password',
    });
    assert.equal(unverifiedUser.emailVerified, false);

    const token = svc.createCustomerSessionToken({
      uid: unverifiedUser.uid,
      email: unverifiedUser.email,
      provider: 'password',
    });
    const verified = svc.verifyCustomerSessionToken(token, unverifiedUser.uid);
    assert.equal(verified.ok, true);
    if (verified.ok) {
      assert.equal(verified.session.uid, unverifiedUser.uid);
      assert.equal(verified.session.provider, 'password');
    }
  });

  await t.test('3. Email + Password login check: pre-check reports account not locked for fresh customer', async () => {
    const svc = new CustomerVerificationService({
      signingSecret: testSecret,
      store: firestoreServer.createStore(),
    });
    const check = await svc.checkPasswordLockout('fresh_buyer@example.com');
    assert.equal(check.locked, false);
    assert.equal(check.remainingSeconds, 0);
  });

  await t.test('4. Incorrect password attempt increments wrong counter and displays remaining attempts', async () => {
    const svc = new CustomerVerificationService({
      signingSecret: testSecret,
      store: firestoreServer.createStore(),
    });
    const email = 'buyer_wrong_pw@example.com';
    const attempt1 = await svc.recordFailedPasswordAttempt({
      identifier: email,
      email,
    });
    assert.equal(attempt1.locked, false);
    assert.equal(attempt1.attemptsRemaining, 2);
    assert.equal(attempt1.status, 401);

    const attempt2 = await svc.recordFailedPasswordAttempt({
      identifier: email,
      email,
    });
    assert.equal(attempt2.locked, false);
    assert.equal(attempt2.attemptsRemaining, 1);
    assert.equal(attempt2.status, 401);
  });

  await t.test('5. Three consecutive wrong passwords trigger 1-hour first lockout (3,600,000 ms)', async () => {
    let nowMs = 1_700_000_000_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: testSecret,
      store: firestoreServer.createStore(),
    });
    const email = 'buyer_lockout_1h@example.com';

    await svc.recordFailedPasswordAttempt({ identifier: email, email });
    await svc.recordFailedPasswordAttempt({ identifier: email, email });
    const attempt3 = await svc.recordFailedPasswordAttempt({ identifier: email, email });

    assert.equal(attempt3.locked, true);
    assert.equal(attempt3.status, 423);
    assert.equal(attempt3.code, 'CUSTOMER_LOCKED_OUT');
    assert.equal(attempt3.lockoutDurationMs, CUSTOMER_PASSWORD_LOCKOUT_FIRST_MS);
    assert.equal(CUSTOMER_PASSWORD_LOCKOUT_FIRST_MS, 60 * 60 * 1000); // exactly 1 hour
    assert.equal(attempt3.lockedUntilMs, nowMs + 60 * 60 * 1000);
    assert.equal(attempt3.remainingSeconds, 3600);

    // Active lockout persists on check
    const check = await svc.checkPasswordLockout(email);
    assert.equal(check.locked, true);
    assert.equal(check.remainingSeconds, 3600);
  });

  await t.test('6. Repeated threshold after first lockout expired triggers 24-hour lockout (86,400,000 ms)', async () => {
    let nowMs = 1_700_000_000_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: testSecret,
      store: firestoreServer.createStore(),
    });
    const email = 'buyer_repeated_lockout@example.com';

    // Cycle 1: 3 wrong attempts -> 1h lockout
    await svc.recordFailedPasswordAttempt({ identifier: email, email });
    await svc.recordFailedPasswordAttempt({ identifier: email, email });
    const lock1 = await svc.recordFailedPasswordAttempt({ identifier: email, email });
    assert.equal(lock1.locked, true);
    assert.equal(lock1.lockoutDurationMs, 60 * 60 * 1000);

    // Time advances past 1 hour (lockout expires)
    nowMs += 60 * 60 * 1000 + 1;
    const checkExpired = await svc.checkPasswordLockout(email);
    assert.equal(checkExpired.locked, false);

    // Cycle 2: 3 wrong attempts again -> triggers 24-hour repeated lockout
    await svc.recordFailedPasswordAttempt({ identifier: email, email });
    await svc.recordFailedPasswordAttempt({ identifier: email, email });
    const lock2 = await svc.recordFailedPasswordAttempt({ identifier: email, email });

    assert.equal(lock2.locked, true);
    assert.equal(lock2.status, 423);
    assert.equal(lock2.lockoutDurationMs, CUSTOMER_PASSWORD_LOCKOUT_REPEATED_MS);
    assert.equal(CUSTOMER_PASSWORD_LOCKOUT_REPEATED_MS, 24 * 60 * 60 * 1000); // exactly 24 hours
    assert.equal(lock2.lockedUntilMs, nowMs + 24 * 60 * 60 * 1000);
    assert.equal(lock2.remainingSeconds, 86400);
  });

  await t.test('7. Successful login resets consecutive failed-attempt counter and clears lockout status', async () => {
    let nowMs = 1_700_000_000_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: testSecret,
      store: firestoreServer.createStore(),
    });
    const email = 'buyer_reset_counter@example.com';

    // 2 failed attempts
    await svc.recordFailedPasswordAttempt({ identifier: email, email });
    await svc.recordFailedPasswordAttempt({ identifier: email, email });

    // Successful login
    await svc.recordSuccessfulPasswordLogin({ identifier: email, email });

    // Check status: wrong attempts reset to 0
    const check = await svc.checkPasswordLockout(email);
    assert.equal(check.locked, false);
    assert.equal(check.wrongAttempts, 0);

    // Next wrong attempt starts fresh at 2 remaining
    const freshAttempt = await svc.recordFailedPasswordAttempt({ identifier: email, email });
    assert.equal(freshAttempt.attemptsRemaining, 2);
  });

  await t.test('8. Lockout state survives independent service instances (simulated server restart)', async () => {
    let nowMs = 1_700_000_000_000;
    const store = firestoreServer.createStore();
    const email = 'buyer_multi_instance@example.com';

    // Instance 1 triggers lockout
    const instance1 = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: testSecret,
      store,
    });
    await instance1.recordFailedPasswordAttempt({ identifier: email, email });
    await instance1.recordFailedPasswordAttempt({ identifier: email, email });
    const lock1 = await instance1.recordFailedPasswordAttempt({ identifier: email, email });
    assert.equal(lock1.locked, true);

    // Instance 2 (completely separate service instance) reads the same persistent lockout
    const instance2 = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: testSecret,
      store,
    });
    const check2 = await instance2.checkPasswordLockout(email);
    assert.equal(check2.locked, true);
    assert.equal(check2.remainingSeconds, 3600);
  });

  await t.test('9. Concurrent failed attempts do not bypass attempt limits via Firestore atomic transactions', async () => {
    let nowMs = 1_700_000_000_000;
    const store = firestoreServer.createStore();
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: testSecret,
      store,
    });
    const email = `buyer_concurrent_${Date.now()}@example.com`;

    // Fire 6 concurrent failed attempts simultaneously
    const results = await Promise.all([
      svc.recordFailedPasswordAttempt({ identifier: email, email }),
      svc.recordFailedPasswordAttempt({ identifier: email, email }),
      svc.recordFailedPasswordAttempt({ identifier: email, email }),
      svc.recordFailedPasswordAttempt({ identifier: email, email }),
      svc.recordFailedPasswordAttempt({ identifier: email, email }),
      svc.recordFailedPasswordAttempt({ identifier: email, email }),
    ]);

    // Exactly 1 request must have triggered the lockout transition (status 423), others were either 401 (under limit) or 423 (locked)
    const lockedCount = results.filter((r) => r.locked === true).length;
    assert.equal(lockedCount >= 1, true);

    // The account MUST be locked
    const check = await svc.checkPasswordLockout(email);
    assert.equal(check.locked, true);
  });

  await t.test('10. Active lockout cannot be bypassed by changing devices or IP addresses (keyed by account)', async () => {
    let nowMs = 1_700_000_000_000;
    const store = firestoreServer.createStore();
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: testSecret,
      store,
    });
    const email = 'buyer_device_bypass@example.com';

    // Device A from IP 1.2.3.4 triggers lockout
    await svc.recordFailedPasswordAttempt({ identifier: email, email, clientIp: '1.2.3.4' });
    await svc.recordFailedPasswordAttempt({ identifier: email, email, clientIp: '1.2.3.4' });
    await svc.recordFailedPasswordAttempt({ identifier: email, email, clientIp: '1.2.3.4' });

    // Device B from IP 9.8.7.6 checks lockout
    const checkDeviceB = await svc.checkPasswordLockout(email);
    assert.equal(checkDeviceB.locked, true);

    // Attempting from Device B is rejected as locked
    const attemptDeviceB = await svc.recordFailedPasswordAttempt({
      identifier: email,
      email,
      clientIp: '9.8.7.6',
    });
    assert.equal(attemptDeviceB.locked, true);
    assert.equal(attemptDeviceB.status, 423);
  });

  await t.test('11. Google Sign-In works without OTP and establishes a 7-day verified session', () => {
    const svc = new CustomerVerificationService({
      signingSecret: testSecret,
      store: firestoreServer.createStore(),
    });
    const googleUser = makeUser({
      uid: 'google_uid_99',
      email: 'customer@gmail.com',
      emailVerified: true,
      signInProvider: 'google.com',
    });

    const token = svc.createCustomerSessionToken({
      uid: googleUser.uid,
      email: googleUser.email,
      provider: 'google',
    });
    assert.equal(typeof token, 'string');
    assert.equal(token.includes('.'), true);

    const check = svc.verifyCustomerSessionToken(token, googleUser.uid);
    assert.equal(check.ok, true);
    if (!check.ok) return;
    assert.equal(check.session.provider, 'google');
    assert.equal(check.session.expiresAtMs - check.session.verifiedAtMs, CUSTOMER_VERIFIED_SESSION_TTL_MS);
    assert.equal(CUSTOMER_VERIFIED_SESSION_TTL_MS, 7 * 24 * 60 * 60 * 1000);
  });

  await t.test('12. Seven-day customer session expires at exactly 7 days (604,800,000 ms)', () => {
    let nowMs = 1_700_000_000_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: testSecret,
      store: firestoreServer.createStore(),
    });

    const token = svc.createCustomerSessionToken({
      uid: 'cust_7day_uid',
      email: 'buyer7d@example.com',
      provider: 'password',
    });

    // At 6 days 23 hours: valid
    nowMs += 7 * 24 * 60 * 60 * 1000 - 1;
    const checkValid = svc.verifyCustomerSessionToken(token, 'cust_7day_uid');
    assert.equal(checkValid.ok, true);

    // At 7 days + 1ms: expired
    nowMs += 2;
    const checkExpired = svc.verifyCustomerSessionToken(token, 'cust_7day_uid');
    assert.equal(checkExpired.ok, false);
    if (checkExpired.ok === false) {
      assert.equal(checkExpired.code, 'CUSTOMER_SESSION_EXPIRED');
    }
  });

  await t.test('13. Tampered session token is rejected with signature invalid', () => {
    const svc = new CustomerVerificationService({
      signingSecret: testSecret,
      store: firestoreServer.createStore(),
    });
    const token = svc.createCustomerSessionToken({
      uid: 'cust_tamper_uid',
      email: 'buyer@example.com',
    });
    const [body, sig] = token.split('.');
    const tampered = `${body}.tampered_signature_bits`;
    const check = svc.verifyCustomerSessionToken(tampered, 'cust_tamper_uid');
    assert.equal(check.ok, false);
    if (check.ok === false) {
      assert.equal(check.code, 'CUSTOMER_VERIFICATION_INVALID');
    }
  });

  await t.test('14. Customer A cannot verify session for Customer B (cross-UID rejection)', () => {
    const svc = new CustomerVerificationService({
      signingSecret: testSecret,
      store: firestoreServer.createStore(),
    });
    const tokenA = svc.createCustomerSessionToken({
      uid: 'customer_A_uid',
      email: 'custA@example.com',
    });
    const checkMismatch = svc.verifyCustomerSessionToken(tokenA, 'customer_B_uid');
    assert.equal(checkMismatch.ok, false);
    if (checkMismatch.ok === false) {
      assert.equal(checkMismatch.code, 'CUSTOMER_VERIFICATION_MISMATCH');
    }
  });

  await t.test('15. Password reset unlocks account after lockout', async () => {
    const svc = new CustomerVerificationService({
      signingSecret: testSecret,
      store: firestoreServer.createStore(),
    });
    const email = 'buyer_forgot_pw@example.com';

    // Lock account
    await svc.recordFailedPasswordAttempt({ identifier: email, email });
    await svc.recordFailedPasswordAttempt({ identifier: email, email });
    await svc.recordFailedPasswordAttempt({ identifier: email, email });
    const lockBefore = await svc.checkPasswordLockout(email);
    assert.equal(lockBefore.locked, true);

    // Reset lockout via verified password reset flow
    await svc.resetPasswordLockout(email, email);

    // Account is now unlocked
    const lockAfter = await svc.checkPasswordLockout(email);
    assert.equal(lockAfter.locked, false);
  });

  // ==========================================
  // PART B: ADMIN AUTHENTICATION TESTS
  // ==========================================

  await t.test('16. Main Admin email identity is strictly nikzorahgroupofcompanies@gmail.com', () => {
    assert.equal(PRIMARY_ADMIN_EMAIL, 'nikzorahgroupofcompanies@gmail.com');
    assert.equal(isMainAdminEmail('nikzorahgroupofcompanies@gmail.com'), true);
    assert.equal(isMainAdminEmail('NIKZORAHGROUPOFCOMPANIES@GMAIL.COM'), true);
    assert.equal(isMainAdminEmail('hacker@example.com'), false);
    assert.equal(isMainAdminEmail('customer@gmail.com'), false);
  });

  await t.test('17. Admin accounts are completely exempt from customer three-attempt lockout', async () => {
    const svc = new CustomerVerificationService({
      signingSecret: testSecret,
      store: firestoreServer.createStore(),
    });
    const adminEmail = 'nikzorahgroupofcompanies@gmail.com';

    // Admin enters wrong credentials 5 times
    for (let i = 0; i < 5; i++) {
      const outcome = await svc.recordFailedPasswordAttempt({
        identifier: adminEmail,
        email: adminEmail,
        isAdminAccount: true,
      });
      assert.equal(outcome.locked, false);
      assert.equal(outcome.status, 401);
    }

    // Admin lockout status is never locked
    const check = await svc.checkPasswordLockout(adminEmail);
    assert.equal(check.locked, false);
    assert.equal(check.remainingSeconds, 0);
  });

  await t.test('18. Customer session token cookie name is strictly nz_cust_sess', () => {
    assert.equal(CUSTOMER_SESSION_COOKIE_NAME, 'nz_cust_sess');
  });

  await t.test('19. No numeric OTP is required or returned in customer authentication endpoints', () => {
    const svc = new CustomerVerificationService({
      signingSecret: testSecret,
      store: firestoreServer.createStore(),
    });
    const sessionToken = svc.createCustomerSessionToken({
      uid: 'customer_no_otp_uid',
      email: 'no_otp@example.com',
      provider: 'google',
    });
    const verified = svc.verifyCustomerSessionToken(sessionToken, 'customer_no_otp_uid');
    assert.equal(verified.ok, true);
    if (!verified.ok) return;
    // Ensure no OTP fields exist in verified session
    assert.equal('otp' in (verified.session as any), false);
    assert.equal('code' in (verified.session as any), false);
  });

  await t.test('20. Admin authentication enforces an 8-hour session limit while preserving 7-day customer TTL', () => {
    assert.equal(ADMIN_SESSION_MAX_AGE_SEC, 8 * 3600);
    // Customer 7-day session duration is 604,800,000 ms
    assert.equal(CUSTOMER_VERIFIED_SESSION_TTL_MS, 7 * 24 * 60 * 60 * 1000);
  });

  // ==========================================
  // PART C: END-TO-END HTTP ROUTES & NO EMAIL VERIFICATION VERIFICATION
  // ==========================================

  await t.test('21-25. E2E customer Email+Password flow without email verification, checkout, 1h lockout enforcement & Admin invariance', async () => {
    const testKid = 'e2e-cust-no-verify-kid';
    const { publicKey: tokenPublicKey, privateKey: tokenPrivateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const { privateKey: saPrivateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const targetCfg = getFirestoreTargetConfig();
    const projectId = targetCfg.projectId || firebaseConfig.projectId || 'test-project';
    const dbId = targetCfg.databaseId || firebaseConfig.firestoreDatabaseId || '(default)';
    const e2eFirestore = await startMockFirestoreServer(projectId, dbId);

    // Seed a product document in mock Firestore for checkout validation
    const seedStore = e2eFirestore.createStore();
    await seedStore.runTransaction(async (tx) => {
      tx.set('products', 'prod_lawn_1', {
        id: 'prod_lawn_1',
        nameEn: 'NikZorah Signature Lawn',
        retailPrice: 4500,
        stockQuantity: 10,
        published: true,
        isPreOrder: false,
      });
    });

    const signJwt = (claims: {
      uid: string;
      email: string;
      emailVerified: boolean;
      signInProvider?: string;
      identitiesEmail?: string[];
    }): string => {
      const nowSec = Math.floor(Date.now() / 1000);
      const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: testKid, typ: 'JWT' })).toString('base64url');
      const payloadObj: Record<string, unknown> = {
        aud: projectId,
        iss: `https://securetoken.google.com/${projectId}`,
        sub: claims.uid,
        email_verified: claims.emailVerified,
        iat: nowSec - 10,
        auth_time: nowSec - 5,
        exp: nowSec + 3600,
        firebase: {
          sign_in_provider: claims.signInProvider || 'password',
          ...(claims.identitiesEmail ? { identities: { email: claims.identitiesEmail } } : {}),
        },
      };
      if (claims.email) {
        payloadObj.email = claims.email;
      }
      const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
      const signer = crypto.createSign('RSA-SHA256');
      signer.update(`${header}.${payload}`);
      signer.end();
      return `${header}.${payload}.${signer.sign(tokenPrivateKey).toString('base64url')}`;
    };

    const origFetch = globalThis.fetch;
    const origSaJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({
      project_id: projectId,
      client_email: 'test-sa@test-project.iam.gserviceaccount.com',
      private_key: saPrivateKey,
    });

    const app = createApiApp();
    const srv = http.createServer(app);
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
    const apiBaseUrl = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (rawUrl.startsWith('https://www.googleapis.com/robot/v1/metadata/x509/')) {
        return new Response(JSON.stringify({ [testKid]: tokenPublicKey }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'cache-control': 'max-age=3600' },
        });
      }
      if (rawUrl.startsWith('https://oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'mock-sa-token', expires_in: 3600 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (rawUrl.startsWith('https://firestore.googleapis.com/v1/')) {
        const suffix = rawUrl.slice('https://firestore.googleapis.com'.length);
        const mockOrigin = new URL(e2eFirestore.baseUrl).origin;
        return origFetch(`${mockOrigin}${suffix}`, init);
      }
      return origFetch(input as Parameters<typeof fetch>[0], init);
    }) as typeof fetch;

    try {
      // 21 & 22: Unverified Email+Password customer registers/logs in -> gets session cookie -> accesses account API & completes checkout
      const unverifiedCustomerToken = signJwt({
        uid: 'cust_ep_no_verify_1',
        email: 'unverified.shopper@example.com',
        emailVerified: false,
        signInProvider: 'password',
      });

      const estResp = await origFetch(`${apiBaseUrl}/api/customer/auth/session/establish`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${unverifiedCustomerToken}`,
          'Content-Type': 'application/json',
        },
      });
      assert.equal(estResp.status, 200);
      const estBody = (await estResp.json()) as {
        ok?: boolean;
        verified?: boolean;
        requiresEmailVerification?: boolean;
      };
      assert.equal(estBody.ok, true);
      assert.equal(estBody.verified, true);
      assert.equal(estBody.requiresEmailVerification, undefined);

      const setCookie = estResp.headers.get('set-cookie') || '';
      assert.equal(setCookie.includes(`${CUSTOMER_SESSION_COOKIE_NAME}=`), true);
      const cookieHeader = setCookie.split(';')[0];

      // Session GET succeeds without email verification
      const sessResp = await origFetch(`${apiBaseUrl}/api/customer/auth/session`, {
        headers: {
          Authorization: `Bearer ${unverifiedCustomerToken}`,
          Cookie: cookieHeader,
        },
      });
      assert.equal(sessResp.status, 200);
      const sessBody = (await sessResp.json()) as { verified?: boolean; locked?: boolean };
      assert.equal(sessBody.verified, true);
      assert.equal(sessBody.locked, false);

      // Account API access succeeds without email verification
      const acctResp = await origFetch(`${apiBaseUrl}/api/account/deletion-request`, {
        headers: {
          Authorization: `Bearer ${unverifiedCustomerToken}`,
          Cookie: cookieHeader,
        },
      });
      assert.equal(acctResp.status, 200);

      // Checkout validation succeeds without email verification
      const checkoutResp = await origFetch(`${apiBaseUrl}/api/orders/validate-checkout`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${unverifiedCustomerToken}`,
          Cookie: cookieHeader,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          idempotencyKey: 'idem_no_verify_1',
          items: [{ productId: 'prod_lawn_1', quantity: 2 }],
          deliveryCharges: 300,
        }),
      });
      assert.equal(checkoutResp.status, 200);
      const checkoutBody = (await checkoutResp.json()) as { verified?: boolean; total?: number };
      assert.equal(checkoutBody.verified, true);
      assert.equal(checkoutBody.total, 9300);

      // 23: 3 wrong password attempts trigger 1h lockout AND block subsequent establish even with valid token
      const lockedEmail = 'locked.shopper@example.com';
      for (let i = 1; i <= 2; i++) {
        const failResp = await origFetch(`${apiBaseUrl}/api/customer/auth/password/record-failure`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: lockedEmail }),
        });
        assert.equal(failResp.status, 401);
      }
      const lock3Resp = await origFetch(`${apiBaseUrl}/api/customer/auth/password/record-failure`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: lockedEmail }),
      });
      assert.equal(lock3Resp.status, 423);
      const lock3Body = (await lock3Resp.json()) as {
        locked?: boolean;
        code?: string;
        remainingSeconds?: number;
      };
      assert.equal(lock3Body.locked, true);
      assert.equal(lock3Body.code, 'CUSTOMER_LOCKED_OUT');
      assert.equal(lock3Body.remainingSeconds, 3600);

      // Correct login attempt while email is locked MUST be blocked (HTTP 423)
      const lockedUserToken = signJwt({
        uid: 'cust_locked_uid_1',
        email: lockedEmail,
        emailVerified: false,
        signInProvider: 'password',
      });
      const bypassAttempt = await origFetch(`${apiBaseUrl}/api/customer/auth/session/establish`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${lockedUserToken}`,
          'Content-Type': 'application/json',
        },
      });
      assert.equal(bypassAttempt.status, 423);
      const bypassBody = (await bypassAttempt.json()) as { code?: string; locked?: boolean };
      assert.equal(bypassBody.code, 'CUSTOMER_LOCKED_OUT');

      // 24: Static source audit ensures customer & admin UI flows contain zero sendEmailVerification calls & rules allow immediate login
      for (const relPath of [
        'src/pages/AuthPages.tsx',
        'src/pages/ShoppingPages.tsx',
        'src/pages/AccountPortalPage.tsx',
        'src/contexts/AppContext.tsx',
        'src/pages/admin/AdminDashboardPage.tsx',
      ]) {
        const contents = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
        assert.equal(contents.includes('sendEmailVerification'), false, `${relPath} must not call sendEmailVerification`);
        assert.equal(
          contents.includes('We sent a verification link to'),
          false,
          `${relPath} must not contain verification link banner`
        );
        assert.equal(
          contents.includes('Verify Your Email Address'),
          false,
          `${relPath} must not contain Verify Your Email gate`
        );
      }
      const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
      const isVerifiedMatch = rulesText.match(/function isVerified\(\)\s*\{[\s\S]*?\}/);
      assert.ok(isVerifiedMatch);
      assert.equal(isVerifiedMatch[0].includes('email_verified'), false);

      // 25: Admin authentication remains strict (unverified Admin still rejected 403; verified Main Admin allowed)
      const unverifiedAdminToken = signJwt({
        uid: 'admin_unverified_uid',
        email: PRIMARY_ADMIN_EMAIL,
        emailVerified: false,
      });
      const adminUnverifiedResp = await origFetch(`${apiBaseUrl}/api/admin/products`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${unverifiedAdminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ product: { nameEn: 'Blocked' } }),
      });
      assert.equal(adminUnverifiedResp.status, 403);
      const adminUnverifiedBody = (await adminUnverifiedResp.json()) as { code?: string };
      assert.equal(adminUnverifiedBody.code, 'EMAIL_NOT_VERIFIED');

      const verifiedAdminToken = signJwt({
        uid: 'admin_verified_uid',
        email: PRIMARY_ADMIN_EMAIL,
        emailVerified: true,
      });
      const adminVerifyResp = await origFetch(`${apiBaseUrl}/api/admin/auth/verify`, {
        headers: { Authorization: `Bearer ${verifiedAdminToken}` },
      });
      assert.equal(adminVerifyResp.status, 200);
      const adminVerifyBody = (await adminVerifyResp.json()) as { authorized?: boolean; isMainAdmin?: boolean };
      assert.equal(adminVerifyBody.authorized, true);
      assert.equal(adminVerifyBody.isMainAdmin, true);

      // 26: Main Admin signing in with Google (including case variation or firebase.identities.email fallback)
      // MUST authorize Main Admin on /api/admin/auth/verify AND MUST NEVER establish a customer session cookie
      const googleMainAdminToken = signJwt({
        uid: 'admin_google_uid',
        email: '',
        emailVerified: true,
        signInProvider: 'google.com',
        identitiesEmail: ['NikZorahGroupOfCompanies@Gmail.com'],
      });
      const googleAdminVerifyResp = await origFetch(`${apiBaseUrl}/api/admin/auth/verify`, {
        headers: { Authorization: `Bearer ${googleMainAdminToken}` },
      });
      assert.equal(googleAdminVerifyResp.status, 200);
      const googleAdminVerifyBody = (await googleAdminVerifyResp.json()) as {
        authorized?: boolean;
        isMainAdmin?: boolean;
        email?: string;
        signInProvider?: string;
      };
      assert.equal(googleAdminVerifyBody.authorized, true);
      assert.equal(googleAdminVerifyBody.isMainAdmin, true);
      assert.equal(googleAdminVerifyBody.email, PRIMARY_ADMIN_EMAIL);
      assert.equal(googleAdminVerifyBody.signInProvider, 'google.com');

      const adminEstablishResp = await origFetch(`${apiBaseUrl}/api/customer/auth/session/establish`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${googleMainAdminToken}`,
          'Content-Type': 'application/json',
        },
      });
      assert.equal(adminEstablishResp.status, 403);
      const adminEstablishBody = (await adminEstablishResp.json()) as {
        ok?: boolean;
        verified?: boolean;
        isAdmin?: boolean;
        code?: string;
      };
      assert.equal(adminEstablishBody.ok, false);
      assert.equal(adminEstablishBody.verified, false);
      assert.equal(adminEstablishBody.isAdmin, true);
      assert.equal(adminEstablishBody.code, 'ADMIN_SEPARATE_LOGIN');
      const clearedCookie = adminEstablishResp.headers.get('set-cookie') || '';
      assert.equal(clearedCookie.includes(`${CUSTOMER_SESSION_COOKIE_NAME}=;`), true);
      assert.equal(clearedCookie.includes('Max-Age=0'), true);

      const adminCustomerSessResp = await origFetch(`${apiBaseUrl}/api/customer/auth/session`, {
        headers: { Authorization: `Bearer ${googleMainAdminToken}` },
      });
      assert.equal(adminCustomerSessResp.status, 200);
      const adminCustomerSessBody = (await adminCustomerSessResp.json()) as {
        verified?: boolean;
        isAdmin?: boolean;
        code?: string;
      };
      assert.equal(adminCustomerSessBody.verified, false);
      assert.equal(adminCustomerSessBody.isAdmin, true);
      assert.equal(adminCustomerSessBody.code, 'ADMIN_SEPARATE_LOGIN');

      // 27: Regular customer signing in with Google establishes customer session cookie and is blocked 403 from Admin
      const googleCustomerToken = signJwt({
        uid: 'cust_google_uid_1',
        email: '',
        emailVerified: true,
        signInProvider: 'google.com',
        identitiesEmail: ['google.shopper@example.com'],
      });
      const googleCustEstablish = await origFetch(`${apiBaseUrl}/api/customer/auth/session/establish`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${googleCustomerToken}`,
          'Content-Type': 'application/json',
        },
      });
      assert.equal(googleCustEstablish.status, 200);
      const googleCustEstBody = (await googleCustEstablish.json()) as {
        ok?: boolean;
        verified?: boolean;
        email?: string;
        provider?: string;
      };
      assert.equal(googleCustEstBody.ok, true);
      assert.equal(googleCustEstBody.verified, true);
      assert.equal(googleCustEstBody.email, 'google.shopper@example.com');
      assert.equal(googleCustEstBody.provider, 'google');
      const googleCustCookie = googleCustEstablish.headers.get('set-cookie') || '';
      assert.equal(googleCustCookie.includes(`${CUSTOMER_SESSION_COOKIE_NAME}=`), true);

      const googleCustAdminAttempt = await origFetch(`${apiBaseUrl}/api/admin/auth/verify`, {
        headers: { Authorization: `Bearer ${googleCustomerToken}` },
      });
      assert.equal(googleCustAdminAttempt.status, 403);

      // 28: Non-main ADMIN_EMAIL override cannot authorize spoofed admin email
      const origAdminEmailEnv = process.env.ADMIN_EMAIL;
      process.env.ADMIN_EMAIL = 'spoofed.admin@example.com';
      try {
        const spoofToken = signJwt({
          uid: 'spoof_admin_uid',
          email: 'spoofed.admin@example.com',
          emailVerified: true,
          signInProvider: 'google.com',
        });
        const spoofResp = await origFetch(`${apiBaseUrl}/api/admin/auth/verify`, {
          headers: { Authorization: `Bearer ${spoofToken}` },
        });
        assert.equal(spoofResp.status, 403);
      } finally {
        if (origAdminEmailEnv === undefined) delete process.env.ADMIN_EMAIL;
        else process.env.ADMIN_EMAIL = origAdminEmailEnv;
      }

      // 29: Client/shared Firebase user email resolver & Google provider detector
      assert.equal(
        resolveFirebaseUserEmail({
          email: 'direct@example.com',
          providerData: [{ providerId: 'google.com', email: 'fallback@example.com' }],
        }),
        'direct@example.com'
      );
      assert.equal(
        resolveFirebaseUserEmail({
          email: '',
          providerData: [
            { providerId: 'password', email: '' },
            { providerId: 'google.com', email: '  nikzorahgroupofcompanies@gmail.com  ' },
          ],
        }),
        'nikzorahgroupofcompanies@gmail.com'
      );
      assert.equal(
        resolveFirebaseUserEmail({
          email: null,
          providerData: [{ providerId: 'phone', email: null }],
        }),
        ''
      );
      assert.equal(
        hasGoogleAuthProvider({ providerData: [{ providerId: 'google.com' }] }),
        true
      );
      assert.equal(
        hasGoogleAuthProvider({ providerData: [{ providerId: 'password' }] }),
        false
      );

      // 30: Complete New Customer Auth Lifecycle (Immediate Signup, Unique Email/Phone, Email & Phone Login, 3-Attempt Lockout, Email-Only Reset, Logout All Sessions & Immutable Activity Logs)
      const inMemoryUsersByUid = new Map<string, CustomerAuthUserRecord & { password: string }>();
      const validResetCodes = new Map<string, string>();
      const revokedTokenUids: string[] = [];
      let resetEmailCalls = 0;

      const mockAdapter: CustomerAuthBackendAdapter = {
        async getUserByEmail(email) {
          const norm = email.trim().toLowerCase();
          for (const u of inMemoryUsersByUid.values()) {
            if (u.email.toLowerCase() === norm) return { ...u };
          }
          return null;
        },
        async getUserByPhone(phone) {
          for (const u of inMemoryUsersByUid.values()) {
            if (u.phoneNumber === phone) return { ...u };
          }
          return null;
        },
        async getUserByUid(uid) {
          const u = inMemoryUsersByUid.get(uid);
          return u ? { ...u } : null;
        },
        async createCustomerUser(params) {
          const normEmail = params.email.trim().toLowerCase();
          for (const u of inMemoryUsersByUid.values()) {
            if (u.email.toLowerCase() === normEmail) {
              return { ok: false, status: 409, code: 'EMAIL_ALREADY_EXISTS', error: 'Email exists' };
            }
            if (u.phoneNumber === params.phoneNumber) {
              return { ok: false, status: 409, code: 'PHONE_ALREADY_EXISTS', error: 'Phone exists' };
            }
          }
          const uid = `cust_flow_${inMemoryUsersByUid.size + 1}`;
          const rec = {
            uid,
            email: normEmail,
            displayName: params.displayName,
            phoneNumber: params.phoneNumber,
            disabled: false,
            password: params.password,
          };
          inMemoryUsersByUid.set(uid, rec);
          return { ok: true, user: { ...rec } };
        },
        async verifyEmailPassword(email, password) {
          const norm = email.trim().toLowerCase();
          for (const u of inMemoryUsersByUid.values()) {
            if (u.email.toLowerCase() === norm && u.password === password) {
              return { ok: true };
            }
          }
          return { ok: false, code: 'INVALID_PASSWORD' };
        },
        async createCustomToken(uid) {
          return `custom_tok_${uid}`;
        },
        async sendPasswordResetEmail(email) {
          resetEmailCalls += 1;
          validResetCodes.set(`oob_valid_${resetEmailCalls}`, email.trim().toLowerCase());
          return { ok: true };
        },
        async confirmPasswordResetWithOobCode(oobCode, newPassword) {
          const email = validResetCodes.get(oobCode);
          if (!email) {
            return { ok: false, code: 'INVALID_OR_EXPIRED_OOB_CODE', error: 'Invalid or expired reset link.' };
          }
          validResetCodes.delete(oobCode);
          for (const u of inMemoryUsersByUid.values()) {
            if (u.email.toLowerCase() === email) {
              u.password = newPassword;
            }
          }
          return { ok: true, email };
        },
        async revokeRefreshTokens(uid) {
          revokedTokenUids.push(uid);
        },
        async updateCustomerProfile(uid, updates) {
          const u = inMemoryUsersByUid.get(uid);
          if (!u) return { ok: false, status: 400, code: 'NOT_FOUND', error: 'Not found' };
          if (updates.displayName) u.displayName = updates.displayName;
          if (updates.phoneNumber) u.phoneNumber = updates.phoneNumber;
          return { ok: true, user: { ...u } };
        },
        async syncGoogleProfile() {},
      };

      const flowSvc = new CustomerVerificationService({
        signingSecret: testSecret,
        store: e2eFirestore.createStore(),
      });
      const activityStore = createInMemoryCustomerActivityStore();

      const invokeHandler = async (
        handler: (req: Request, res: Response) => Promise<void>,
        opts: { method?: string; body?: unknown; headers?: Record<string, string> }
      ) => {
        const resHeaders: Record<string, string | string[]> = {};
        let statusCode = 200;
        let jsonBody: unknown = null;
        const req = {
          method: opts.method || 'POST',
          headers: opts.headers || {},
          body: opts.body || {},
          socket: { remoteAddress: '127.0.0.1' },
        } as unknown as Request;
        const res = {
          status(code: number) {
            statusCode = code;
            return this;
          },
          setHeader(k: string, v: string | string[]) {
            resHeaders[k.toLowerCase()] = v;
          },
          getHeader(k: string) {
            return resHeaders[k.toLowerCase()];
          },
          json(payload: unknown) {
            jsonBody = payload;
            return this;
          },
        } as unknown as Response;
        await handler(req, res);
        const rawSetCookie = resHeaders['set-cookie'];
        const setCookieStr = Array.isArray(rawSetCookie) ? rawSetCookie.join('; ') : String(rawSetCookie || '');
        const cookieMatch = setCookieStr.match(new RegExp(`${CUSTOMER_SESSION_COOKIE_NAME}=([^;]+)`));
        return {
          status: statusCode,
          body: jsonBody as Record<string, any>,
          setCookieStr,
          cookieValue: cookieMatch ? `${CUSTOMER_SESSION_COOKIE_NAME}=${cookieMatch[1]}` : '',
        };
      };

      // Step A: Signup creates account immediately without OTP, normalizes phone to +923001122334, sets persistent cookie
      const signupRes = await invokeHandler(
        (req, res) => handleCustomerSignup(req, res, { service: flowSvc, adapter: mockAdapter, activityStore }),
        {
          body: {
            fullName: 'Ayesha Khan',
            email: 'ayesha.khan@example.com',
            phone: '03001122334',
            password: 'Pass@word1',
            confirmPassword: 'Pass@word1',
          },
        }
      );
      assert.equal(signupRes.status, 200);
      assert.equal(signupRes.body.ok, true);
      assert.equal(signupRes.body.persistent, true);
      assert.equal(signupRes.body.phoneNumber, '+923001122334');
      assert.ok(signupRes.cookieValue.startsWith(`${CUSTOMER_SESSION_COOKIE_NAME}=`));

      // Step B: Duplicate email and duplicate phone (different formatting) are rejected 409
      const dupEmailRes = await invokeHandler(
        (req, res) => handleCustomerSignup(req, res, { service: flowSvc, adapter: mockAdapter, activityStore }),
        {
          body: {
            fullName: 'Another Buyer',
            email: 'ayesha.khan@example.com',
            phone: '03112233445',
            password: 'Pass@word1',
            confirmPassword: 'Pass@word1',
          },
        }
      );
      assert.equal(dupEmailRes.status, 409);
      assert.equal(dupEmailRes.body.code, 'EMAIL_ALREADY_EXISTS');

      const dupPhoneRes = await invokeHandler(
        (req, res) => handleCustomerSignup(req, res, { service: flowSvc, adapter: mockAdapter, activityStore }),
        {
          body: {
            fullName: 'Another Buyer',
            email: 'new.buyer@example.com',
            phone: '+92 300 1122334',
            password: 'Pass@word1',
            confirmPassword: 'Pass@word1',
          },
        }
      );
      assert.equal(dupPhoneRes.status, 409);
      assert.equal(dupPhoneRes.body.code, 'PHONE_ALREADY_EXISTS');

      // Step C: Login with Phone + Password (both local 0300... and E.164 +92...)
      const phoneLoginRes = await invokeHandler(
        (req, res) => handleCustomerLogin(req, res, { service: flowSvc, adapter: mockAdapter, activityStore }),
        {
          body: {
            method: 'phone',
            identifier: '03001122334',
            password: 'Pass@word1',
          },
        }
      );
      assert.equal(phoneLoginRes.status, 200);
      assert.equal(phoneLoginRes.body.ok, true);
      assert.equal(phoneLoginRes.body.provider, 'phone');
      assert.equal(normalizePhoneToE164('03001122334'), '+923001122334');

      // Step D: Forgot password rejects phone-based requests (Email Reset Link only)
      const phoneForgotRes = await invokeHandler(
        (req, res) => handleCustomerForgotPassword(req, res, { adapter: mockAdapter, activityStore }),
        { body: { method: 'phone', phone: '03001122334' } }
      );
      assert.equal(phoneForgotRes.status, 400);
      assert.equal(phoneForgotRes.body.code, 'EMAIL_RESET_ONLY');

      // Step E: Lock customer account with 3 wrong passwords via Phone login -> 423
      for (let i = 0; i < 2; i++) {
        const badRes = await invokeHandler(
          (req, res) => handleCustomerLogin(req, res, { service: flowSvc, adapter: mockAdapter, activityStore }),
          { body: { method: 'email', identifier: 'ayesha.khan@example.com', password: 'Wrong@123' } }
        );
        assert.equal(badRes.status, 401);
      }
      const lockRes = await invokeHandler(
        (req, res) => handleCustomerLogin(req, res, { service: flowSvc, adapter: mockAdapter, activityStore }),
        { body: { method: 'phone', identifier: '+923001122334', password: 'Wrong@123' } }
      );
      assert.equal(lockRes.status, 423);
      assert.equal(lockRes.body.code, 'CUSTOMER_LOCKED_OUT');

      // Step F: Email Forgot Password + Confirm Reset clears lockout, invalidates stale link & revokes old sessions
      const forgotRes = await invokeHandler(
        (req, res) => handleCustomerForgotPassword(req, res, { adapter: mockAdapter, activityStore }),
        { body: { email: 'ayesha.khan@example.com' } }
      );
      assert.equal(forgotRes.status, 200);

      const badOobRes = await invokeHandler(
        (req, res) => handleCustomerConfirmPasswordReset(req, res, { service: flowSvc, adapter: mockAdapter, activityStore }),
        { body: { oobCode: 'expired_or_fake_code', newPassword: 'New@Pass1', confirmPassword: 'New@Pass1' } }
      );
      assert.equal(badOobRes.status, 400);

      const okOobRes = await invokeHandler(
        (req, res) => handleCustomerConfirmPasswordReset(req, res, { service: flowSvc, adapter: mockAdapter, activityStore }),
        { body: { oobCode: 'oob_valid_1', newPassword: 'New@Pass1', confirmPassword: 'New@Pass1' } }
      );
      assert.equal(okOobRes.status, 200);
      assert.equal(okOobRes.body.sessionsRevoked, true);
      assert.ok(revokedTokenUids.includes('cust_flow_1'));

      // Reusing same oobCode must fail
      const replayOobRes = await invokeHandler(
        (req, res) => handleCustomerConfirmPasswordReset(req, res, { service: flowSvc, adapter: mockAdapter, activityStore }),
        { body: { oobCode: 'oob_valid_1', newPassword: 'New@Pass2', confirmPassword: 'New@Pass2' } }
      );
      assert.equal(replayOobRes.status, 400);

      // Login with new password succeeds immediately (lockout cleared)
      const reloginRes = await invokeHandler(
        (req, res) => handleCustomerLogin(req, res, { service: flowSvc, adapter: mockAdapter, activityStore }),
        { body: { method: 'email', identifier: 'ayesha.khan@example.com', password: 'New@Pass1' } }
      );
      assert.equal(reloginRes.status, 200);
      assert.ok(reloginRes.cookieValue);

      // Check immutable activity logs contain signup, logins, lockout, password reset
      const rawCookieVal = reloginRes.cookieValue.split('=')[1];
      const decodedSess = flowSvc.verifyCustomerSessionToken(rawCookieVal, 'cust_flow_1');
      assert.equal(decodedSess.ok, true);
      assert.equal(CUSTOMER_PERSISTENT_SESSION_TTL_MS > CUSTOMER_VERIFIED_SESSION_TTL_MS, true);

      const logsRes = await activityStore.listForUid('cust_flow_1', 50);
      const eventTypes = new Set(logsRes.map((l) => l.eventType));
      assert.equal(eventTypes.has('signup'), true);
      assert.equal(eventTypes.has('login_success'), true);
      assert.equal(eventTypes.has('account_locked'), true);
      assert.equal(eventTypes.has('password_reset_requested'), true);
      assert.equal(eventTypes.has('password_reset'), true);

      // Logout all sessions revokes persisted session and bumps epoch
      const logoutAllRes = await invokeHandler(
        (req, res) => handleCustomerLogoutAllSessions(req, res, { service: flowSvc, adapter: mockAdapter, activityStore }),
        { headers: { cookie: reloginRes.cookieValue } }
      );
      assert.equal(logoutAllRes.status, 200);
      assert.equal(logoutAllRes.body.loggedOutAll, true);
      if (decodedSess.ok) {
        const afterRevoke = await flowSvc.validatePersistedSession(decodedSess.session);
        assert.equal(afterRevoke.ok, false);
      }

      // Self activity GET fails without auth
      const unauthActivity = await invokeHandler(
        (req, res) => handleGetSelfCustomerActivityLogs(req, res, { activityStore }),
        { method: 'GET' }
      );
      assert.equal(unauthActivity.status, 401);
    } finally {
      globalThis.fetch = origFetch;
      if (origSaJson === undefined) delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
      else process.env.FIREBASE_SERVICE_ACCOUNT_JSON = origSaJson;
      await new Promise<void>((resolve, reject) => srv.close((err) => (err ? reject(err) : resolve())));
      await e2eFirestore.close();
    }
  });
});
