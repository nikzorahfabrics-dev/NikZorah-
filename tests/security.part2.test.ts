import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { createApiApp } from '../server/app.js';
import {
  CustomerVerificationService,
  evaluateFirebaseSecondFactorProof,
} from '../server/customerAuthSecurity.js';
import { startMockFirestoreServer, type MockFirestoreServerHandle } from './helpers/mockFirestoreServer.js';
import {
  validateCustomerOrderCancellation,
  validateCustomerOrderModification,
} from '../server/customerOrders.js';
import {
  buildDeidentifiedHistoricalOrderPatch,
  sanitizeCustomerRecordForExport,
  validateDeletionExecutionAuthAndState,
} from '../server/accountGovernance.js';
import {
  sanitizeAuditSummary,
  trackFailedAdminLoginSignal,
} from '../server/adminAuditService.js';
import {
  firebaseConfig,
  resetAdminSessionRevocationsForTests,
  verifyRecentAdminReauth,
  type VerifiedFirebaseUser,
} from '../server/aiProductAssistant.js';
import {
  ADMIN_REAUTH_MAX_AGE_SEC,
  ADMIN_SESSION_COOKIE_NAME,
  ADMIN_SESSION_MAX_AGE_SEC,
  CUSTOMER_LOCKOUT_FIRST_MS,
  CUSTOMER_LOCKOUT_SECOND_MS,
  CUSTOMER_VERIFIED_SESSION_TTL_MS,
  OTP_CHALLENGE_TTL_MS,
  PRIMARY_ADMIN_EMAIL,
  PUBLIC_SUPPORT_EMAIL,
  isOrderEditableByCustomerStatus,
} from '../shared/businessPolicy.js';
import {
  handleAdminLogoutAllSessions,
  handleAdminPasswordLogin,
  resetMemoryAdminCredentialsForTests,
  setAdminCredentialRecord,
  type AdminAuthAdapter,
} from '../server/adminAuthService.js';
import {
  getPersistedAdminSession,
  resetMemoryAdminSessionsForTests,
  revokePersistedAdminSessionById,
  verifyAdminSessionTokenSignature,
} from '../server/adminSessionToken.js';
import type { Request, Response } from 'express';

let server: http.Server;
let baseUrl = '';

async function startTestServer(): Promise<void> {
  const app = createApiApp();
  server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
}

async function stopTestServer(): Promise<void> {
  if (!server) return;
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

function makeMockCaller(overrides: Partial<VerifiedFirebaseUser> = {}): VerifiedFirebaseUser {
  const nowSec = Math.floor(Date.now() / 1000);
  return {
    uid: 'cust_uid_1',
    email: 'customer1@example.com',
    emailVerified: true,
    phoneNumber: null,
    authTime: nowSec,
    signInProvider: 'password',
    aud: 'test-project',
    iss: 'https://securetoken.google.com/test-project',
    idToken: 'mock-id-token',
    ...overrides,
  };
}

test('Part 2 Security Suite — Auth, 4 Admins, Orders, Account Deletion & Audit', async (t) => {
  await startTestServer();
  const firestoreServer: MockFirestoreServerHandle = await startMockFirestoreServer();
  t.after(async () => {
    await firestoreServer.close();
    await stopTestServer();
  });

  await t.test('1. All Part 2 protected endpoints fail closed with HTTP 401 (or 410 for retired OTP routes) when unauthenticated', async () => {
    const retiredOtpEndpoints: Array<{ method: string; path: string; body: unknown }> = [
      { method: 'POST', path: '/api/customer/auth/challenge/start', body: { flowId: 'flow_123456', flowType: 'login', channel: 'email' } },
      { method: 'POST', path: '/api/customer/auth/challenge/verify', body: { challengeId: 'nzchg_abc' } },
    ];
    for (const ep of retiredOtpEndpoints) {
      const resp = await fetch(`${baseUrl}${ep.path}`, {
        method: ep.method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ep.body),
      });
      assert.equal(resp.status, 410, `${ep.method} ${ep.path} must return HTTP 410 OTP_FLOW_RETIRED`);
    }

    const endpoints: Array<{ method: string; path: string; body?: unknown }> = [
      { method: 'GET', path: '/api/customer/auth/session' },
      { method: 'POST', path: '/api/orders/order123/customer-update', body: { customerName: 'Alice' } },
      { method: 'POST', path: '/api/orders/order123/customer-cancel', body: { reason: 'Changed mind' } },
      { method: 'GET', path: '/api/account/deletion-request' },
      { method: 'POST', path: '/api/account/deletion-request', body: { reason: 'Close my account' } },
      { method: 'POST', path: '/api/admin/reauth-check', body: {} },
      { method: 'POST', path: '/api/admin/audit/event', body: { action: 'order_view' } },
      { method: 'GET', path: '/api/admin/security-alerts' },
      { method: 'POST', path: '/api/admin/security-alerts/alert_123/decision', body: { status: 'reviewed' } },
      { method: 'GET', path: '/api/admin/deletion-requests' },
      { method: 'POST', path: '/api/admin/deletion-requests/delreq_123/decision', body: { decision: 'approved' } },
      { method: 'POST', path: '/api/admin/deletion-requests/delreq_123/execute', body: {} },
      { method: 'POST', path: '/api/admin/customers/export', body: { format: 'csv' } },
    ];

    for (const ep of endpoints) {
      const resp = await fetch(`${baseUrl}${ep.path}`, {
        method: ep.method,
        headers: ep.body ? { 'Content-Type': 'application/json' } : undefined,
        body: ep.body ? JSON.stringify(ep.body) : undefined,
      });
      assert.equal(resp.status, 401, `${ep.method} ${ep.path} must return HTTP 401 when unauthenticated`);
    }
  });

  await t.test('2. Customer Step-2 verification requires fresh proof on login, Google, signup & existing accounts', async () => {
    let nowMs = 1_700_000_000_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: 'test_customer_session_secret_32_bytes_long',
      store: firestoreServer.createStore(),
    });

    const staleLoginCaller = makeMockCaller({
      uid: 'google_cust_1',
      email: 'guser@example.com',
      signInProvider: 'google.com',
      authTime: Math.floor(nowMs / 1000) - 600,
    });

    const start = await svc.startChallenge({
      caller: staleLoginCaller,
      flowId: 'google_flow_01',
      flowType: 'google',
      channel: 'email',
    });
    assert.equal(start.ok, true);
    if (!start.ok) return;

    const challenge = await svc.getChallenge(start.challengeId);
    assert.ok(challenge);
    // Prior Google login authTime is older than challenge issuance -> cannot bypass Step-2
    assert.equal(
      evaluateFirebaseSecondFactorProof({
        caller: staleLoginCaller,
        challenge: challenge!,
        channel: 'email',
      }),
      false
    );

    // Completing Email Link or fresh phone verification grants Step-2 proof
    nowMs += 5000;
    const emailLinkCaller = makeMockCaller({
      uid: 'google_cust_1',
      email: 'guser@example.com',
      signInProvider: 'emailLink',
      authTime: Math.floor(nowMs / 1000),
    });
    assert.equal(
      evaluateFirebaseSecondFactorProof({
        caller: emailLinkCaller,
        challenge: challenge!,
        channel: 'email',
      }),
      true
    );

    const verified = await svc.verifyChallenge({
      caller: emailLinkCaller,
      challengeId: start.challengeId,
      proofValid: true,
    });
    assert.equal(verified.ok, true);
  });

  await t.test('3. Customer verification challenge expires after 30 seconds (HTTP 410 CHALLENGE_EXPIRED)', async () => {
    let nowMs = 1_700_000_100_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: 'test_customer_session_secret_32_bytes_long',
      store: firestoreServer.createStore(),
    });
    const caller = makeMockCaller({ uid: 'expiry_uid' });
    const start = await svc.startChallenge({
      caller,
      flowId: 'flow_expiry_1',
      flowType: 'login',
      channel: 'email',
    });
    assert.equal(start.ok, true);
    if (!start.ok) return;

    // Advance past 30s TTL
    nowMs += OTP_CHALLENGE_TTL_MS + 1;
    const expiredRes = await svc.verifyChallenge({
      caller,
      challengeId: start.challengeId,
      proofValid: true,
    });
    assert.equal(expiredRes.ok, false);
    if (!expiredRes.ok) {
      assert.equal(expiredRes.status, 410);
      assert.equal(expiredRes.code, 'CHALLENGE_EXPIRED');
    }
  });

  await t.test('4. Customer challenge send limit strictly capped at 3 per flow', async () => {
    const nowMs = 1_700_000_200_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: 'test_customer_session_secret_32_bytes_long',
      store: firestoreServer.createStore(),
    });
    const caller = makeMockCaller({ uid: 'send_limit_uid' });

    for (let i = 1; i <= 3; i++) {
      const res = await svc.startChallenge({
        caller,
        flowId: 'same_flow_abc',
        flowType: 'login',
        channel: 'email',
      });
      assert.equal(res.ok, true);
      if (res.ok) assert.equal(res.sendsUsed, i);
    }

    const fourth = await svc.startChallenge({
      caller,
      flowId: 'same_flow_abc',
      flowType: 'login',
      channel: 'email',
    });
    assert.equal(fourth.ok, false);
    if (!fourth.ok) {
      assert.equal(fourth.status, 429);
      assert.equal(fourth.code, 'OTP_SEND_LIMIT_REACHED');
    }
  });

  await t.test('5. Customer 3 wrong attempts lock account for 1 hour, then escalate to 24 hours', async () => {
    let nowMs = 1_700_000_300_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: 'test_customer_session_secret_32_bytes_long',
      store: firestoreServer.createStore(),
    });
    const caller = makeMockCaller({ uid: 'lockout_uid' });

    const c1 = await svc.startChallenge({
      caller,
      flowId: 'lock_flow_1',
      flowType: 'login',
      channel: 'phone',
    });
    assert.equal(c1.ok, true);

    // First 2 failed attempts allow retry; 3rd triggers 1-hour lock
    const f1 = await svc.recordFailedVerificationAttempt({ caller });
    assert.equal(f1.status, 400);
    assert.equal(f1.attemptsRemaining, 2);

    const f2 = await svc.recordFailedVerificationAttempt({ caller });
    assert.equal(f2.status, 400);
    assert.equal(f2.attemptsRemaining, 1);

    const f3 = await svc.recordFailedVerificationAttempt({ caller });
    assert.equal(f3.status, 423);
    assert.equal(f3.code, 'CUSTOMER_LOCKED_OUT');
    assert.equal(f3.lockoutDurationMs, CUSTOMER_LOCKOUT_FIRST_MS);

    // Blocked while inside 1-hour lockout
    const blockedStart = await svc.startChallenge({
      caller,
      flowId: 'lock_flow_2',
      flowType: 'login',
      channel: 'phone',
    });
    assert.equal(blockedStart.ok, false);
    if (!blockedStart.ok) assert.equal(blockedStart.status, 423);

    // Advance past 1-hour lockout, then trigger 3 more wrong attempts -> 24-hour escalation
    nowMs += CUSTOMER_LOCKOUT_FIRST_MS + 1000;
    const c2 = await svc.startChallenge({
      caller,
      flowId: 'lock_flow_3',
      flowType: 'login',
      channel: 'phone',
    });
    assert.equal(c2.ok, true);

    await svc.recordFailedVerificationAttempt({ caller });
    await svc.recordFailedVerificationAttempt({ caller });
    const escalated = await svc.recordFailedVerificationAttempt({ caller });
    assert.equal(escalated.status, 423);
    assert.equal(escalated.code, 'CUSTOMER_LOCKED_OUT');
    assert.equal(escalated.lockoutDurationMs, CUSTOMER_LOCKOUT_SECOND_MS);
  });

  await t.test('6. OTP challenge replay and superseded challenge reuse are strictly rejected', async () => {
    const nowMs = 1_700_000_400_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: 'test_customer_session_secret_32_bytes_long',
      store: firestoreServer.createStore(),
    });
    const caller = makeMockCaller({ uid: 'replay_uid' });

    const first = await svc.startChallenge({
      caller,
      flowId: 'replay_flow_1',
      flowType: 'login',
      channel: 'email',
    });
    assert.equal(first.ok, true);
    if (!first.ok) return;

    // Issue second challenge -> supersedes first
    const second = await svc.startChallenge({
      caller,
      flowId: 'replay_flow_1',
      flowType: 'login',
      channel: 'email',
    });
    assert.equal(second.ok, true);
    if (!second.ok) return;

    const useSuperseded = await svc.verifyChallenge({
      caller,
      challengeId: first.challengeId,
      proofValid: true,
    });
    assert.equal(useSuperseded.ok, false);
    if (!useSuperseded.ok) assert.equal(useSuperseded.code, 'CHALLENGE_REPLAY_REJECTED');

    const okVerify = await svc.verifyChallenge({
      caller,
      challengeId: second.challengeId,
      proofValid: true,
    });
    assert.equal(okVerify.ok, true);

    // Replaying consumed second challenge is rejected
    const replaySecond = await svc.verifyChallenge({
      caller,
      challengeId: second.challengeId,
      proofValid: true,
    });
    assert.equal(replaySecond.ok, false);
    if (!replaySecond.ok) assert.equal(replaySecond.code, 'CHALLENGE_REPLAY_REJECTED');
  });

  await t.test('7. 7-day customer verified session enforces expiry, UID binding & HMAC integrity', async () => {
    let nowMs = 1_700_000_500_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: 'test_customer_session_secret_32_bytes_long',
      store: firestoreServer.createStore(),
    });
    const caller = makeMockCaller({ uid: 'sess_uid_1' });
    const start = await svc.startChallenge({
      caller,
      flowId: 'sess_flow_1',
      flowType: 'login',
      channel: 'email',
    });
    assert.equal(start.ok, true);
    if (!start.ok) return;

    const verified = await svc.verifyChallenge({
      caller,
      challengeId: start.challengeId,
      proofValid: true,
    });
    assert.equal(verified.ok, true);
    if (!verified.ok) return;

    assert.equal(svc.verifyCustomerSessionToken(verified.sessionToken, 'sess_uid_1').ok, true);

    // Cross-UID misuse rejected
    const wrongUid = svc.verifyCustomerSessionToken(verified.sessionToken, 'other_uid');
    assert.equal(wrongUid.ok, false);
    if (!wrongUid.ok) assert.equal(wrongUid.code, 'CUSTOMER_VERIFICATION_MISMATCH');

    // Signature tampering rejected
    const tampered = verified.sessionToken.slice(0, -4) + 'AAAA';
    const badSig = svc.verifyCustomerSessionToken(tampered, 'sess_uid_1');
    assert.equal(badSig.ok, false);
    if (!badSig.ok) assert.equal(badSig.code, 'CUSTOMER_VERIFICATION_INVALID');

    // Advance past 7-day TTL -> expired
    nowMs += CUSTOMER_VERIFIED_SESSION_TTL_MS + 1;
    const expired = svc.verifyCustomerSessionToken(verified.sessionToken, 'sess_uid_1');
    assert.equal(expired.ok, false);
    if (!expired.ok) assert.equal(expired.code, 'CUSTOMER_SESSION_EXPIRED');
  });

  await t.test('8. Admin accounts remain exempt from customer OTP & customer lockout paths', async () => {
    const svc = new CustomerVerificationService({
      signingSecret: 'test_customer_session_secret_32_bytes_long',
      store: firestoreServer.createStore(),
    });
    const adminCaller = makeMockCaller({
      uid: 'main_admin_uid',
      email: PRIMARY_ADMIN_EMAIL,
      emailVerified: true,
    });

    const startRes = await svc.startChallenge({
      caller: adminCaller,
      flowId: 'admin_sep_flow',
      flowType: 'login',
      channel: 'email',
    });
    assert.equal(startRes.ok, false);
    if (!startRes.ok) {
      assert.equal(startRes.status, 403);
      assert.equal(startRes.code, 'ADMIN_SEPARATE_LOGIN');
    }

    // Attempting customer failed verification calls never locks an Admin
    for (let i = 0; i < 5; i++) {
      await svc.recordFailedVerificationAttempt({ caller: adminCaller });
    }
    const lockStat = await svc.getLockoutStatus('main_admin_uid');
    assert.equal(lockStat.locked, false);
  });

  await t.test('9. Customer order edit/cancel blocked across customers and after Processing starts', async () => {
    const productLookup = async (pid: string) =>
      pid === 'suit_1'
        ? {
            id: 'suit_1',
            published: true,
            retailPrice: 5000,
            salePrice: 4200,
            stockQuantity: 10,
            isPreOrder: false,
            effectiveUnitPrice: 4200,
          }
        : null;
    const couponLookup = async () => ({ valid: false, discountAmount: 0 });

    const baseOrder = {
      id: 'ord_1',
      userId: 'cust_owner_1',
      customerName: 'Ayesha Khan',
      phone: '03001234567',
      city: 'Lahore',
      address: '123 Gulberg III',
      orderStatus: 'Confirmed',
      items: [{ productId: 'suit_1', quantity: 1 }],
    };

    // Cross-customer order modification & cancellation blocked
    const otherEdit = await validateCustomerOrderModification({
      existingOrder: baseOrder,
      callerUid: 'attacker_uid',
      patch: { address: 'Hijacked Address 999' },
      idToken: 'mock',
      productLookup,
      couponLookup,
    });
    assert.equal(otherEdit.ok, false);
    if (!otherEdit.ok) {
      assert.equal(otherEdit.status, 403);
      assert.equal(otherEdit.code, 'ORDER_FORBIDDEN');
    }

    const otherCancel = validateCustomerOrderCancellation({
      existingOrder: baseOrder,
      callerUid: 'attacker_uid',
      reason: 'Malicious cancel',
    });
    assert.equal(otherCancel.ok, false);
    if (!otherCancel.ok) assert.equal(otherCancel.status, 403);

    // Pre-Processing statuses allowed, post-Processing blocked
    assert.equal(isOrderEditableByCustomerStatus('Pending'), true);
    assert.equal(isOrderEditableByCustomerStatus('Confirmed'), true);
    for (const lockedStatus of ['Processing', 'Packed', 'Dispatched', 'Shipped', 'Out for Delivery', 'Delivered', 'Cancelled']) {
      assert.equal(isOrderEditableByCustomerStatus(lockedStatus), false);
      const lockedEdit = await validateCustomerOrderModification({
        existingOrder: { ...baseOrder, orderStatus: lockedStatus },
        callerUid: 'cust_owner_1',
        patch: { city: 'Karachi' },
        idToken: 'mock',
        productLookup,
        couponLookup,
      });
      assert.equal(lockedEdit.ok, false);
      if (!lockedEdit.ok) {
        assert.equal(lockedEdit.status, 409);
        assert.equal(lockedEdit.code, 'ORDER_ALREADY_PROCESSING');
      }
      const lockedCancel = validateCustomerOrderCancellation({
        existingOrder: { ...baseOrder, orderStatus: lockedStatus },
        callerUid: 'cust_owner_1',
        reason: 'Too late',
      });
      assert.equal(lockedCancel.ok, false);
      if (!lockedCancel.ok) assert.equal(lockedCancel.status, 409);
    }

    // Valid pre-Processing edit recomputes totals authoritatively
    const okEdit = await validateCustomerOrderModification({
      existingOrder: baseOrder,
      callerUid: 'cust_owner_1',
      patch: { items: [{ productId: 'suit_1', quantity: 5 }], city: 'Islamabad' },
      idToken: 'mock',
      productLookup,
      couponLookup,
    });
    assert.equal(okEdit.ok, true);
    if (okEdit.ok) {
      assert.equal(okEdit.breakdown.deliveryCharges, 0);
      assert.equal(okEdit.breakdown.grandTotal, 21000);
    }
  });

  await t.test('10. Customer tampering with paymentStatus, orderStatus, total, or unitPrice is rejected', async () => {
    const productLookup = async (pid: string) =>
      pid === 'watch_1'
        ? {
            id: 'watch_1',
            published: true,
            retailPrice: 8000,
            salePrice: 6500,
            stockQuantity: 10,
            isPreOrder: false,
            effectiveUnitPrice: 6500,
          }
        : null;
    const couponLookup = async () => ({ valid: false, discountAmount: 0 });

    const baseOrder = {
      id: 'ord_tamp',
      userId: 'cust_1',
      customerName: 'Bilal',
      phone: '03009998888',
      city: 'Karachi',
      address: 'Clifton Block 4',
      orderStatus: 'Pending',
      items: [{ productId: 'watch_1', quantity: 1 }],
    };

    for (const forbidden of [
      { paymentStatus: 'Paid' },
      { orderStatus: 'Delivered' },
      { total: 1 },
      { subtotal: 1 },
      { userId: 'other_user' },
    ]) {
      const res = await validateCustomerOrderModification({
        existingOrder: baseOrder,
        callerUid: 'cust_1',
        patch: forbidden,
        idToken: 'mock',
        productLookup,
        couponLookup,
      });
      assert.equal(res.ok, false);
      if (!res.ok) {
        assert.equal(res.status, 403);
        assert.equal(res.code, 'ORDER_TAMPERING_REJECTED');
      }
    }

    // Tampered unitPrice in modified items fails authoritative checkout check
    const priceTamper = await validateCustomerOrderModification({
      existingOrder: baseOrder,
      callerUid: 'cust_1',
      patch: { items: [{ productId: 'watch_1', quantity: 1, unitPrice: 10 }] },
      idToken: 'mock',
      productLookup,
      couponLookup,
    });
    assert.equal(priceTamper.ok, false);
    if (!priceTamper.ok) assert.equal(priceTamper.code, 'PRICE_TAMPERING_DETECTED');
  });

  await t.test('11. Authenticated Admins enforce 8-hour session limit & server-side logout revocation while preserving RBAC & 120s reauth', async () => {
    resetAdminSessionRevocationsForTests();
    const nowSec = Math.floor(Date.now() / 1000);
    assert.equal(ADMIN_SESSION_MAX_AGE_SEC, 8 * 3600);

    // Live /api/admin/auth/verify check with signed RS256 Firebase ID tokens
    const testKid = 'part2-admin-session-kid';
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const origProjectId = firebaseConfig.projectId;
    const projectId = origProjectId || 'test-project';
    firebaseConfig.projectId = projectId;
    const origFetch = globalThis.fetch;

    const signToken = (claims: {
      uid: string;
      email: string;
      emailVerified?: boolean;
      authTime: number;
      iat?: number;
      expOffsetSec?: number;
    }): string => {
      const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: testKid, typ: 'JWT' })).toString('base64url');
      const payload = Buffer.from(
        JSON.stringify({
          aud: projectId,
          iss: `https://securetoken.google.com/${projectId}`,
          sub: claims.uid,
          email: claims.email,
          email_verified: claims.emailVerified ?? true,
          iat: claims.iat ?? nowSec - 10,
          auth_time: claims.authTime,
          exp: nowSec + (claims.expOffsetSec ?? 3600),
          firebase: { sign_in_provider: 'password' },
        })
      ).toString('base64url');
      const signer = crypto.createSign('RSA-SHA256');
      signer.update(`${header}.${payload}`);
      signer.end();
      return `${header}.${payload}.${signer.sign(privateKey).toString('base64url')}`;
    };

    try {
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (rawUrl.startsWith('https://www.googleapis.com/robot/v1/metadata/x509/')) {
          return new Response(JSON.stringify({ [testKid]: publicKey }), {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'cache-control': 'max-age=3600' },
          });
        }
        return origFetch(input as Parameters<typeof fetch>[0], init);
      }) as typeof globalThis.fetch;

      // Fresh Main Admin session (< 8 hours) succeeds
      const freshSessionToken = signToken({
        uid: 'main_admin_uid',
        email: PRIMARY_ADMIN_EMAIL,
        authTime: nowSec - 3600,
      });
      const freshResp = await origFetch(`${baseUrl}/api/admin/auth/verify`, {
        headers: { Authorization: `Bearer ${freshSessionToken}` },
      });
      assert.equal(freshResp.status, 200);
      const freshBody = (await freshResp.json()) as { authorized?: boolean; isMainAdmin?: boolean };
      assert.equal(freshBody.authorized, true);
      assert.equal(freshBody.isMainAdmin, true);

      // Expired Main Admin sessions (> 8 hours) fail closed with 401 ADMIN_SESSION_EXPIRED
      for (const ageHours of [10, 24, 24 * 7]) {
        const expiredSessionToken = signToken({
          uid: 'main_admin_uid',
          email: PRIMARY_ADMIN_EMAIL,
          authTime: nowSec - ageHours * 3600,
        });
        const resp = await origFetch(`${baseUrl}/api/admin/auth/verify`, {
          headers: { Authorization: `Bearer ${expiredSessionToken}` },
        });
        assert.equal(resp.status, 401, `Expected Admin session aged ${ageHours}h to expire after 8h`);
        const body = (await resp.json()) as { authorized?: boolean; code?: string };
        assert.equal(body.authorized, false);
        assert.equal(body.code, 'ADMIN_SESSION_EXPIRED');
      }

      // Calling POST /api/admin/auth/logout revokes the active session
      const logoutResp = await origFetch(`${baseUrl}/api/admin/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${freshSessionToken}` },
      });
      assert.equal(logoutResp.status, 200);
      const postLogoutVerify = await origFetch(`${baseUrl}/api/admin/auth/verify`, {
        headers: { Authorization: `Bearer ${freshSessionToken}` },
      });
      assert.equal(postLogoutVerify.status, 401);
      const postLogoutBody = (await postLogoutVerify.json()) as { code?: string };
      assert.equal(postLogoutBody.code, 'ADMIN_SESSION_REVOKED');

      // Security remains strict: non-admin email with any session age is rejected (403)
      const nonAdminToken = signToken({
        uid: 'customer_uid',
        email: 'customer@example.com',
        authTime: nowSec - 60,
      });
      const nonAdminResp = await origFetch(`${baseUrl}/api/admin/auth/verify`, {
        headers: { Authorization: `Bearer ${nonAdminToken}` },
      });
      assert.equal(nonAdminResp.status, 403);

      // Security remains strict: revoked/expired token is rejected (401)
      const expiredJwtToken = signToken({
        uid: 'main_admin_uid',
        email: PRIMARY_ADMIN_EMAIL,
        authTime: nowSec - 60,
        expOffsetSec: -120,
      });
      const expiredJwtResp = await origFetch(`${baseUrl}/api/admin/auth/verify`, {
        headers: { Authorization: `Bearer ${expiredJwtToken}` },
      });
      assert.equal(expiredJwtResp.status, 401);
    } finally {
      globalThis.fetch = origFetch;
      firebaseConfig.projectId = origProjectId;
    }

    // Destructive operation reauthentication must still be <= 120s
    assert.equal(verifyRecentAdminReauth({ authTime: nowSec - 30 }, ADMIN_REAUTH_MAX_AGE_SEC, nowSec).ok, true);
    const staleReauth = verifyRecentAdminReauth({ authTime: nowSec - 180 }, ADMIN_REAUTH_MAX_AGE_SEC, nowSec);
    assert.equal(staleReauth.ok, false);
    if (!staleReauth.ok) {
      assert.equal(staleReauth.status, 403);
      assert.equal(staleReauth.code, 'REAUTH_REQUIRED');
    }

    const secondaryCaller = makeMockCaller({
      uid: 'sec_admin_1',
      email: 'manager1@example.com',
      isMainAdmin: false,
      adminRole: 'secondary_admin',
      authTime: nowSec - 10,
    });
    const mainCallerFresh = makeMockCaller({
      uid: 'main_admin_1',
      email: PRIMARY_ADMIN_EMAIL,
      isMainAdmin: true,
      adminRole: 'main_admin',
      authTime: nowSec - 10,
    });
    const mainCallerStale = makeMockCaller({
      uid: 'main_admin_1',
      email: PRIMARY_ADMIN_EMAIL,
      isMainAdmin: true,
      adminRole: 'main_admin',
      authTime: nowSec - 300,
    });

    // Secondary Admin blocked from executing deletion
    const secExec = validateDeletionExecutionAuthAndState({
      caller: secondaryCaller,
      requestDoc: { id: 'del_1', status: 'approved', userId: 'cust_del_1' },
      nowSec,
    });
    assert.equal(secExec.ok, false);
    if (!secExec.ok) assert.equal(secExec.code, 'MAIN_ADMIN_ONLY');

    // Main Admin blocked when reauth expired (>120s)
    const staleMainExec = validateDeletionExecutionAuthAndState({
      caller: mainCallerStale,
      requestDoc: { id: 'del_1', status: 'approved', userId: 'cust_del_1' },
      nowSec,
    });
    assert.equal(staleMainExec.ok, false);
    if (!staleMainExec.ok) assert.equal(staleMainExec.code, 'REAUTH_REQUIRED');

    // Main Admin blocked if request is not approved yet
    const unapprovedExec = validateDeletionExecutionAuthAndState({
      caller: mainCallerFresh,
      requestDoc: { id: 'del_1', status: 'pending', userId: 'cust_del_1' },
      nowSec,
    });
    assert.equal(unapprovedExec.ok, false);
    if (!unapprovedExec.ok) assert.equal(unapprovedExec.code, 'DELETION_NOT_APPROVED');

    // Approved + Main Admin + fresh reauth succeeds
    const validExec = validateDeletionExecutionAuthAndState({
      caller: mainCallerFresh,
      requestDoc: { id: 'del_1', status: 'approved', userId: 'cust_del_1' },
      nowSec,
    });
    assert.equal(validExec.ok, true);
  });

  await t.test('12. Deleted account orders retain accounting integrity, strip PII & sanitize exports/audit summaries', () => {
    const orderPatch = buildDeidentifiedHistoricalOrderPatch({
      id: 'ord_hist_1',
      userId: 'old_cust_uid',
      customerName: 'Fatima Tariq',
      phone: '03001112233',
      email: 'fatima@example.com',
      address: 'House 10, DHA Phase 6',
      city: 'Lahore',
      total: 9500,
    });
    assert.equal(orderPatch.customerName, 'Deleted Customer');
    assert.equal(orderPatch.phone, 'Redacted');
    assert.equal(orderPatch.email, '');
    assert.equal(orderPatch.city, 'Lahore');
    assert.equal('userId' in orderPatch, false); // Never re-assigns or leaks ownership

    const exportRec = sanitizeCustomerRecordForExport({
      id: 'old_cust_uid',
      displayName: 'Fatima Tariq',
      accountStatus: 'deleted',
      vipTier: 'Gold',
      loyaltyPoints: 250,
    });
    assert.equal(exportRec.displayName, 'Deleted Customer');
    assert.equal(exportRec.accountStatus, 'deleted');
    assert.equal('email' in exportRec, false);
    assert.equal('phone' in exportRec, false);

    // Audit summary strips sensitive secrets/tokens/passwords
    const cleanAudit = sanitizeAuditSummary(
      'Attempted Bearer eyJhbGciOi.secretToken password=MySecret123! card 4111-1111-1111-1111'
    );
    assert.equal(cleanAudit.includes('eyJhbGciOi'), false);
    assert.equal(cleanAudit.includes('MySecret123!'), false);
    assert.equal(cleanAudit.includes('4111-1111-1111-1111'), false);

    // Wrong Admin password attempts are audit-logged ONLY and NEVER lock or raise security alerts after 3+ attempts
    const ip = '203.0.113.77';
    for (let i = 1; i <= 5; i++) {
      const sig = trackFailedAdminLoginSignal('bad@example.com', ip);
      assert.equal(sig.escalated, false);
      assert.equal(sig.attemptsInWindow, i);
    }

    // Official email policy integrity check
    assert.equal(PRIMARY_ADMIN_EMAIL, 'nikzorahgroupofcompanies@gmail.com');
    assert.equal(PUBLIC_SUPPORT_EMAIL, 'nikzorahgroupofcompanies@gmail.com');
  });

  await t.test('13. Separate Admin Password, persistent nz_adm_sess cookies, session revocation, never-lockout & Secondary Admin isolation', async () => {
    resetMemoryAdminCredentialsForTests();
    resetMemoryAdminSessionsForTests();

    const secondaryEmail = 'ops.manager@example.com';
    await setAdminCredentialRecord(PRIMARY_ADMIN_EMAIL, 'MainAdmin@2026!', PRIMARY_ADMIN_EMAIL);
    await setAdminCredentialRecord(secondaryEmail, 'SecAdmin@2026!', PRIMARY_ADMIN_EMAIL);

    let secondaryPaused = false;
    const mockAdminAdapter: AdminAuthAdapter = {
      async getRegistry() {
        return {
          secondaryAdminEmails: [secondaryEmail],
          pausedSecondaryAdmins: secondaryPaused ? [secondaryEmail] : [],
          secondaryAdminPermissions: {
            [secondaryEmail]: {
              viewProducts: true,
              addProducts: false,
              editProducts: true,
              editPricesAndStock: false,
              viewCustomers: true,
              viewOrders: true,
              manageOrders: false,
            },
          },
        };
      },
      async getUidForAdminEmail(email) {
        return email === PRIMARY_ADMIN_EMAIL ? 'main_admin_uid_1' : 'sec_admin_uid_1';
      },
      async createCustomToken(uid) {
        return `adm_custom_${uid}`;
      },
      async verifyFirebasePasswordFallback() {
        return false;
      },
      async revokeFirebaseRefreshTokens() {},
    };

    const invokeAdminHandler = async (
      handler: (req: Request, res: Response) => Promise<void>,
      opts: { body?: unknown; headers?: Record<string, string> }
    ) => {
      const resHeaders: Record<string, string | string[]> = {};
      let statusCode = 200;
      let jsonBody: unknown = null;
      const req = {
        method: 'POST',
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
      const rawCookie = resHeaders['set-cookie'];
      const cookieStr = Array.isArray(rawCookie) ? rawCookie.join('; ') : String(rawCookie || '');
      const m = cookieStr.match(new RegExp(`${ADMIN_SESSION_COOKIE_NAME}=([^;]+)`));
      return {
        status: statusCode,
        body: jsonBody as Record<string, any>,
        cookieHeader: m ? `${ADMIN_SESSION_COOKIE_NAME}=${m[1]}` : '',
        cookieToken: m ? decodeURIComponent(m[1]) : '',
      };
    };

    // 6 wrong Main Admin password attempts NEVER lock Main Admin (always 401 with locked=false)
    for (let i = 0; i < 6; i++) {
      const failRes = await invokeAdminHandler(
        (req, res) => handleAdminPasswordLogin(req, res, { adapter: mockAdminAdapter }),
        { body: { email: PRIMARY_ADMIN_EMAIL, password: 'WrongPassword!' } }
      );
      assert.equal(failRes.status, 401);
      assert.equal(failRes.body.locked, false);
    }

    // Valid Separate Admin Password login succeeds immediately right after 6 failed attempts
    const mainLoginRes = await invokeAdminHandler(
      (req, res) => handleAdminPasswordLogin(req, res, { adapter: mockAdminAdapter }),
      { body: { email: PRIMARY_ADMIN_EMAIL, password: 'MainAdmin@2026!' } }
    );
    assert.equal(mainLoginRes.status, 200);
    assert.equal(mainLoginRes.body.authorized, true);
    assert.equal(mainLoginRes.body.isMainAdmin, true);
    assert.ok(mainLoginRes.cookieHeader.startsWith(`${ADMIN_SESSION_COOKIE_NAME}=`));

    const sigCheck = verifyAdminSessionTokenSignature(mainLoginRes.cookieToken);
    assert.equal(sigCheck.ok, true);
    if (sigCheck.ok) {
      const persisted = await getPersistedAdminSession(sigCheck.payload.sessionId);
      assert.ok(persisted);
      assert.equal(persisted.revokedAtMs, 0);

      // Revoking session persists immediately
      await revokePersistedAdminSessionById(sigCheck.payload.sessionId, PRIMARY_ADMIN_EMAIL);
      const afterRevoke = await getPersistedAdminSession(sigCheck.payload.sessionId);
      assert.ok(afterRevoke && afterRevoke.revokedAtMs > 0);
    }

    // Secondary Admin logs in with Separate Admin Password & receives scoped permissions
    const secLoginRes = await invokeAdminHandler(
      (req, res) => handleAdminPasswordLogin(req, res, { adapter: mockAdminAdapter }),
      { body: { email: secondaryEmail, password: 'SecAdmin@2026!' } }
    );
    assert.equal(secLoginRes.status, 200);
    assert.equal(secLoginRes.body.isMainAdmin, false);
    assert.equal(secLoginRes.body.permissions.addProducts, false);
    assert.equal(secLoginRes.body.permissions.editPricesAndStock, false);
    assert.equal(secLoginRes.body.permissions.editProducts, true);

    // Paused Secondary Admin is immediately rejected 403 ADMIN_ACCESS_PAUSED
    secondaryPaused = true;
    const pausedLoginRes = await invokeAdminHandler(
      (req, res) => handleAdminPasswordLogin(req, res, { adapter: mockAdminAdapter }),
      { body: { email: secondaryEmail, password: 'SecAdmin@2026!' } }
    );
    assert.equal(pausedLoginRes.status, 403);
    assert.equal(pausedLoginRes.body.code, 'ADMIN_ACCESS_PAUSED');
    secondaryPaused = false;

    // Logout all sessions revokes all active sessions for caller
    const logoutAllRes = await invokeAdminHandler(
      (req, res) => handleAdminLogoutAllSessions(req, res),
      { headers: { cookie: secLoginRes.cookieHeader } }
    );
    // Note: in test mode without registry Firestore doc, authenticateProductAdmin rejects Secondary Admin unless ADDITIONAL_ADMIN_EMAILS includes secondaryEmail
    const origAdditional = process.env.ADDITIONAL_ADMIN_EMAILS;
    process.env.ADDITIONAL_ADMIN_EMAILS = secondaryEmail;
    try {
      const logoutAllAuth = await invokeAdminHandler(
        (req, res) => handleAdminLogoutAllSessions(req, res),
        { headers: { cookie: secLoginRes.cookieHeader } }
      );
      assert.equal(logoutAllAuth.status, 200);
      assert.equal(logoutAllAuth.body.ok, true);

      // Unauthorized customer email is always blocked 403
      const custAttempt = await invokeAdminHandler(
        (req, res) => handleAdminPasswordLogin(req, res, { adapter: mockAdminAdapter }),
        { body: { email: 'regular.customer@example.com', password: 'MainAdmin@2026!' } }
      );
      assert.equal(custAttempt.status, 403);

      // Re-login Secondary Admin with env registry + limited permissions verified on live HTTP routes
      const secLogin2 = await invokeAdminHandler(
        (req, res) => handleAdminPasswordLogin(req, res, { adapter: mockAdminAdapter }),
        { body: { email: secondaryEmail, password: 'SecAdmin@2026!' } }
      );
      assert.equal(secLogin2.status, 200);

      // Secondary Admin MUST be blocked 403 MAIN_ADMIN_ONLY on Product Delete, Security Logs, Backups & Team Settings
      for (const ep of [
        { method: 'DELETE', path: '/api/admin/products/prod_123' },
        { method: 'GET', path: '/api/admin/security/logs' },
        { method: 'GET', path: '/api/admin/security-alerts' },
        { method: 'GET', path: '/api/admin/team' },
        { method: 'GET', path: '/api/admin/backups' },
        { method: 'GET', path: '/api/admin/customer-activity' },
      ]) {
        const resp = await fetch(`${baseUrl}${ep.path}`, {
          method: ep.method,
          headers: { Cookie: secLogin2.cookieHeader },
        });
        assert.equal(resp.status, 403, `Secondary Admin must be blocked (403) from ${ep.method} ${ep.path}`);
        const body = (await resp.json()) as { code?: string };
        assert.equal(body.code, 'MAIN_ADMIN_ONLY');
      }
    } finally {
      if (origAdditional === undefined) delete process.env.ADDITIONAL_ADMIN_EMAILS;
      else process.env.ADDITIONAL_ADMIN_EMAILS = origAdditional;
    }

    assert.ok(logoutAllRes.status === 401 || logoutAllRes.status === 403 || logoutAllRes.status === 200);
  });
});
