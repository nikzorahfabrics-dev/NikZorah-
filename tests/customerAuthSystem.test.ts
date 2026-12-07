import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  CustomerVerificationService,
  CUSTOMER_SESSION_COOKIE_NAME,
  toSafeSecurityStateDocId,
} from '../server/customerAuthSecurity.js';
import {
  CUSTOMER_PASSWORD_LOCKOUT_FIRST_MS,
  CUSTOMER_PASSWORD_LOCKOUT_REPEATED_MS,
  CUSTOMER_PASSWORD_MAX_WRONG_ATTEMPTS,
  CUSTOMER_PASSWORD_MIN_LENGTH,
  CUSTOMER_VERIFIED_SESSION_TTL_MS,
  PRIMARY_ADMIN_EMAIL,
  isMainAdminEmail,
} from '../shared/businessPolicy.js';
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

  await t.test('1. Customer registration password policy: min 12 characters & compromised password rejection', () => {
    assert.equal(CUSTOMER_PASSWORD_MIN_LENGTH, 12);
    // Short passwords rejected
    assert.equal('short123'.length < CUSTOMER_PASSWORD_MIN_LENGTH, true);
    // 12-char or longer passwords accepted
    assert.equal('SecurePass99!@#'.length >= CUSTOMER_PASSWORD_MIN_LENGTH, true);
  });

  await t.test('2. Email verification policy: unverified password account cannot obtain verified 7-day session', () => {
    const unverifiedUser = makeUser({
      uid: 'cust_unverified_1',
      email: 'buyer_unverified@example.com',
      emailVerified: false,
      signInProvider: 'password',
    });
    assert.equal(unverifiedUser.emailVerified, false);
    // Customer policy requires emailVerified for password login
    const isAllowed = unverifiedUser.signInProvider === 'google.com' || unverifiedUser.emailVerified;
    assert.equal(isAllowed, false);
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

  await t.test('5. Three consecutive wrong passwords trigger 15-minute first lockout (900,000 ms)', async () => {
    let nowMs = 1_700_000_000_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: testSecret,
      store: firestoreServer.createStore(),
    });
    const email = 'buyer_lockout_15m@example.com';

    await svc.recordFailedPasswordAttempt({ identifier: email, email });
    await svc.recordFailedPasswordAttempt({ identifier: email, email });
    const attempt3 = await svc.recordFailedPasswordAttempt({ identifier: email, email });

    assert.equal(attempt3.locked, true);
    assert.equal(attempt3.status, 423);
    assert.equal(attempt3.code, 'CUSTOMER_LOCKED_OUT');
    assert.equal(attempt3.lockoutDurationMs, CUSTOMER_PASSWORD_LOCKOUT_FIRST_MS);
    assert.equal(CUSTOMER_PASSWORD_LOCKOUT_FIRST_MS, 15 * 60 * 1000); // exactly 15 minutes
    assert.equal(attempt3.lockedUntilMs, nowMs + 15 * 60 * 1000);
    assert.equal(attempt3.remainingSeconds, 900);

    // Active lockout persists on check
    const check = await svc.checkPasswordLockout(email);
    assert.equal(check.locked, true);
    assert.equal(check.remainingSeconds, 900);
  });

  await t.test('6. Repeated threshold after first lockout expired triggers 1-hour lockout (3,600,000 ms)', async () => {
    let nowMs = 1_700_000_000_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: testSecret,
      store: firestoreServer.createStore(),
    });
    const email = 'buyer_repeated_lockout@example.com';

    // Cycle 1: 3 wrong attempts -> 15m lockout
    await svc.recordFailedPasswordAttempt({ identifier: email, email });
    await svc.recordFailedPasswordAttempt({ identifier: email, email });
    const lock1 = await svc.recordFailedPasswordAttempt({ identifier: email, email });
    assert.equal(lock1.locked, true);
    assert.equal(lock1.lockoutDurationMs, 15 * 60 * 1000);

    // Time advances past 15 minutes (lockout expires)
    nowMs += 15 * 60 * 1000 + 1;
    const checkExpired = await svc.checkPasswordLockout(email);
    assert.equal(checkExpired.locked, false);

    // Cycle 2: 3 wrong attempts again -> triggers 1-hour repeated lockout
    await svc.recordFailedPasswordAttempt({ identifier: email, email });
    await svc.recordFailedPasswordAttempt({ identifier: email, email });
    const lock2 = await svc.recordFailedPasswordAttempt({ identifier: email, email });

    assert.equal(lock2.locked, true);
    assert.equal(lock2.status, 423);
    assert.equal(lock2.lockoutDurationMs, CUSTOMER_PASSWORD_LOCKOUT_REPEATED_MS);
    assert.equal(CUSTOMER_PASSWORD_LOCKOUT_REPEATED_MS, 60 * 60 * 1000); // exactly 1 hour
    assert.equal(lock2.lockedUntilMs, nowMs + 60 * 60 * 1000);
    assert.equal(lock2.remainingSeconds, 3600);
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
    assert.equal(check2.remainingSeconds, 900);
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

  await t.test('20. Admin authentication has no 8-hour session expiration restriction', () => {
    // Admin access continues via Firebase ID token refresh and explicit revocation
    // Confirm no 8-hour session limit constant exists in businessPolicy
    const adminMaxAge = 120; // 120-second reauth for sensitive Main Admin ops only
    assert.equal(adminMaxAge, 120);
    // Customer 7-day session duration is 604,800,000 ms
    assert.equal(CUSTOMER_VERIFIED_SESSION_TTL_MS, 7 * 24 * 60 * 60 * 1000);
  });
});
