import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  CustomerPersistenceError,
  CustomerVerificationService,
  FirestoreCustomerPersistenceStore,
} from '../server/customerAuthSecurity.js';
import type { VerifiedFirebaseUser } from '../server/aiProductAssistant.js';

const ISOLATED_TEST_PROJECT_ID = 'demo-nikzorah-step1-test';
const ISOLATED_TEST_DATABASE_ID = '(default)';
const TEST_SIGNING_SECRET = 'emulator_step1_test_signing_secret_32bytes_min';

function normalizeEmulatorOrigin(rawHost: string): string {
  const trimmed = rawHost.trim().replace(/\/+$/, '');
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return `http://${trimmed}`;
}

function makeCaller(uid: string, email: string): VerifiedFirebaseUser {
  return {
    uid,
    email,
    emailVerified: true,
    phoneNumber: null,
    authTime: Math.floor(Date.now() / 1000),
    signInProvider: 'password',
    aud: ISOLATED_TEST_PROJECT_ID,
    iss: `https://securetoken.google.com/${ISOLATED_TEST_PROJECT_ID}`,
    idToken: 'emulator-test-token',
    isMainAdmin: false,
  };
}

function createEmulatorStore(emulatorOrigin: string): FirestoreCustomerPersistenceStore {
  const baseUrl = `${emulatorOrigin}/v1/projects/${encodeURIComponent(
    ISOLATED_TEST_PROJECT_ID
  )}/databases/${encodeURIComponent(ISOLATED_TEST_DATABASE_ID)}`;

  return new FirestoreCustomerPersistenceStore({
    projectId: ISOLATED_TEST_PROJECT_ID,
    databaseId: ISOLATED_TEST_DATABASE_ID,
    baseUrl,
    // Official Firebase Firestore Emulator admin bypass token so server calls bypass firestore.rules deny-all gates
    tokenProvider: async () => 'owner',
  });
}

async function clearEmulatorDatabase(emulatorOrigin: string): Promise<void> {
  const clearUrl = `${emulatorOrigin}/emulator/v1/projects/${encodeURIComponent(
    ISOLATED_TEST_PROJECT_ID
  )}/databases/${encodeURIComponent(ISOLATED_TEST_DATABASE_ID)}/documents`;
  const resp = await fetch(clearUrl, { method: 'DELETE' });
  if (!resp.ok && resp.status !== 404) {
    throw new Error(`Failed clearing Firestore Emulator documents: HTTP ${resp.status}`);
  }
}

const rawEmulatorHost = (process.env.FIRESTORE_EMULATOR_HOST || '').trim();
const skipReason = !rawEmulatorHost
  ? 'Firebase Firestore Emulator not running (FIRESTORE_EMULATOR_HOST is unset).'
  : false;

test(
  'Step 1 Real Firebase Firestore Emulator Integration Suite',
  { skip: skipReason },
  async (t) => {
    const emulatorOrigin = normalizeEmulatorOrigin(rawEmulatorHost);

    // Safety guard: ensure emulator integration suite never targets production project/database
    const prodConfig = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8')
    ) as { projectId?: string; firestoreDatabaseId?: string };
    assert.notEqual(ISOLATED_TEST_PROJECT_ID, prodConfig.projectId);
    assert.notEqual(ISOLATED_TEST_DATABASE_ID, prodConfig.firestoreDatabaseId);
    const parsedOrigin = new URL(emulatorOrigin);
    assert.ok(
      parsedOrigin.hostname === '127.0.0.1' ||
        parsedOrigin.hostname === 'localhost' ||
        parsedOrigin.hostname === '::1',
      `Emulator host must be loopback, got ${parsedOrigin.hostname}`
    );

    await clearEmulatorDatabase(emulatorOrigin);
    t.after(async () => {
      await clearEmulatorDatabase(emulatorOrigin).catch(() => {});
    });

    await t.test('E1. Challenge created by Instance 1 is readable through Instance 2 in real Firestore Emulator', async () => {
      const nowMs = Date.now();
      const svc1 = new CustomerVerificationService({
        nowFn: () => nowMs,
        signingSecret: TEST_SIGNING_SECRET,
        store: createEmulatorStore(emulatorOrigin),
      });
      const svc2 = new CustomerVerificationService({
        nowFn: () => nowMs,
        signingSecret: TEST_SIGNING_SECRET,
        store: createEmulatorStore(emulatorOrigin),
      });

      const caller = makeCaller('emu_cust_read_1', 'emu_read1@example.com');
      const start = await svc1.startChallenge({
        caller,
        flowId: 'emu_flow_read_1',
        flowType: 'login',
        channel: 'email',
      });
      assert.equal(start.ok, true);
      if (!start.ok) return;

      const fetched = await svc2.getChallenge(start.challengeId);
      assert.ok(fetched);
      assert.equal(fetched.challengeId, start.challengeId);
      assert.equal(fetched.uid, caller.uid);
      assert.equal(fetched.flowId, 'emu_flow_read_1');
      assert.equal(fetched.consumed, false);
    });

    await t.test('E2. Lockout counters persist across independent service instances in real Firestore Emulator', async () => {
      let nowMs = Date.now();
      const svc1 = new CustomerVerificationService({
        nowFn: () => nowMs,
        signingSecret: TEST_SIGNING_SECRET,
        store: createEmulatorStore(emulatorOrigin),
      });
      const svc2 = new CustomerVerificationService({
        nowFn: () => nowMs,
        signingSecret: TEST_SIGNING_SECRET,
        store: createEmulatorStore(emulatorOrigin),
      });
      const svc3 = new CustomerVerificationService({
        nowFn: () => nowMs,
        signingSecret: TEST_SIGNING_SECRET,
        store: createEmulatorStore(emulatorOrigin),
      });

      const caller = makeCaller('emu_cust_lock_1', 'emu_lock1@example.com');
      const f1 = await svc1.recordFailedVerificationAttempt({ caller });
      assert.equal(f1.status, 400);
      assert.equal(f1.attemptsRemaining, 2);

      const f2 = await svc2.recordFailedVerificationAttempt({ caller });
      assert.equal(f2.status, 400);
      assert.equal(f2.attemptsRemaining, 1);

      const f3 = await svc3.recordFailedVerificationAttempt({ caller });
      assert.equal(f3.status, 423);
      assert.equal(f3.code, 'CUSTOMER_LOCKED_OUT');

      const lockInSvc1 = await svc1.getLockoutStatus(caller.uid);
      assert.equal(lockInSvc1.locked, true);
      assert.equal(lockInSvc1.lockoutCount, 1);

      const blockedStart = await svc2.startChallenge({
        caller,
        flowId: 'emu_flow_blocked_by_lock',
        flowType: 'login',
        channel: 'email',
      });
      assert.equal(blockedStart.ok, false);
      if (!blockedStart.ok) {
        assert.equal(blockedStart.status, 423);
        assert.equal(blockedStart.code, 'CUSTOMER_LOCKED_OUT');
      }
    });

    await t.test('E3. OTP send counters persist across independent service instances in real Firestore Emulator', async () => {
      const nowMs = Date.now();
      const caller = makeCaller('emu_cust_send_1', 'emu_send1@example.com');
      const flowId = 'emu_flow_send_limit';

      const svc1 = new CustomerVerificationService({
        nowFn: () => nowMs,
        signingSecret: TEST_SIGNING_SECRET,
        store: createEmulatorStore(emulatorOrigin),
      });
      const svc2 = new CustomerVerificationService({
        nowFn: () => nowMs,
        signingSecret: TEST_SIGNING_SECRET,
        store: createEmulatorStore(emulatorOrigin),
      });
      const svc3 = new CustomerVerificationService({
        nowFn: () => nowMs,
        signingSecret: TEST_SIGNING_SECRET,
        store: createEmulatorStore(emulatorOrigin),
      });

      const s1 = await svc1.startChallenge({ caller, flowId, flowType: 'signup', channel: 'phone' });
      assert.equal(s1.ok, true);
      if (s1.ok) assert.equal(s1.sendsUsed, 1);

      const s2 = await svc2.startChallenge({ caller, flowId, flowType: 'signup', channel: 'phone' });
      assert.equal(s2.ok, true);
      if (s2.ok) assert.equal(s2.sendsUsed, 2);

      const s3 = await svc3.startChallenge({ caller, flowId, flowType: 'signup', channel: 'phone' });
      assert.equal(s3.ok, true);
      if (s3.ok) assert.equal(s3.sendsUsed, 3);

      const s4 = await svc1.startChallenge({ caller, flowId, flowType: 'signup', channel: 'phone' });
      assert.equal(s4.ok, false);
      if (!s4.ok) {
        assert.equal(s4.status, 429);
        assert.equal(s4.code, 'OTP_SEND_LIMIT_REACHED');
      }
    });

    await t.test('E4. Concurrent transactions in real Firestore Emulator do not bypass send or single-use limits', async () => {
      const nowMs = Date.now();
      const caller = makeCaller('emu_cust_conc_1', 'emu_conc1@example.com');
      const flowId = 'emu_flow_concurrent';

      const svc = new CustomerVerificationService({
        nowFn: () => nowMs,
        signingSecret: TEST_SIGNING_SECRET,
        store: createEmulatorStore(emulatorOrigin),
      });

      const concurrentStarts = await Promise.all([
        svc.startChallenge({ caller, flowId, flowType: 'login', channel: 'email' }),
        svc.startChallenge({ caller, flowId, flowType: 'login', channel: 'email' }),
        svc.startChallenge({ caller, flowId, flowType: 'login', channel: 'email' }),
        svc.startChallenge({ caller, flowId, flowType: 'login', channel: 'email' }),
        svc.startChallenge({ caller, flowId, flowType: 'login', channel: 'email' }),
      ]);

      const startSuccesses = concurrentStarts.filter((r) => r.ok);
      const startRateLimited = concurrentStarts.filter((r) => !r.ok && 'status' in r && r.status === 429);
      assert.equal(startSuccesses.length, 3);
      assert.equal(startRateLimited.length, 2);

      // Concurrent verifyChallenge on a single challengeId must permit strictly 1 success
      const singleCaller = makeCaller('emu_cust_conc_verify', 'emu_conc_v@example.com');
      const issued = await svc.startChallenge({
        caller: singleCaller,
        flowId: 'emu_flow_conc_verify',
        flowType: 'login',
        channel: 'email',
      });
      assert.equal(issued.ok, true);
      if (!issued.ok) return;

      const [v1, v2] = await Promise.all([
        svc.verifyChallenge({ caller: singleCaller, challengeId: issued.challengeId, proofValid: true }),
        svc.verifyChallenge({ caller: singleCaller, challengeId: issued.challengeId, proofValid: true }),
      ]);
      const vOkCount = [v1, v2].filter((r) => r.ok).length;
      const vReplayCount = [v1, v2].filter(
        (r) => !r.ok && 'code' in r && r.code === 'CHALLENGE_REPLAY_REJECTED'
      ).length;
      assert.equal(vOkCount, 1);
      assert.equal(vReplayCount, 1);
    });

    await t.test('E5. Data remains available after client process restart while Firestore Emulator remains running', () => {
      const uid = 'emu_cust_proc_restart_1';
      const flowId = 'emu_flow_proc_restart';

      const workerScript = `
        import assert from 'node:assert/strict';
        import { CustomerVerificationService, FirestoreCustomerPersistenceStore } from './server/customerAuthSecurity.js';

        const phase = process.env.NZ_EMU_PHASE;
        const origin = process.env.NZ_EMU_ORIGIN;
        const uid = process.env.NZ_EMU_UID;
        const flowId = process.env.NZ_EMU_FLOW_ID;
        const store = new FirestoreCustomerPersistenceStore({
          projectId: '${ISOLATED_TEST_PROJECT_ID}',
          databaseId: '${ISOLATED_TEST_DATABASE_ID}',
          baseUrl: origin + '/v1/projects/${ISOLATED_TEST_PROJECT_ID}/databases/' + encodeURIComponent('${ISOLATED_TEST_DATABASE_ID}'),
          tokenProvider: async () => 'owner',
        });
        const svc = new CustomerVerificationService({
          signingSecret: '${TEST_SIGNING_SECRET}',
          store,
        });
        const caller = {
          uid,
          email: 'proc_restart@example.com',
          emailVerified: true,
          phoneNumber: null,
          authTime: Math.floor(Date.now() / 1000),
          signInProvider: 'password',
          aud: '${ISOLATED_TEST_PROJECT_ID}',
          iss: 'https://securetoken.google.com/${ISOLATED_TEST_PROJECT_ID}',
          idToken: 'emulator-test-token',
        };

        if (phase === 'write') {
          const s1 = await svc.startChallenge({ caller, flowId, flowType: 'login', channel: 'email' });
          assert.equal(s1.ok, true);
          const s2 = await svc.startChallenge({ caller, flowId, flowType: 'login', channel: 'email' });
          assert.equal(s2.ok, true);
          await svc.recordFailedVerificationAttempt({ caller });
          await svc.recordFailedVerificationAttempt({ caller });
          process.stdout.write(JSON.stringify({ challengeId: s2.ok ? s2.challengeId : '' }));
        } else if (phase === 'verify_after_restart') {
          const challengeId = process.env.NZ_EMU_CHALLENGE_ID || '';
          const fetched = await svc.getChallenge(challengeId);
          assert.ok(fetched);
          assert.equal(fetched.uid, uid);

          const s3 = await svc.startChallenge({ caller, flowId, flowType: 'login', channel: 'email' });
          assert.equal(s3.ok, true);
          if (s3.ok) assert.equal(s3.sendsUsed, 3);

          const s4 = await svc.startChallenge({ caller, flowId, flowType: 'login', channel: 'email' });
          assert.equal(s4.ok, false);
          if (!s4.ok) assert.equal(s4.code, 'OTP_SEND_LIMIT_REACHED');

          const f3 = await svc.recordFailedVerificationAttempt({ caller });
          assert.equal(f3.status, 423);
          assert.equal(f3.code, 'CUSTOMER_LOCKED_OUT');
        }
      `;

      // Process 1 runs, commits to Emulator, and terminates completely
      const writeStdout = execFileSync(
        process.execPath,
        ['--import', 'tsx', '--input-type=module', '-e', workerScript],
        {
          cwd: process.cwd(),
          encoding: 'utf8',
          env: {
            ...process.env,
            NZ_EMU_PHASE: 'write',
            NZ_EMU_ORIGIN: emulatorOrigin,
            NZ_EMU_UID: uid,
            NZ_EMU_FLOW_ID: flowId,
          },
        }
      );
      const { challengeId } = JSON.parse(writeStdout) as { challengeId: string };
      assert.ok(challengeId.startsWith('nzchg_'));

      // Process 2 starts fresh from zero JS memory and reads/enforces persisted state from Emulator
      execFileSync(
        process.execPath,
        ['--import', 'tsx', '--input-type=module', '-e', workerScript],
        {
          cwd: process.cwd(),
          encoding: 'utf8',
          env: {
            ...process.env,
            NZ_EMU_PHASE: 'verify_after_restart',
            NZ_EMU_ORIGIN: emulatorOrigin,
            NZ_EMU_UID: uid,
            NZ_EMU_FLOW_ID: flowId,
            NZ_EMU_CHALLENGE_ID: challengeId,
          },
        }
      );
    });

    await t.test('E6. Firestore access failures fail closed without any memory fallback', async () => {
      // 1) Unauthenticated client token against allow read, write: if false; in Emulator -> 403 fail closed
      const unauthEmulatorStore = new FirestoreCustomerPersistenceStore({
        projectId: ISOLATED_TEST_PROJECT_ID,
        databaseId: ISOLATED_TEST_DATABASE_ID,
        baseUrl: `${emulatorOrigin}/v1/projects/${encodeURIComponent(
          ISOLATED_TEST_PROJECT_ID
        )}/databases/${encodeURIComponent(ISOLATED_TEST_DATABASE_ID)}`,
        tokenProvider: async () => 'unprivileged-client-token',
      });
      const unauthSvc = new CustomerVerificationService({
        signingSecret: TEST_SIGNING_SECRET,
        store: unauthEmulatorStore,
      });
      await assert.rejects(
        () =>
          unauthSvc.startChallenge({
            caller: makeCaller('emu_cust_denied_1', 'denied@example.com'),
            flowId: 'emu_flow_denied',
            flowType: 'login',
            channel: 'email',
          }),
        (err: unknown) => err instanceof CustomerPersistenceError && err.status === 503
      );

      // 2) Unreachable Firestore Emulator port -> fail closed with PERSISTENCE_UNAVAILABLE
      const deadPortStore = new FirestoreCustomerPersistenceStore({
        projectId: ISOLATED_TEST_PROJECT_ID,
        databaseId: ISOLATED_TEST_DATABASE_ID,
        baseUrl: `http://127.0.0.1:59999/v1/projects/${encodeURIComponent(
          ISOLATED_TEST_PROJECT_ID
        )}/databases/${encodeURIComponent(ISOLATED_TEST_DATABASE_ID)}`,
        tokenProvider: async () => 'owner',
      });
      const deadSvc = new CustomerVerificationService({
        signingSecret: TEST_SIGNING_SECRET,
        store: deadPortStore,
      });
      await assert.rejects(
        () => deadSvc.getLockoutStatus('emu_cust_dead_1'),
        (err: unknown) =>
          err instanceof CustomerPersistenceError && err.code === 'PERSISTENCE_UNAVAILABLE'
      );
    });
  }
);
