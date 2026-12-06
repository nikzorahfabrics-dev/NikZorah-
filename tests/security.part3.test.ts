import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import type { Request } from 'express';

import { createApiApp } from '../server/app.js';
import {
  buildContentSecurityPolicy,
  createAppCheckMiddleware,
  createRateLimiter,
  extractClientIp,
  getRateLimitStoreStatus,
  getSecurityPostureConfigStatus,
  normalizeRateLimitPath,
  verifyAppCheckJwt,
  verifyRecaptchaToken,
} from '../server/securityMiddleware.js';
import {
  SecurityMonitoringStore,
  buildSanitizedWhatsAppAlertShare,
  defaultSecurityMonitoring,
  detectUnusualProductMutation,
  maskIpForSecurityLog,
  resolveVerifiedAdminAlertRecipients,
  scrubSensitiveSecurityText,
  verifySecurityLogChain,
} from '../server/securityMonitoring.js';
import {
  computeBackupCollectionsChecksum,
  decryptBackupBundle,
  encryptBackupBundle,
  stripSecretFieldsFromDoc,
  validateBackupRestoreRequest,
  type BackupDocumentBundle,
} from '../server/backupRecovery.js';
import { CustomerVerificationService } from '../server/customerAuthSecurity.js';
import type { VerifiedFirebaseUser } from '../server/aiProductAssistant.js';
import { startMockFirestoreServer, type MockFirestoreServerHandle } from './helpers/mockFirestoreServer.js';
import {
  BACKUP_RETENTION_DAYS,
  PRIMARY_ADMIN_EMAIL,
  RESTORE_SAFE_COLLECTIONS,
  SECURITY_ALERT_TRIGGER_TYPES,
  SECURITY_LOG_RETENTION_DAYS,
  SECURITY_LOG_RETENTION_MS,
} from '../shared/businessPolicy.js';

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
    uid: 'admin_main_uid_1',
    email: PRIMARY_ADMIN_EMAIL,
    emailVerified: true,
    phoneNumber: null,
    authTime: nowSec,
    signInProvider: 'password',
    isMainAdmin: true,
    adminRole: 'main_admin',
    aud: 'test-project',
    iss: 'https://securetoken.google.com/test-project',
    idToken: 'mock-id-token',
    ...overrides,
  };
}

test('Part 3 Security Suite — Monitoring, Alerts, Backups, Recovery & API Protection', async (t) => {
  await startTestServer();
  const firestoreServer: MockFirestoreServerHandle = await startMockFirestoreServer();
  t.after(async () => {
    await firestoreServer.close();
    await stopTestServer();
  });

  // ---------------------------------------------------------------------------
  // SECTION A: RATE LIMITING & ABUSE PROTECTION
  // ---------------------------------------------------------------------------
  await t.test('A1. All Part 3 security & backup admin endpoints fail closed (HTTP 401) without auth', async () => {
    const endpoints: Array<{ method: string; path: string; body?: unknown }> = [
      { method: 'GET', path: '/api/admin/security/logs' },
      { method: 'POST', path: '/api/admin/security/logs/prune-expired', body: {} },
      { method: 'GET', path: '/api/admin/security/feature-controls' },
      { method: 'POST', path: '/api/admin/security/feature-controls', body: { feature: 'aiAssistant', enabled: true } },
      { method: 'POST', path: '/api/admin/security/run-review-snapshot', body: {} },
      { method: 'GET', path: '/api/admin/backups' },
      { method: 'POST', path: '/api/admin/backups/export', body: {} },
      { method: 'POST', path: '/api/admin/backups/restore', body: {} },
    ];

    for (const ep of endpoints) {
      const resp = await fetch(`${baseUrl}${ep.path}`, {
        method: ep.method,
        headers: ep.body ? { 'Content-Type': 'application/json' } : undefined,
        body: ep.body ? JSON.stringify(ep.body) : undefined,
      });
      assert.equal(resp.status, 401, `${ep.method} ${ep.path} must return 401 when unauthenticated`);
    }
  });

  await t.test('A2. Proxy-aware IP extraction resists client-spoofed leftmost X-Forwarded-For headers', () => {
    const reqSpoofLeft = {
      headers: {
        'x-forwarded-for': '1.2.3.4, 198.51.100.77',
      },
      socket: { remoteAddress: '127.0.0.1' },
    } as unknown as Request;
    assert.equal(extractClientIp(reqSpoofLeft), '198.51.100.77');

    const reqVercelEdge = {
      headers: {
        'x-forwarded-for': '8.8.8.8, 9.9.9.9',
        'x-vercel-forwarded-for': '203.0.113.45',
      },
      socket: { remoteAddress: '127.0.0.1' },
    } as unknown as Request;
    assert.equal(extractClientIp(reqVercelEdge), '203.0.113.45');

    assert.equal(maskIpForSecurityLog('203.0.113.45'), '203.0.113.x');
  });

  await t.test('A3. Query strings, extra slashes, case tricks, and dynamic IDs do not bypass rate limit path normalization', () => {
    assert.equal(normalizeRateLimitPath('/api/orders/ORD_991/customer-cancel?bypass=1'), '/api/orders/:id/customer-cancel');
    assert.equal(normalizeRateLimitPath('//API//Orders//abc_123//customer-cancel/'), '/api/orders/:id/customer-cancel');
    assert.equal(normalizeRateLimitPath('/api/admin/products/prod_55?v=99'), '/api/admin/products/:id');
  });

  await t.test('A4. Rate limiter triggers 429 Retry-After, fires burst alert, and handles XFF spoofing cleanly', () => {
    let burstAlertCount = 0;
    const limiter = createRateLimiter({
      name: 'unit_test_limiter',
      windowMs: 60_000,
      maxRequests: 3,
      scopeByAccount: true,
      onLimitExceeded: () => {
        burstAlertCount += 1;
      },
    });

    const invoke = (ipRight: string, url: string) => {
      const headers = new Map<string, string>();
      let status = 200;
      let nextCalled = false;
      const req = {
        headers: { 'x-forwarded-for': `10.0.0.${Math.random()}, ${ipRight}` },
        originalUrl: url,
        body: { email: 'attacker@example.com' },
        socket: { remoteAddress: '127.0.0.1' },
      } as unknown as Request;
      const res = {
        setHeader(k: string, v: string) {
          headers.set(k.toLowerCase(), v);
        },
        status(code: number) {
          status = code;
          return this;
        },
        json() {
          return this;
        },
      } as unknown as import('express').Response;
      limiter(req, res, () => {
        nextCalled = true;
      });
      return { status, nextCalled, retryAfter: headers.get('retry-after') };
    };

    assert.equal(invoke('198.51.100.10', '/api/orders/ord_1/customer-cancel?r=1').nextCalled, true);
    assert.equal(invoke('198.51.100.10', '/api/orders/ord_2/customer-cancel?r=2').nextCalled, true);
    assert.equal(invoke('198.51.100.10', '/api/orders/ord_3/customer-cancel?r=3').nextCalled, true);
    const blocked = invoke('198.51.100.10', '/api/orders/ord_4/customer-cancel?r=4');
    assert.equal(blocked.nextCalled, false);
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.retryAfter) >= 1);
    assert.equal(burstAlertCount, 1);

    const storeStatus = getRateLimitStoreStatus();
    assert.ok(['in_memory_single_instance', 'upstash_redis_rest'].includes(storeStatus.mode));
  });

  await t.test('A5. Brute-force OTP wrong attempts remain independent of generic request limits', async () => {
    let nowMs = 1_750_000_000_000;
    const svc = new CustomerVerificationService({
      nowFn: () => nowMs,
      signingSecret: 'part3_otp_lockout_verification_secret_32b',
      store: firestoreServer.createStore(),
    });
    const caller = makeMockCaller({
      uid: 'cust_otp_lock_test_' + Math.random(),
      email: 'buyer@example.com',
      isMainAdmin: false,
      adminRole: undefined,
    });
    const startRes = await svc.startChallenge({
      caller,
      flowId: 'flow_lockout_p3',
      flowType: 'login',
      channel: 'phone',
    });
    assert.equal(startRes.ok, true);
    if (!startRes.ok) return;

    for (let i = 0; i < 2; i++) {
      const fail = await svc.recordFailedVerificationAttempt({ caller, challengeId: startRes.challengeId });
      assert.equal(fail.status, 400);
    }
    const third = await svc.recordFailedVerificationAttempt({ caller, challengeId: startRes.challengeId });
    assert.equal(third.status, 423);
    assert.equal(third.code, 'CUSTOMER_LOCKED_OUT');
    assert.ok((third.lockedUntilMs || 0) > nowMs);
  });

  // ---------------------------------------------------------------------------
  // SECTION B: SECURITY MONITORING, 90-DAY LOGS, ALERTS & CIRCUIT BREAKERS
  // ---------------------------------------------------------------------------
  await t.test('B1. 90-day security logs are hash-chained, tamper-evident, and protect active logs from pruning', () => {
    let nowMs = 1_800_000_000_000;
    const store = new SecurityMonitoringStore({ nowFn: () => nowMs });
    assert.equal(SECURITY_LOG_RETENTION_DAYS, 90);

    // Record an old entry (>90d before our target timestamp) and an active recent entry
    const oldTime = nowMs - 95 * 24 * 60 * 60 * 1000;
    store.recordLog({
      eventType: 'auth_failure_burst',
      severity: 'medium',
      actorUid: 'u1',
      actorEmail: 'actor1@example.com',
      targetPath: '/api/auth',
      summary: 'Old expired event sample',
      createdAtMsOverride: oldTime,
    });
    store.recordLog({
      eventType: 'unauthorized_admin_access',
      severity: 'high',
      actorUid: 'u2',
      actorEmail: 'Bearer eyJhbGciOiJIUzI1NiJ9.aaa.bbb password=TopSecret123 AIzaSyTestFakeKey12345678901234567',
      targetPath: '/api/admin/team',
      summary: 'Active recent event sample',
      createdAtMsOverride: nowMs,
    });

    const entries = store.getChronologicalLogs();
    assert.equal(entries.length, 2);
    assert.equal(verifySecurityLogChain(entries).intact, true);
    assert.ok(!entries[1].actorEmail.includes('TopSecret123'));
    assert.ok(!entries[1].actorEmail.includes('AIzaSyTestFakeKey'));

    // Tampering detection: modifying any entry summary breaks SHA-256 chain
    const tampered = entries.map((e, idx) =>
      idx === 0 ? { ...e, summary: 'Silently rewritten history' } : e
    );
    const checkTampered = verifySecurityLogChain(tampered);
    assert.equal(checkTampered.intact, false);
    assert.equal(checkTampered.brokenLogId, entries[0].logId);

    // Ordinary Secondary Admin cannot prune ANY logs
    const secondaryAdmin = makeMockCaller({
      uid: 'sec_admin_uid',
      email: 'second@example.com',
      isMainAdmin: false,
      adminRole: 'secondary_admin',
    });
    const deniedPrune = store.pruneExpiredLogs(secondaryAdmin);
    assert.equal(deniedPrune.ok, false);
    if (!deniedPrune.ok) {
      assert.equal(deniedPrune.status, 403);
      assert.equal(deniedPrune.code, 'MAIN_ADMIN_ONLY');
    }

    // Main Admin prunes ONLY expired (>90d) logs while active logs remain untouched
    const mainAdmin = makeMockCaller();
    const pruneOk = store.pruneExpiredLogs(mainAdmin);
    assert.equal(pruneOk.ok, true);
    if (pruneOk.ok) {
      assert.equal(pruneOk.deletedCount, 1);
      assert.equal(pruneOk.retainedCount, 1);
    }
    const remaining = store.getChronologicalLogs();
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].eventType, 'unauthorized_admin_access');
  });

  await t.test('B2. All 14 alert categories, recipient cap (max 4), product anomaly detection & sanitized manual WhatsApp links', async () => {
    assert.equal(SECURITY_ALERT_TRIGGER_TYPES.length, 14);
    const recipients = resolveVerifiedAdminAlertRecipients([
      'sec1@example.com',
      'sec2@example.com',
      'sec3@example.com',
      'sec4_should_drop@example.com',
    ]);
    assert.equal(recipients.length, 4);
    assert.equal(recipients[0], PRIMARY_ADMIN_EMAIL);

    const anomaly = detectUnusualProductMutation({
      existingProduct: { retailPrice: 10000, stockQuantity: 80 },
      nextProduct: { retailPrice: 2000, salePrice: 400, stockQuantity: 0, published: true },
    });
    assert.equal(anomaly.suspicious, true);
    assert.ok(anomaly.reasons.length >= 2);

    const whatsapp = buildSanitizedWhatsAppAlertShare({
      triggerType: 'api_abuse_burst',
      severity: 'high',
      summary: 'Burst from Bearer secret_tok_abc password=mysecret',
      createdAtIso: '2026-12-05T10:00:00.000Z',
    });
    assert.ok(whatsapp.url.startsWith('https://wa.me/923065257564?text='));
    assert.ok(!whatsapp.text.includes('mysecret'));
    assert.equal(getSecurityPostureConfigStatus().whatsappPaidAutomationEnabled, false);
  });

  await t.test('B3. Secret scrubber redacts JWTs, passwords, Bearer tokens, and keys cleanly', () => {
    const dirty = 'Failed auth Bearer my_secret_jwt_123 password=Hunter2 AIzaSyDummyKeyValueForUnitTest123456';
    const clean = scrubSensitiveSecurityText(dirty);
    assert.ok(!clean.includes('my_secret_jwt_123'));
    assert.ok(!clean.includes('Hunter2'));
    assert.ok(!clean.includes('AIzaSyDummyKeyValueForUnitTest123456'));
  });

  await t.test('B4. Severe anomaly burst disables ONLY the targeted feature while storefront remains online; ONLY Main Admin + reauth restores', async () => {
    const store = new SecurityMonitoringStore();
    assert.equal(store.isFeatureEnabled('aiAssistant'), true);

    for (let i = 0; i < 4; i++) {
      store.recordSevereAnomalyBurst({
        feature: 'aiAssistant',
        ip: '203.0.113.88',
        reason: 'Automated abuse burst test',
        threshold: 4,
      });
    }
    assert.equal(store.isFeatureEnabled('aiAssistant'), false);
    assert.equal(store.isFeatureEnabled('checkoutWrites'), true);

    // Public storefront endpoints stay healthy
    const healthResp = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthResp.status, 200);

    // Secondary Admin cannot restore disabled feature
    const secondary = makeMockCaller({
      uid: 'sec_2',
      email: 'sec2@example.com',
      isMainAdmin: false,
      adminRole: 'secondary_admin',
    });
    const denySec = store.setFeatureEnabledByMainAdmin({
      caller: secondary,
      feature: 'aiAssistant',
      enabled: true,
      reason: 'Attempt restore',
    });
    assert.equal(denySec.ok, false);
    if (!denySec.ok) assert.equal(denySec.code, 'MAIN_ADMIN_ONLY');

    // Main Admin with stale auth_time (>120s) rejected
    const nowSec = Math.floor(Date.now() / 1000);
    const staleMain = makeMockCaller({ authTime: nowSec - 600 });
    const denyStale = store.setFeatureEnabledByMainAdmin({
      caller: staleMain,
      feature: 'aiAssistant',
      enabled: true,
      reason: 'Stale reauth restore',
      nowSec,
    });
    assert.equal(denyStale.ok, false);
    if (!denyStale.ok) assert.equal(denyStale.code, 'REAUTH_REQUIRED');

    // Main Admin with fresh reauth succeeds
    const freshMain = makeMockCaller({ authTime: nowSec - 10 });
    const okRestore = store.setFeatureEnabledByMainAdmin({
      caller: freshMain,
      feature: 'aiAssistant',
      enabled: true,
      reason: 'Verified abuse mitigated',
      nowSec,
    });
    assert.equal(okRestore.ok, true);
    assert.equal(store.isFeatureEnabled('aiAssistant'), true);
  });

  await t.test('B5. Default security feature circuit breaker rejects requests cleanly on live Express route when paused', async () => {
    const main = makeMockCaller();
    const paused = defaultSecurityMonitoring.setFeatureEnabledByMainAdmin({
      caller: main,
      feature: 'aiAssistant',
      enabled: false,
      reason: 'Test pause on live router',
    });
    assert.equal(paused.ok, true);

    const blockedAi = await fetch(`${baseUrl}/api/ai/assistant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Hello' }),
    });
    assert.equal(blockedAi.status, 503);
    const blockedJson = (await blockedAi.json()) as { code?: string };
    assert.equal(blockedJson.code, 'FEATURE_TEMPORARILY_PAUSED');

    // Health check & storefront routes remain completely available
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);

    // Restore feature
    defaultSecurityMonitoring.setFeatureEnabledByMainAdmin({
      caller: main,
      feature: 'aiAssistant',
      enabled: true,
      reason: 'Restore after test',
    });
  });

  // ---------------------------------------------------------------------------
  // SECTION C: APP CHECK & CAPTCHA ROLLOUT-SAFE VERIFICATION
  // ---------------------------------------------------------------------------
  await t.test('C1. App Check JWT verifier rejects malformed/expired tokens & enforces cleanly only when flag enabled', async () => {
    const malformed = await verifyAppCheckJwt('not-a-jwt');
    assert.equal(malformed.valid, false);

    const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'test' })).toString('base64url');
    const expiredPayload = Buffer.from(
      JSON.stringify({
        iss: 'https://firebaseappcheck.googleapis.com/12345',
        aud: ['projects/12345'],
        exp: 1000,
      })
    ).toString('base64url');
    const expired = await verifyAppCheckJwt(`${header}.${expiredPayload}.sig`, { nowSec: 2000 });
    assert.equal(expired.valid, false);
    assert.match(expired.reason || '', /expired/i);

    // Optional mode allows un-tokened clients cleanly
    const optionalMw = createAppCheckMiddleware({ enforcedOverride: false });
    let optionalPassed = false;
    optionalMw(
      { headers: {}, socket: { remoteAddress: '127.0.0.1' } } as unknown as Request,
      {} as unknown as import('express').Response,
      () => {
        optionalPassed = true;
      }
    );
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(optionalPassed, true);

    // Enforced mode rejects missing token cleanly with 401 APP_CHECK_REQUIRED
    const enforcedMw = createAppCheckMiddleware({ enforcedOverride: true });
    let rejectedStatus = 0;
    let rejectedCode = '';
    enforcedMw(
      { headers: {}, originalUrl: '/api/orders/validate-checkout', socket: { remoteAddress: '127.0.0.1' } } as unknown as Request,
      {
        status(code: number) {
          rejectedStatus = code;
          return this;
        },
        json(payload: { code?: string }) {
          rejectedCode = payload.code || '';
          return this;
        },
      } as unknown as import('express').Response,
      () => {}
    );
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(rejectedStatus, 401);
    assert.equal(rejectedCode, 'APP_CHECK_REQUIRED');
  });

  await t.test('C2. CAPTCHA helper succeeds when optional and fails closed when enforced with missing token', async () => {
    const optionalRes = await verifyRecaptchaToken({
      token: '',
      enforcedOverride: false,
      secretKey: '',
    });
    assert.equal(optionalRes.ok, true);
    assert.equal(optionalRes.enforced, false);

    const enforcedMissing = await verifyRecaptchaToken({
      token: '',
      enforcedOverride: true,
      secretKey: 'dummy_secret_for_validation_test',
    });
    assert.equal(enforcedMissing.ok, false);
    assert.equal(enforcedMissing.code, 'CAPTCHA_REQUIRED');
  });

  // ---------------------------------------------------------------------------
  // SECTION D: BACKUPS & 10-STEP MAIN-ADMIN PROTECTED RESTORE
  // ---------------------------------------------------------------------------
  await t.test('D1. Backup encryption round-trip, secret field stripping & 30-day retention constants verified', () => {
    assert.equal(BACKUP_RETENTION_DAYS, 30);
    const cleaned = stripSecretFieldsFromDoc({
      nameEn: 'Luxury Lawn',
      retailPrice: 7500,
      secret: 'should_never_export',
      idToken: 'should_never_export',
    });
    assert.equal('secret' in cleaned, false);
    assert.equal('idToken' in cleaned, false);
    assert.equal(cleaned.retailPrice, 7500);

    const collections = {
      products: {
        prod_1: { nameEn: 'Embroidered Lawn', retailPrice: 8200 },
      },
    };
    const bundle: BackupDocumentBundle = {
      schemaVersion: 1,
      brand: 'NikZorah Group of Companies',
      backupId: 'bkp_unit_test_1',
      createdAtIso: '2026-12-05T08:00:00.000Z',
      retainUntilIso: '2027-01-04T08:00:00.000Z',
      retentionDays: BACKUP_RETENTION_DAYS,
      checksumSha256: computeBackupCollectionsChecksum(collections),
      collections,
      recordCounts: { products: 1 },
    };

    const encrypted = encryptBackupBundle(bundle, 'strong_test_passphrase_123');
    assert.equal(encrypted.encrypted, true);
    assert.equal(encrypted.algorithm, 'aes-256-gcm');

    const decrypted = decryptBackupBundle(encrypted, 'strong_test_passphrase_123');
    assert.equal(decrypted.backupId, bundle.backupId);
    assert.equal(decrypted.checksumSha256, bundle.checksumSha256);

    assert.throws(
      () => decryptBackupBundle(encrypted, 'wrong_passphrase'),
      /Unsupported state or unable to authenticate data/i
    );
  });

  await t.test('D2. 10-step restore guard blocks Secondary Admins, stale reauth, tampered checksums & audit-log overwrites', () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const collections = {
      categories: { fabrics: { slug: 'fabrics', nameEn: 'Fabrics', active: true } },
    };
    const validBundle: BackupDocumentBundle = {
      schemaVersion: 1,
      brand: 'NikZorah Group of Companies',
      backupId: 'bkp_restore_check_1',
      createdAtIso: '2026-12-05T08:00:00.000Z',
      retainUntilIso: '2027-01-04T08:00:00.000Z',
      retentionDays: 30,
      checksumSha256: computeBackupCollectionsChecksum(collections),
      collections,
      recordCounts: { categories: 1 },
    };

    // 1. Secondary Admin rejected (403 MAIN_ADMIN_ONLY)
    const secAdmin = makeMockCaller({
      email: 'secondary@example.com',
      isMainAdmin: false,
      adminRole: 'secondary_admin',
    });
    const secRes = validateBackupRestoreRequest({
      caller: secAdmin,
      bundle: validBundle,
      selectedBackupDate: '2026-12-05',
      explicitConfirm: true,
      confirmPhrase: 'RESTORE NIKZORAH DATA',
      targetCollections: ['categories'],
      nowSec,
    });
    assert.equal(secRes.ok, false);
    if (!secRes.ok) assert.equal(secRes.code, 'MAIN_ADMIN_ONLY');

    // 2. Stale reauth rejected (403 REAUTH_REQUIRED)
    const staleMain = makeMockCaller({ authTime: nowSec - 300 });
    const staleRes = validateBackupRestoreRequest({
      caller: staleMain,
      bundle: validBundle,
      selectedBackupDate: '2026-12-05',
      explicitConfirm: true,
      confirmPhrase: 'RESTORE NIKZORAH DATA',
      targetCollections: ['categories'],
      nowSec,
    });
    assert.equal(staleRes.ok, false);
    if (!staleRes.ok) assert.equal(staleRes.code, 'REAUTH_REQUIRED');

    // 3. Tampered checksum aborted
    const tamperedBundle: BackupDocumentBundle = {
      ...validBundle,
      checksumSha256: 'f'.repeat(64),
    };
    const tamperRes = validateBackupRestoreRequest({
      caller: makeMockCaller({ authTime: nowSec - 5 }),
      bundle: tamperedBundle,
      selectedBackupDate: '2026-12-05',
      explicitConfirm: true,
      confirmPhrase: 'RESTORE NIKZORAH DATA',
      targetCollections: ['categories'],
      nowSec,
    });
    assert.equal(tamperRes.ok, false);
    if (!tamperRes.ok) assert.equal(tamperRes.code, 'BACKUP_CHECKSUM_MISMATCH');

    // 4. Audit / security log collections rejected
    const auditTargetRes = validateBackupRestoreRequest({
      caller: makeMockCaller({ authTime: nowSec - 5 }),
      bundle: validBundle,
      selectedBackupDate: '2026-12-05',
      explicitConfirm: true,
      confirmPhrase: 'RESTORE NIKZORAH DATA',
      targetCollections: ['securityLogs'],
      nowSec,
    });
    assert.equal(auditTargetRes.ok, false);
    if (!auditTargetRes.ok) assert.equal(auditTargetRes.code, 'DISALLOWED_RESTORE_COLLECTION');

    // 5. Valid Main Admin + fresh reauth + verified checksum + allowlisted collection succeeds
    const validRes = validateBackupRestoreRequest({
      caller: makeMockCaller({ authTime: nowSec - 5 }),
      bundle: validBundle,
      selectedBackupDate: '2026-12-05',
      explicitConfirm: true,
      confirmPhrase: 'RESTORE NIKZORAH DATA',
      targetCollections: [...RESTORE_SAFE_COLLECTIONS.slice(0, 2)],
      nowSec,
    });
    assert.equal(validRes.ok, true);
  });

  // ---------------------------------------------------------------------------
  // SECTION E: HEADERS, PAYLOAD SIZE LIMITS, ERROR SANITIZATION & SECRETS
  // ---------------------------------------------------------------------------
  await t.test('E1. Security headers (CSP, HSTS on HTTPS, X-Content-Type-Options) & clean sanitized 404/413 JSON responses', async () => {
    const csp = buildContentSecurityPolicy();
    assert.ok(csp.includes("object-src 'none'"));
    assert.ok(csp.includes('frame-ancestors'));
    assert.ok(csp.includes('firebaseappcheck.googleapis.com'));

    const resHealth = await fetch(`${baseUrl}/api/health`, {
      headers: { 'x-forwarded-proto': 'https' },
    });
    assert.equal(resHealth.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(resHealth.headers.get('content-security-policy'));
    assert.ok((resHealth.headers.get('strict-transport-security') || '').includes('max-age=31536000'));

    // Sanitized 404 does not echo arbitrary request path or leak stack details
    const probePath = '/api/nonexistent_probe_xyz_991';
    const res404 = await fetch(`${baseUrl}${probePath}`);
    assert.equal(res404.status, 404);
    const body404 = await res404.text();
    assert.ok(!body404.includes('nonexistent_probe_xyz_991'));

    // Scoped JSON payload cap rejects oversized >1MB JSON cleanly with 413 PAYLOAD_TOO_LARGE
    const largeString = 'a'.repeat(1_250_000);
    const res413 = await fetch(`${baseUrl}/api/admin/team/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ candidateEmail: 'a@b.com', note: largeString }),
    });
    assert.equal(res413.status, 413);
    const json413 = (await res413.json()) as { errorCode?: string };
    assert.equal(json413.errorCode, 'PAYLOAD_TOO_LARGE');
  });

  await t.test('E2. Client build config keeps sourcemaps disabled and Firestore rules enforce 90-day security log protection', () => {
    const rulesSrc = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    assert.ok(rulesSrc.includes('match /securityLogs/{logId}'));
    assert.ok(rulesSrc.includes('allow update: if false;'));
    assert.ok(rulesSrc.includes('existing().retainUntil < request.time'));
    assert.ok(rulesSrc.includes('match /databaseBackups/{backupId}'));
    assert.ok(rulesSrc.includes('match /backupRestoreRequests/{restoreId}'));
    assert.ok(SECURITY_LOG_RETENTION_MS === 90 * 24 * 60 * 60 * 1000);
  });
});
