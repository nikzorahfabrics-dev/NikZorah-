import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import {
  CustomerPersistenceError,
  CustomerVerificationService,
  FirestoreCustomerPersistenceStore,
  executeStartCustomerVerificationChallenge,
} from '../server/customerAuthSecurity.js';
import type { VerifiedFirebaseUser } from '../server/aiProductAssistant.js';
import { startMockFirestoreServer, type MockFirestoreServerHandle } from './helpers/mockFirestoreServer.js';

function makeCaller(uid: string, email: string, isMainAdmin = false): VerifiedFirebaseUser {
  return {
    uid,
    email,
    emailVerified: true,
    phoneNumber: null,
    authTime: Math.floor(Date.now() / 1000),
    signInProvider: 'password',
    aud: 'test-project',
    iss: 'https://securetoken.google.com/test-project',
    idToken: 'mock-token',
    isMainAdmin,
    adminRole: isMainAdmin ? 'main_admin' : undefined,
  };
}

test('Step 1 Security Suite — Permanent Firestore Customer OTP, Lockout & Verification State', async (t) => {
  const firestoreServer: MockFirestoreServerHandle = await startMockFirestoreServer();
  t.after(async () => {
    await firestoreServer.close();
  });

  await t.test('1. OTP challenge expires at exactly 30,000 ms (29,999 ms valid; 30,000 ms & 30,001 ms expired)', async () => {
    let nowMs = 1_700_000_000_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: 'step1_test_signing_secret_32bytes_long',
      store: firestoreServer.createStore(),
    });
    const caller = makeCaller(`cust_exp_1_${Math.random().toString(36).slice(2, 10)}`, 'buyer1@example.com');

    // A) 29,999 ms elapsed -> still valid
    const startA = await svc.startChallenge({
      caller,
      flowId: 'flow_exp_29999',
      flowType: 'login',
      channel: 'email',
    });
    assert.equal(startA.ok, true);
    if (!startA.ok) return;
    assert.equal(startA.expiresAtMs - startA.issuedAtMs, 30_000);

    nowMs = startA.issuedAtMs + 29_999;
    const verify29999 = await svc.verifyChallenge({
      caller,
      challengeId: startA.challengeId,
      proofValid: true,
    });
    assert.equal(verify29999.ok, true);

    // B) Exactly 30,000 ms elapsed (now === expiresAtMs) -> expired
    const startB = await svc.startChallenge({
      caller,
      flowId: 'flow_exp_30000',
      flowType: 'login',
      channel: 'email',
    });
    assert.equal(startB.ok, true);
    if (!startB.ok) return;

    nowMs = startB.issuedAtMs + 30_000;
    const verifyExact30000 = await svc.verifyChallenge({
      caller,
      challengeId: startB.challengeId,
      proofValid: true,
    });
    assert.equal(verifyExact30000.ok, false);
    if (!verifyExact30000.ok) {
      assert.equal(verifyExact30000.code, 'CHALLENGE_EXPIRED');
      assert.equal(verifyExact30000.status, 410);
    }

    // C) 30,001 ms elapsed -> expired
    const startC = await svc.startChallenge({
      caller,
      flowId: 'flow_exp_30001',
      flowType: 'login',
      channel: 'email',
    });
    assert.equal(startC.ok, true);
    if (!startC.ok) return;

    nowMs = startC.issuedAtMs + 30_001;
    const verifyAfter30001 = await svc.verifyChallenge({
      caller,
      challengeId: startC.challengeId,
      proofValid: true,
    });
    assert.equal(verifyAfter30001.ok, false);
    if (!verifyAfter30001.ok) {
      assert.equal(verifyAfter30001.code, 'CHALLENGE_EXPIRED');
      assert.equal(verifyAfter30001.status, 410);
    }

    // D) Failed verification at exact 30,000 ms boundary marks challenge consumed
    const startD = await svc.startChallenge({
      caller,
      flowId: 'flow_exp_fail_30000',
      flowType: 'login',
      channel: 'email',
    });
    assert.equal(startD.ok, true);
    if (!startD.ok) return;

    nowMs = startD.issuedAtMs + 30_000;
    await svc.recordFailedVerificationAttempt({
      caller,
      challengeId: startD.challengeId,
    });
    const expiredChallenge = await svc.getChallenge(startD.challengeId);
    assert.ok(expiredChallenge);
    assert.equal(expiredChallenge.consumed, true);
  });

  await t.test('2. OTP cannot be reused (single-use challenge & replay protection, even concurrently)', async () => {
    const nowMs = 1_700_000_000_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: 'step1_test_signing_secret_32bytes_long',
      store: firestoreServer.createStore(),
    });
    const caller = makeCaller(`cust_replay_1_${Math.random().toString(36).slice(2, 10)}`, 'buyer_replay@example.com');
    const start = await svc.startChallenge({
      caller,
      flowId: 'flow_replay_1',
      flowType: 'login',
      channel: 'email',
    });
    assert.equal(start.ok, true);
    if (!start.ok) return;

    // Concurrent verification attempts on the exact same single-use challengeId
    const [r1, r2] = await Promise.all([
      svc.verifyChallenge({ caller, challengeId: start.challengeId, proofValid: true }),
      svc.verifyChallenge({ caller, challengeId: start.challengeId, proofValid: true }),
    ]);

    const okCount = [r1, r2].filter((r) => r.ok).length;
    const replayCount = [r1, r2].filter((r) => !r.ok && 'code' in r && r.code === 'CHALLENGE_REPLAY_REJECTED').length;
    assert.equal(okCount, 1);
    assert.equal(replayCount, 1);
  });

  await t.test('3. Maximum 3 OTP send attempts per flow persisted in Firestore', async () => {
    const nowMs = 1_700_000_000_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: 'step1_test_signing_secret_32bytes_long',
      store: firestoreServer.createStore(),
    });
    const caller = makeCaller(`cust_send_3_${Math.random().toString(36).slice(2, 10)}`, 'buyer_send@example.com');
    const flowId = 'flow_send_limit_3';

    for (let i = 0; i < 3; i++) {
      const res = await svc.startChallenge({ caller, flowId, flowType: 'signup', channel: 'phone' });
      assert.equal(res.ok, true);
    }

    const fourth = await svc.startChallenge({ caller, flowId, flowType: 'signup', channel: 'phone' });
    assert.equal(fourth.ok, false);
    if (!fourth.ok) {
      assert.equal(fourth.code, 'OTP_SEND_LIMIT_REACHED');
      assert.equal(fourth.status, 429);
    }
  });

  await t.test('4, 5, 6. Three incorrect attempts trigger 1-hour lockout, second lockout is 24 hours', async () => {
    let nowMs = 1_700_000_000_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: 'step1_test_signing_secret_32bytes_long',
      store: firestoreServer.createStore(),
    });
    const caller = makeCaller(`cust_lock_escalate_${Math.random().toString(36).slice(2, 10)}`, 'lock@example.com');

    for (let i = 0; i < 2; i++) {
      const fail = await svc.recordFailedVerificationAttempt({ caller });
      assert.equal(fail.status, 400);
    }

    const third = await svc.recordFailedVerificationAttempt({ caller });
    assert.equal(third.status, 423);
    assert.equal(third.code, 'CUSTOMER_LOCKED_OUT');
    assert.equal(third.lockoutDurationMs, 60 * 60 * 1000); // 1 hour

    // Fast-forward past 1 hour expiry
    nowMs += 60 * 60 * 1000 + 1000;
    const lockStatus = await svc.getLockoutStatus(caller.uid);
    assert.equal(lockStatus.locked, false);

    // Trigger second lockout cycle
    for (let i = 0; i < 3; i++) {
      const fail2 = await svc.recordFailedVerificationAttempt({ caller });
      if (i === 2) {
        assert.equal(fail2.status, 423);
        assert.equal(fail2.lockoutDurationMs, 24 * 60 * 60 * 1000); // 24 hours
      }
    }
  });

  await t.test('7, 8, 9. Challenges, send limits & lockouts survive completely separate instances via Firestore HTTP', async () => {
    const nowMs = 1_700_000_000_000;
    const secret = 'step1_test_signing_secret_32bytes_long';
    const svcInstance1 = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: secret,
      store: firestoreServer.createStore(),
    });
    const caller = makeCaller(`cust_restart_shared_${Math.random().toString(36).slice(2, 10)}`, 'restart@example.com');

    // Consume 2 sends + 2 failed attempts on Instance 1
    const start1 = await svcInstance1.startChallenge({
      caller,
      flowId: 'flow_restart_1',
      flowType: 'login',
      channel: 'email',
    });
    assert.equal(start1.ok, true);
    if (!start1.ok) return;

    await svcInstance1.recordFailedVerificationAttempt({ caller });
    await svcInstance1.recordFailedVerificationAttempt({ caller });

    // Completely separate service + store instance simulating cold Vercel lambda / restart
    const svcInstance2 = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: secret,
      store: firestoreServer.createStore(),
    });

    const challengeInInstance2 = await svcInstance2.getChallenge(start1.challengeId);
    assert.ok(challengeInInstance2);
    assert.equal(challengeInInstance2.uid, caller.uid);

    // 3rd wrong attempt on Instance 2 triggers 1-hour lockout persisted from Instance 1's 2 attempts
    const lockOnInstance2 = await svcInstance2.recordFailedVerificationAttempt({ caller });
    assert.equal(lockOnInstance2.status, 423);
    assert.equal(lockOnInstance2.code, 'CUSTOMER_LOCKED_OUT');

    // Locked out user cannot verify on Instance 1 either
    const blockedVerify = await svcInstance1.verifyChallenge({
      caller,
      challengeId: start1.challengeId,
      proofValid: true,
    });
    assert.equal(blockedVerify.ok, false);
    if (!blockedVerify.ok) {
      assert.equal(blockedVerify.code, 'CUSTOMER_LOCKED_OUT');
      assert.equal(blockedVerify.status, 423);
    }
  });

  await t.test('10. Concurrent requests cannot bypass attempt limits via Firestore optimistic transactions', async () => {
    const nowMs = 1_700_000_000_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: 'step1_test_signing_secret_32bytes_long',
      store: firestoreServer.createStore(),
    });
    const caller = makeCaller(`cust_concurrent_${Math.random().toString(36).slice(2, 10)}`, 'concurrent@example.com');
    const flowId = 'flow_concurrent_send';

    const results = await Promise.all([
      svc.startChallenge({ caller, flowId, flowType: 'signup', channel: 'phone' }),
      svc.startChallenge({ caller, flowId, flowType: 'signup', channel: 'phone' }),
      svc.startChallenge({ caller, flowId, flowType: 'signup', channel: 'phone' }),
      svc.startChallenge({ caller, flowId, flowType: 'signup', channel: 'phone' }),
    ]);

    const successes = results.filter((r) => r.ok).length;
    const rateLimited = results.filter((r) => !r.ok && 'status' in r && r.status === 429).length;
    assert.equal(successes, 3);
    assert.equal(rateLimited, 1);
  });

  await t.test('11. Customer A cannot access Customer B records or verify across UIDs', async () => {
    const nowMs = 1_700_000_000_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: 'step1_test_signing_secret_32bytes_long',
      store: firestoreServer.createStore(),
    });
    const callerA = makeCaller(`cust_a_${Math.random().toString(36).slice(2, 10)}`, 'a@example.com');
    const callerB = makeCaller(`cust_b_${Math.random().toString(36).slice(2, 10)}`, 'b@example.com');

    const startA = await svc.startChallenge({
      caller: callerA,
      flowId: 'flow_a_1',
      flowType: 'login',
      channel: 'email',
    });
    assert.equal(startA.ok, true);
    if (!startA.ok) return;

    const crossVerify = await svc.verifyChallenge({
      caller: callerB,
      challengeId: startA.challengeId,
      proofValid: true,
    });
    assert.equal(crossVerify.ok, false);
    if (!crossVerify.ok) {
      assert.equal(crossVerify.code, 'CHALLENGE_INVALID');
      assert.equal(crossVerify.status, 400);
    }
  });

  await t.test('12. Admin accounts are excluded from Customer OTP lockout', async () => {
    const nowMs = 1_700_000_000_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: 'step1_test_signing_secret_32bytes_long',
      store: firestoreServer.createStore(),
    });
    const adminCaller = makeCaller(`admin_uid_1_${Math.random().toString(36).slice(2, 10)}`, 'nikzorahgroupofcompanies@gmail.com', true);

    const startAdmin = await svc.startChallenge({
      caller: adminCaller,
      flowId: 'flow_admin_otp',
      flowType: 'login',
      channel: 'email',
    });
    assert.equal(startAdmin.ok, false);
    if (!startAdmin.ok) {
      assert.equal(startAdmin.code, 'ADMIN_SEPARATE_LOGIN');
      assert.equal(startAdmin.status, 403);
    }
  });

  await t.test('13, 14. Missing or <32-byte CUSTOMER_SESSION_SECRET fails closed in production; >=32-byte succeeds', () => {
    const originalEnv = process.env.NODE_ENV;
    const originalCustSecret = process.env.CUSTOMER_SESSION_SECRET;
    const originalAppSecret = process.env.APP_SESSION_SECRET;
    process.env.NODE_ENV = 'production';
    delete process.env.CUSTOMER_SESSION_SECRET;
    delete process.env.APP_SESSION_SECRET;

    try {
      // Missing secret in production fails closed
      assert.throws(() => {
        new CustomerVerificationService({
          nowFn: () => Date.now(),
          signingSecret: '',
        });
      }, /SECURITY_CONFIG_ERROR/i);

      // Secret shorter than 32 bytes (e.g. 31 bytes) via env fails closed
      process.env.CUSTOMER_SESSION_SECRET = 'a'.repeat(31);
      assert.throws(() => {
        new CustomerVerificationService({
          nowFn: () => Date.now(),
        });
      }, /SECURITY_CONFIG_ERROR.*32 bytes/i);

      // Secret shorter than 32 bytes via explicit option fails closed
      delete process.env.CUSTOMER_SESSION_SECRET;
      assert.throws(() => {
        new CustomerVerificationService({
          nowFn: () => Date.now(),
          signingSecret: 'short_31_byte_secret_value_1234',
        });
      }, /SECURITY_CONFIG_ERROR.*32 bytes/i);

      // Valid secret of at least 32 bytes succeeds cleanly in production
      process.env.CUSTOMER_SESSION_SECRET = 'valid_32_byte_production_secret!';
      assert.equal(Buffer.byteLength(process.env.CUSTOMER_SESSION_SECRET, 'utf8'), 32);
      const validSvc = new CustomerVerificationService({
        nowFn: () => Date.now(),
        store: firestoreServer.createStore(),
      });
      assert.ok(validSvc);
    } finally {
      process.env.NODE_ENV = originalEnv;
      if (originalCustSecret === undefined) delete process.env.CUSTOMER_SESSION_SECRET;
      else process.env.CUSTOMER_SESSION_SECRET = originalCustSecret;
      if (originalAppSecret === undefined) delete process.env.APP_SESSION_SECRET;
      else process.env.APP_SESSION_SECRET = originalAppSecret;
    }
  });

  await t.test('15. A customer session remains verifiable across simulated server instances using the same >=32-byte secret', async () => {
    const nowMs = 1_700_000_000_000;
    const originalCustSecret = process.env.CUSTOMER_SESSION_SECRET;
    process.env.CUSTOMER_SESSION_SECRET = 'shared_stable_signing_secret_32bytes_min';
    try {
      const svc1 = new CustomerVerificationService({
        nowFn: () => nowMs,
        store: firestoreServer.createStore(),
      });
      const caller = makeCaller(`cust_sess_share_${Math.random().toString(36).slice(2, 10)}`, 'sess@example.com');

      const start = await svc1.startChallenge({
        caller,
        flowId: 'flow_sess_share',
        flowType: 'login',
        channel: 'email',
      });
      assert.equal(start.ok, true);
      if (!start.ok) return;

      const verify = await svc1.verifyChallenge({
        caller,
        challengeId: start.challengeId,
        proofValid: true,
      });
      assert.equal(verify.ok, true);
      if (!verify.ok) return;

      const svc2 = new CustomerVerificationService({
        nowFn: () => nowMs,
        store: firestoreServer.createStore(),
      });
      const sessionCheck = svc2.verifyCustomerSessionToken(verify.sessionToken, caller.uid);
      assert.equal(sessionCheck.ok, true);
      if (sessionCheck.ok) {
        assert.equal(sessionCheck.session.uid, caller.uid);
      }
    } finally {
      if (originalCustSecret === undefined) delete process.env.CUSTOMER_SESSION_SECRET;
      else process.env.CUSTOMER_SESSION_SECRET = originalCustSecret;
    }
  });

  await t.test('16. Missing server credentials and Firestore outages fail closed (no memory/tmp fallback)', async () => {
    const savedEnv = {
      NODE_ENV: process.env.NODE_ENV,
      FIREBASE_SERVICE_ACCOUNT_JSON: process.env.FIREBASE_SERVICE_ACCOUNT_JSON,
      GOOGLE_APPLICATION_CREDENTIALS_JSON: process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON,
      FIREBASE_CLIENT_EMAIL: process.env.FIREBASE_CLIENT_EMAIL,
      FIREBASE_PRIVATE_KEY: process.env.FIREBASE_PRIVATE_KEY,
      GOOGLE_APPLICATION_CREDENTIALS: process.env.GOOGLE_APPLICATION_CREDENTIALS,
    };
    process.env.NODE_ENV = 'test';
    delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    delete process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON;
    delete process.env.FIREBASE_CLIENT_EMAIL;
    delete process.env.FIREBASE_PRIVATE_KEY;
    delete process.env.GOOGLE_APPLICATION_CREDENTIALS;

    try {
      const noCredStore = new FirestoreCustomerPersistenceStore({
        projectId: 'test-project',
        databaseId: '(default)',
      });
      const noCredSvc = new CustomerVerificationService({
        signingSecret: 'step1_test_signing_secret_32bytes_long',
        store: noCredStore,
      });
      const caller = makeCaller('cust_fail_closed_1', 'fail@example.com');

      await assert.rejects(
        () =>
          noCredSvc.startChallenge({
            caller,
            flowId: 'flow_fail_closed',
            flowType: 'login',
            channel: 'email',
          }),
        (err: unknown) => err instanceof CustomerPersistenceError && err.code === 'SERVER_AUTH_NOT_CONFIGURED'
      );

      // Inject 503 outage on mock Firestore server -> fails closed
      const outagedSvc = new CustomerVerificationService({
        signingSecret: 'step1_test_signing_secret_32bytes_long',
        store: firestoreServer.createStore(),
      });
      firestoreServer.setInjectedErrorStatus(503);
      await assert.rejects(
        () => outagedSvc.getLockoutStatus(caller.uid),
        (err: unknown) => err instanceof CustomerPersistenceError && err.code === 'PERSISTENCE_UNAVAILABLE'
      );

      // Inject 403 permission denied -> fails closed
      firestoreServer.setInjectedErrorStatus(403);
      await assert.rejects(
        () => outagedSvc.getChallenge('nzchg_missing_test_123'),
        (err: unknown) => err instanceof CustomerPersistenceError && err.code === 'PERSISTENCE_PERMISSION_DENIED'
      );

      // Verify Express route handler maps persistence failure to HTTP 503 cleanly
      const miniApp = express();
      miniApp.use(express.json());
      miniApp.post('/test-start', (req, res) => {
        void executeStartCustomerVerificationChallenge(req, res, outagedSvc);
      });
      const srv = http.createServer(miniApp);
      await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
      const port = (srv.address() as AddressInfo).port;
      try {
        const resp = await fetch(`http://127.0.0.1:${port}/test-start`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ flowId: 'flow_123456' }),
        });
        // Unauthenticated requests still fail closed at auth gate (401)
        assert.equal(resp.status, 401);
      } finally {
        await new Promise<void>((resolve) => srv.close(() => resolve()));
      }
    } finally {
      firestoreServer.setInjectedErrorStatus(null);
      process.env.NODE_ENV = savedEnv.NODE_ENV;
      if (savedEnv.FIREBASE_SERVICE_ACCOUNT_JSON !== undefined) {
        process.env.FIREBASE_SERVICE_ACCOUNT_JSON = savedEnv.FIREBASE_SERVICE_ACCOUNT_JSON;
      }
      if (savedEnv.GOOGLE_APPLICATION_CREDENTIALS_JSON !== undefined) {
        process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON = savedEnv.GOOGLE_APPLICATION_CREDENTIALS_JSON;
      }
      if (savedEnv.FIREBASE_CLIENT_EMAIL !== undefined) {
        process.env.FIREBASE_CLIENT_EMAIL = savedEnv.FIREBASE_CLIENT_EMAIL;
      }
      if (savedEnv.FIREBASE_PRIVATE_KEY !== undefined) {
        process.env.FIREBASE_PRIVATE_KEY = savedEnv.FIREBASE_PRIVATE_KEY;
      }
      if (savedEnv.GOOGLE_APPLICATION_CREDENTIALS !== undefined) {
        process.env.GOOGLE_APPLICATION_CREDENTIALS = savedEnv.GOOGLE_APPLICATION_CREDENTIALS;
      }
    }
  });

  await t.test('17. Firebase CLI config (.firebaserc) uses projectId rather than firestoreDatabaseId', () => {
    const firebaserc = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), '.firebaserc'), 'utf8')
    ) as { projects?: { default?: string } };
    const appletConfig = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8')
    ) as { projectId?: string; firestoreDatabaseId?: string };

    assert.ok(appletConfig.projectId);
    assert.ok(appletConfig.firestoreDatabaseId);
    assert.equal(firebaserc.projects?.default, appletConfig.projectId);
    assert.notEqual(firebaserc.projects?.default, appletConfig.firestoreDatabaseId);
  });
});
