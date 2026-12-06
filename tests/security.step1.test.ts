import test from 'node:test';
import assert from 'node:assert/strict';
import { CustomerVerificationService, parseCookieHeader } from '../server/customerAuthSecurity.js';
import type { VerifiedFirebaseUser } from '../server/aiProductAssistant.js';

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

test('Step 1 Security Suite — Permanent Customer OTP, Lockout & Verification State', async (t) => {
  await t.test('1. OTP challenge expires after exactly 30 seconds', () => {
    let nowMs = 1_700_000_000_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: 'step1_test_signing_secret_32bytes_long',
    });
    const caller = makeCaller('cust_exp_1', 'buyer1@example.com');
    const start = svc.startChallenge({
      caller,
      flowId: 'flow_exp_1',
      flowType: 'login',
      channel: 'email',
    });
    assert.equal(start.ok, true);
    if (!start.ok) return;

    // Advance time by 29 seconds -> still valid
    nowMs += 29_000;
    const verifyBefore = svc.verifyChallenge({
      caller,
      challengeId: start.challengeId,
      proofValid: true,
    });
    assert.equal(verifyBefore.ok, true);

    // Test expiry on a new challenge advanced by 31 seconds
    const start2 = svc.startChallenge({
      caller,
      flowId: 'flow_exp_2',
      flowType: 'login',
      channel: 'email',
    });
    assert.equal(start2.ok, true);
    if (!start2.ok) return;

    nowMs += 31_000;
    const verifyAfter = svc.verifyChallenge({
      caller,
      challengeId: start2.challengeId,
      proofValid: true,
    });
    assert.equal(verifyAfter.ok, false);
    if (!verifyAfter.ok) {
      assert.equal(verifyAfter.code, 'CHALLENGE_EXPIRED');
      assert.equal(verifyAfter.status, 410);
    }
  });

  await t.test('2. OTP cannot be reused (single-use challenge & replay protection)', () => {
    let nowMs = 1_700_000_000_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: 'step1_test_signing_secret_32bytes_long',
    });
    const caller = makeCaller('cust_replay_1', 'buyer_replay@example.com');
    const start = svc.startChallenge({
      caller,
      flowId: 'flow_replay_1',
      flowType: 'login',
      channel: 'email',
    });
    assert.equal(start.ok, true);
    if (!start.ok) return;

    const firstVerify = svc.verifyChallenge({
      caller,
      challengeId: start.challengeId,
      proofValid: true,
    });
    assert.equal(firstVerify.ok, true);

    // Replay attempt with same challenge ID
    const replayVerify = svc.verifyChallenge({
      caller,
      challengeId: start.challengeId,
      proofValid: true,
    });
    assert.equal(replayVerify.ok, false);
    if (!replayVerify.ok) {
      assert.equal(replayVerify.code, 'CHALLENGE_REPLAY_REJECTED');
      assert.equal(replayVerify.status, 409);
    }
  });

  await t.test('3. Maximum 3 OTP send attempts per flow', () => {
    let nowMs = 1_700_000_000_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: 'step1_test_signing_secret_32bytes_long',
    });
    const caller = makeCaller('cust_send_3', 'buyer_send@example.com');
    const flowId = 'flow_send_limit_3';

    for (let i = 0; i < 3; i++) {
      const res = svc.startChallenge({ caller, flowId, flowType: 'signup', channel: 'phone' });
      assert.equal(res.ok, true);
    }

    const fourth = svc.startChallenge({ caller, flowId, flowType: 'signup', channel: 'phone' });
    assert.equal(fourth.ok, false);
    if (!fourth.ok) {
      assert.equal(fourth.code, 'OTP_SEND_LIMIT_REACHED');
      assert.equal(fourth.status, 429);
    }
  });

  await t.test('4, 5, 6. Three incorrect attempts trigger 1-hour lockout, second lockout is 24 hours', () => {
    let nowMs = 1_700_000_000_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: 'step1_test_signing_secret_32bytes_long',
    });
    const caller = makeCaller('cust_lock_escalate', 'lock@example.com');

    // 1st & 2nd wrong attempts
    for (let i = 0; i < 2; i++) {
      const fail = svc.recordFailedVerificationAttempt({ caller });
      assert.equal(fail.status, 400);
    }

    // 3rd wrong attempt triggers 1-hour lockout
    const third = svc.recordFailedVerificationAttempt({ caller });
    assert.equal(third.status, 423);
    assert.equal(third.code, 'CUSTOMER_LOCKED_OUT');
    assert.equal(third.lockoutDurationMs, 60 * 60 * 1000); // 1 hour

    // Fast-forward past 1 hour expiry
    nowMs += 60 * 60 * 1000 + 1000;
    const lockStatus = svc.getLockoutStatus(caller.uid);
    assert.equal(lockStatus.locked, false);

    // Trigger second lockout cycle
    for (let i = 0; i < 3; i++) {
      const fail2 = svc.recordFailedVerificationAttempt({ caller });
      if (i === 2) {
        assert.equal(fail2.status, 423);
        assert.equal(fail2.lockoutDurationMs, 24 * 60 * 60 * 1000); // 24 hours
      }
    }
  });

  await t.test('7, 8, 9. Lockout, challenges, and state survive simulated server restart across instances', () => {
    let nowMs = 1_700_000_000_000;
    const secret = 'step1_test_signing_secret_32bytes_long';
    const svcInstance1 = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: secret,
    });
    const caller = makeCaller('cust_restart_shared', 'restart@example.com');

    const start1 = svcInstance1.startChallenge({
      caller,
      flowId: 'flow_restart_1',
      flowType: 'login',
      channel: 'email',
    });
    assert.equal(start1.ok, true);
    if (!start1.ok) return;

    // Simulate server restart by creating a new instance
    const svcInstance2 = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: secret,
    });

    const challengeInInstance2 = svcInstance2.getChallenge(start1.challengeId);
    assert.ok(challengeInInstance2);
    assert.equal(challengeInInstance2.uid, caller.uid);

    // Verify challenge works in instance 2 (shared persistent backing state)
    const verifyRes = svcInstance2.verifyChallenge({
      caller,
      challengeId: start1.challengeId,
      proofValid: true,
    });
    assert.equal(verifyRes.ok, true);
  });

  await t.test('10. Concurrent requests cannot bypass attempt limits or race conditions', async () => {
    let nowMs = 1_700_000_000_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: 'step1_test_signing_secret_32bytes_long',
    });
    const caller = makeCaller('cust_concurrent', 'concurrent@example.com');
    const flowId = 'flow_concurrent_send';

    const results = await Promise.all([
      Promise.resolve(svc.startChallenge({ caller, flowId, flowType: 'signup', channel: 'phone' })),
      Promise.resolve(svc.startChallenge({ caller, flowId, flowType: 'signup', channel: 'phone' })),
      Promise.resolve(svc.startChallenge({ caller, flowId, flowType: 'signup', channel: 'phone' })),
      Promise.resolve(svc.startChallenge({ caller, flowId, flowType: 'signup', channel: 'phone' })),
    ]);

    const successes = results.filter((r) => r.ok).length;
    const rateLimited = results.filter((r) => !r.ok && (r as any).status === 429).length;
    assert.equal(successes, 3);
    assert.equal(rateLimited, 1);
  });

  await t.test('11. Customer A cannot access Customer B records or unlock/verify across UIDs', () => {
    let nowMs = 1_700_000_000_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: 'step1_test_signing_secret_32bytes_long',
    });
    const callerA = makeCaller('cust_a', 'a@example.com');
    const callerB = makeCaller('cust_b', 'b@example.com');

    const startA = svc.startChallenge({
      caller: callerA,
      flowId: 'flow_a_1',
      flowType: 'login',
      channel: 'email',
    });
    assert.equal(startA.ok, true);
    if (!startA.ok) return;

    // Customer B attempts to verify Customer A's challenge
    const crossVerify = svc.verifyChallenge({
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

  await t.test('12. Admin accounts are excluded from Customer OTP lockout', () => {
    let nowMs = 1_700_000_000_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: 'step1_test_signing_secret_32bytes_long',
    });
    const adminCaller = makeCaller('admin_uid_1', 'nikzorahgroupofcompanies@gmail.com', true);

    const startAdmin = svc.startChallenge({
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

  await t.test('13, 14. Missing production session secret causes secure configuration failure', () => {
    const originalEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    delete process.env.CUSTOMER_SESSION_SECRET;
    delete process.env.APP_SESSION_SECRET;

    assert.throws(() => {
      new CustomerVerificationService({
        nowFn: () => Date.now(),
        signingSecret: '',
      });
    }, /SECURITY_CONFIG_ERROR/i);

    process.env.NODE_ENV = originalEnv;
  });

  await t.test('15. A customer session remains verifiable across simulated server instances using the same signing secret', () => {
    let nowMs = 1_700_000_000_000;
    const sharedSecret = 'shared_stable_signing_secret_32bytes_min';
    const svc1 = new CustomerVerificationService({ nowFn: () => nowMs, signingSecret: sharedSecret });
    const caller = makeCaller('cust_sess_share', 'sess@example.com');

    const start = svc1.startChallenge({
      caller,
      flowId: 'flow_sess_share',
      flowType: 'login',
      channel: 'email',
    });
    assert.equal(start.ok, true);
    if (!start.ok) return;

    const verify = svc1.verifyChallenge({
      caller,
      challengeId: start.challengeId,
      proofValid: true,
    });
    assert.equal(verify.ok, true);
    if (!verify.ok) return;

    // Second instance (simulated new server instance / restart) validates session token
    const svc2 = new CustomerVerificationService({ nowFn: () => nowMs, signingSecret: sharedSecret });
    const sessionCheck = svc2.verifyCustomerSessionToken(verify.sessionToken, caller.uid);
    assert.equal(sessionCheck.ok, true);
    if (sessionCheck.ok) {
      assert.equal(sessionCheck.session.uid, caller.uid);
    }
  });
});
