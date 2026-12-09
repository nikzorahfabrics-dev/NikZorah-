import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { NextFunction, Request as ExpressRequest, Response as ExpressResponse } from 'express';

import { createApiApp } from '../server/app.js';
import {
  firebaseConfig,
  resetAdminSessionRevocationsForTests,
} from '../server/aiProductAssistant.js';
import { handleCustomerResetLockout } from '../server/customerAuthSecurity.js';
import {
  executeCreateCustomerOrder,
  setCreateOrderTxRunnerForTests,
  type OrderCreateTxContext,
} from '../server/customerOrders.js';
import {
  detectMagicMediaType,
  handleMediaChunkUpload,
  handleMediaUpload,
} from '../server/mediaUpload.js';
import {
  createAppCheckMiddleware,
  createRateLimiter,
  isSignupCaptchaEnforced,
  verifyAppCheckJwt,
  verifyRecaptchaToken,
} from '../server/securityMiddleware.js';
import { PRIMARY_ADMIN_EMAIL } from '../shared/businessPolicy.js';

let server: http.Server;
let baseUrl = '';

async function startServer(): Promise<void> {
  const app = createApiApp();
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
}

async function stopServer(): Promise<void> {
  if (!server) return;
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
}

function makeSignedRs256Token(params: {
  kid: string;
  privateKey: string;
  projectId: string;
  uid: string;
  email: string;
  authTime: number;
}): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: params.kid, typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      aud: params.projectId,
      iss: `https://securetoken.google.com/${params.projectId}`,
      sub: params.uid,
      email: params.email,
      email_verified: true,
      iat: nowSec - 5,
      auth_time: params.authTime,
      exp: nowSec + 3600,
      firebase: { sign_in_provider: 'password' },
    })
  ).toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${payload}`);
  signer.end();
  return `${header}.${payload}.${signer.sign(params.privateKey).toString('base64url')}`;
}

test('NikZorah Comprehensive Security Remediation Suite', async (t) => {
  await startServer();
  t.after(async () => {
    resetAdminSessionRevocationsForTests();
    setCreateOrderTxRunnerForTests(null);
    await stopServer();
  });

  const testKid = 'remediation-rsa-kid';
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  await t.test('1. Admin 8-hour expiration + server-side logout revocation', async () => {
    resetAdminSessionRevocationsForTests();
    const origProjectId = firebaseConfig.projectId;
    const projectId = origProjectId || 'test-project';
    firebaseConfig.projectId = projectId;
    const origFetch = globalThis.fetch;

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://www.googleapis.com/robot/v1/metadata/x509/')) {
        return new Response(JSON.stringify({ [testKid]: publicKey }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'cache-control': 'max-age=3600' },
        });
      }
      return origFetch(input, init);
    }) as typeof globalThis.fetch;

    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const staleToken = makeSignedRs256Token({
        kid: testKid,
        privateKey,
        projectId,
        uid: 'admin_1',
        email: PRIMARY_ADMIN_EMAIL,
        authTime: nowSec - (8 * 3600 + 60),
      });
      const expiredResp = await origFetch(`${baseUrl}/api/admin/auth/verify`, {
        headers: { Authorization: `Bearer ${staleToken}` },
      });
      assert.equal(expiredResp.status, 401);
      const expiredBody = (await expiredResp.json()) as { code?: string };
      assert.equal(expiredBody.code, 'ADMIN_SESSION_EXPIRED');

      const validToken = makeSignedRs256Token({
        kid: testKid,
        privateKey,
        projectId,
        uid: 'admin_2',
        email: PRIMARY_ADMIN_EMAIL,
        authTime: nowSec - 120,
      });
      const okResp = await origFetch(`${baseUrl}/api/admin/auth/verify`, {
        headers: { Authorization: `Bearer ${validToken}` },
      });
      assert.equal(okResp.status, 200);

      const logoutResp = await origFetch(`${baseUrl}/api/admin/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${validToken}` },
      });
      assert.equal(logoutResp.status, 200);

      const afterLogoutResp = await origFetch(`${baseUrl}/api/admin/auth/verify`, {
        headers: { Authorization: `Bearer ${validToken}` },
      });
      assert.equal(afterLogoutResp.status, 401);
      const afterLogoutBody = (await afterLogoutResp.json()) as { code?: string };
      assert.equal(afterLogoutBody.code, 'ADMIN_SESSION_REVOKED');
    } finally {
      globalThis.fetch = origFetch;
      firebaseConfig.projectId = origProjectId;
      resetAdminSessionRevocationsForTests();
    }
  });

  await t.test('2. Retired customer OTP routes return 410 OTP_FLOW_RETIRED and lockout reset requires Admin', async () => {
    const startResp = await fetch(`${baseUrl}/api/customer/auth/challenge/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ flowId: 'x' }),
    });
    assert.equal(startResp.status, 410);
    assert.equal(((await startResp.json()) as { code?: string }).code, 'OTP_FLOW_RETIRED');

    const verifyResp = await fetch(`${baseUrl}/api/customer/auth/challenge/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challengeId: 'y' }),
    });
    assert.equal(verifyResp.status, 410);
    assert.equal(((await verifyResp.json()) as { code?: string }).code, 'OTP_FLOW_RETIRED');

    // Unauthenticated reset-lockout returns 401
    const unauthReset = await fetch(`${baseUrl}/api/customer/auth/password/reset-lockout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'customer@example.com' }),
    });
    assert.equal(unauthReset.status, 401);

    // Non-admin verified caller attempting reset-lockout returns 403
    const origProjectId = firebaseConfig.projectId;
    const projectId = origProjectId || 'test-project';
    firebaseConfig.projectId = projectId;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://www.googleapis.com/robot/v1/metadata/x509/')) {
        return new Response(JSON.stringify({ [testKid]: publicKey }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'cache-control': 'max-age=3600' },
        });
      }
      return origFetch(input, init);
    }) as typeof globalThis.fetch;

    try {
      const custToken = makeSignedRs256Token({
        kid: testKid,
        privateKey,
        projectId,
        uid: 'cust_non_admin',
        email: 'customer@example.com',
        authTime: Math.floor(Date.now() / 1000) - 30,
      });

      let capturedStatus = 0;
      const mockReq = {
        headers: { authorization: `Bearer ${custToken}` },
        body: { email: 'victim@example.com' },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
      } as unknown as ExpressRequest;
      const mockRes = {
        status(code: number) {
          capturedStatus = code;
          return this;
        },
        json() {
          return this;
        },
      } as unknown as ExpressResponse;

      await handleCustomerResetLockout(mockReq, mockRes);
      assert.equal(capturedStatus, 403);
    } finally {
      globalThis.fetch = origFetch;
      firebaseConfig.projectId = origProjectId;
    }
  });

  await t.test('3. Client bundle has zero Main Admin bypass helpers and zero customer sendEmailVerification calls', () => {
    const authPages = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/AuthPages.tsx'), 'utf8');
    const appCtx = fs.readFileSync(path.resolve(process.cwd(), 'src/contexts/AppContext.tsx'), 'utf8');
    const adminDash = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/admin/AdminDashboardPage.tsx'), 'utf8');

    assert.doesNotMatch(authPages, /\bsendEmailVerification\b/);
    assert.doesNotMatch(appCtx, /\bsendEmailVerification\b/);
    assert.doesNotMatch(adminDash, /\bisMainAdminEmail\b/);
    assert.doesNotMatch(appCtx, /\bisMainAdminEmail\b/);
  });

  await t.test('4. App Check and CAPTCHA fail closed when enforcement is enabled without valid tokens or secrets', async () => {
    const origNodeEnv = process.env.NODE_ENV;
    const origAppCheck = process.env.ENFORCE_APP_CHECK;
    const origProjNum = process.env.FIREBASE_PROJECT_NUMBER;
    const origProjId = process.env.FIREBASE_PROJECT_ID;
    const origCaptcha = process.env.ENFORCE_SIGNUP_CAPTCHA;
    const origCaptchaSecret = process.env.RECAPTCHA_SECRET_KEY;

    try {
      process.env.ENFORCE_APP_CHECK = 'true';
      process.env.FIREBASE_PROJECT_NUMBER = '';
      process.env.FIREBASE_PROJECT_ID = '';

      const missingConfig = await verifyAppCheckJwt('some.jwt.token', { projectNumber: '', projectId: '' });
      assert.equal(missingConfig.valid, false);

      let missingHeaderStatus = 0;
      const mw = createAppCheckMiddleware({ enforcedOverride: true });
      mw(
        { headers: {}, path: '/orders/create', originalUrl: '/api/orders/create', socket: {} } as unknown as ExpressRequest,
        {
          status(code: number) {
            missingHeaderStatus = code;
            return this;
          },
          json() {
            return this;
          },
        } as unknown as ExpressResponse,
        (() => {}) as NextFunction
      );
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(missingHeaderStatus, 401);

      let badTokenStatus = 0;
      mw(
        { headers: { 'x-firebase-appcheck': 'fake.jwt.token' }, path: '/orders/create', originalUrl: '/api/orders/create', socket: {} } as unknown as ExpressRequest,
        {
          status(code: number) {
            badTokenStatus = code;
            return this;
          },
          json() {
            return this;
          },
        } as unknown as ExpressResponse,
        (() => {}) as NextFunction
      );
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(badTokenStatus, 403);

      process.env.NODE_ENV = 'production';
      process.env.ENFORCE_SIGNUP_CAPTCHA = 'true';
      delete process.env.RECAPTCHA_SECRET_KEY;
      assert.equal(isSignupCaptchaEnforced(), true);

      const captchaResult = await verifyRecaptchaToken({ token: 'dummy-captcha-token', remoteIp: '127.0.0.1' });
      assert.equal(captchaResult.ok, false);
      assert.equal(captchaResult.code, 'CAPTCHA_NOT_CONFIGURED');
    } finally {
      process.env.NODE_ENV = origNodeEnv;
      if (origAppCheck === undefined) delete process.env.ENFORCE_APP_CHECK;
      else process.env.ENFORCE_APP_CHECK = origAppCheck;
      if (origProjNum === undefined) delete process.env.FIREBASE_PROJECT_NUMBER;
      else process.env.FIREBASE_PROJECT_NUMBER = origProjNum;
      if (origProjId === undefined) delete process.env.FIREBASE_PROJECT_ID;
      else process.env.FIREBASE_PROJECT_ID = origProjId;
      if (origCaptcha === undefined) delete process.env.ENFORCE_SIGNUP_CAPTCHA;
      else process.env.ENFORCE_SIGNUP_CAPTCHA = origCaptcha;
      if (origCaptchaSecret === undefined) delete process.env.RECAPTCHA_SECRET_KEY;
      else process.env.RECAPTCHA_SECRET_KEY = origCaptchaSecret;
    }
  });

  await t.test('5. SVG uploads and SVG magic bytes are rejected across direct and chunked upload handlers', async () => {
    const svgPayload = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    assert.equal(detectMagicMediaType(svgPayload), null);

    // Mock Admin auth for upload endpoint HTTP rejection check
    const origProjectId = firebaseConfig.projectId;
    const projectId = origProjectId || 'test-project';
    firebaseConfig.projectId = projectId;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://www.googleapis.com/robot/v1/metadata/x509/')) {
        return new Response(JSON.stringify({ [testKid]: publicKey }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'cache-control': 'max-age=3600' },
        });
      }
      return origFetch(input, init);
    }) as typeof globalThis.fetch;

    try {
      const adminToken = makeSignedRs256Token({
        kid: testKid,
        privateKey,
        projectId,
        uid: 'admin_svg_test',
        email: PRIMARY_ADMIN_EMAIL,
        authTime: Math.floor(Date.now() / 1000) - 30,
      });

      const fdDirect = new FormData();
      fdDirect.append('file', new Blob([svgPayload], { type: 'image/svg+xml' }), 'xss.svg');
      const directResp = await origFetch(`${baseUrl}/api/media/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: fdDirect,
      });
      assert.equal(directResp.status, 415);

      const fdChunk = new FormData();
      fdChunk.append('uploadId', 'chunk_svg_test_01');
      fdChunk.append('chunkIndex', '0');
      fdChunk.append('totalChunks', '1');
      fdChunk.append('fileName', 'spoofed.svg');
      fdChunk.append('mimeType', 'image/png');
      fdChunk.append('chunk', new Blob([svgPayload], { type: 'image/png' }), 'spoofed.svg');
      const chunkResp = await origFetch(`${baseUrl}/api/media/upload-chunk`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: fdChunk,
      });
      assert.equal(chunkResp.status, 415);
      assert.equal(typeof handleMediaUpload, 'function');
      assert.equal(typeof handleMediaChunkUpload, 'function');
    } finally {
      globalThis.fetch = origFetch;
      firebaseConfig.projectId = origProjectId;
    }
  });

  await t.test('6. Transactional POST /api/orders/create enforces stock atomicity, pricing, status lock, idempotency & payment flags', async () => {
    const productsDb = new Map<string, Record<string, unknown>>([
      [
        'prod_silk_1',
        {
          id: 'prod_silk_1',
          code: 'NZ-SLK-01',
          nameEn: 'Pure Raw Silk Suit',
          retailPrice: 12000,
          salePrice: 9500,
          stockQuantity: 3,
          published: true,
          isPreOrder: false,
        },
      ],
    ]);
    const ordersDb = new Map<string, Record<string, unknown>>();
    const idempDb = new Map<string, Record<string, unknown>>();

    const makeTxRunner = () => {
      return async <T>(fn: (tx: OrderCreateTxContext) => Promise<T>): Promise<T> => {
        const ctx: OrderCreateTxContext = {
          async getIdempotency(keyDocId) {
            return idempDb.get(keyDocId) || null;
          },
          async getUser() {
            return { role: 'customer', accountStatus: 'active' };
          },
          async getProduct(productId) {
            return productsDb.get(productId) || null;
          },
          async findCouponByCode() {
            return null;
          },
          decrementProductStock(productId, newStock) {
            const p = productsDb.get(productId)!;
            p.stockQuantity = newStock;
          },
          createOrder(orderId, orderData) {
            ordersDb.set(orderId, orderData);
          },
          setIdempotency(keyDocId, payload) {
            idempDb.set(keyDocId, payload);
          },
        };
        return fn(ctx);
      };
    };

    const runTx = makeTxRunner();

    // Price tampering attempt fails
    const tampered = await executeCreateCustomerOrder({
      callerUid: 'cust_order_1',
      callerEmail: 'cust@example.com',
      runTransaction: runTx,
      input: {
        idempotencyKey: 'idem_tamper_1',
        customerName: 'Ayesha Khan',
        phone: '03001234567',
        city: 'Lahore',
        address: 'House 12, Model Town',
        paymentMethod: 'COD',
        items: [{ productId: 'prod_silk_1', quantity: 1, unitPrice: 100 }],
      },
    });
    assert.equal(tampered.ok, false);
    if (!tampered.ok) assert.equal(tampered.code, 'PRICE_TAMPERING_DETECTED');

    // Disabled payment method (Card while FEATURE_STRIPE=false) rejected
    const disabledPay = await executeCreateCustomerOrder({
      callerUid: 'cust_order_1',
      callerEmail: 'cust@example.com',
      runTransaction: runTx,
      input: {
        idempotencyKey: 'idem_disabled_pay',
        customerName: 'Ayesha Khan',
        phone: '03001234567',
        city: 'Lahore',
        address: 'House 12, Model Town',
        paymentMethod: 'Card',
        items: [{ productId: 'prod_silk_1', quantity: 1 }],
      },
    });
    assert.equal(disabledPay.ok, false);
    if (!disabledPay.ok) assert.equal(disabledPay.code, 'PAYMENT_METHOD_DISABLED');

    // Valid order decrements stock from 3 -> 1 and locks status Pending/Unpaid
    const created = await executeCreateCustomerOrder({
      callerUid: 'cust_order_1',
      callerEmail: 'cust@example.com',
      runTransaction: runTx,
      input: {
        idempotencyKey: 'idem_valid_1',
        customerName: 'Ayesha Khan',
        phone: '03001234567',
        city: 'Lahore',
        address: 'House 12, Model Town',
        paymentMethod: 'COD',
        items: [{ productId: 'prod_silk_1', quantity: 2 }],
      },
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    assert.equal(created.replayed, false);
    assert.equal(created.subtotal, 19000);
    assert.equal(created.deliveryCharges, 300);
    assert.equal(created.total, 19300);
    assert.equal(created.orderStatus, 'Pending');
    assert.equal(created.paymentStatus, 'Unpaid');
    assert.equal(productsDb.get('prod_silk_1')?.stockQuantity, 1);

    // Idempotent replay returns same orderId without double-decrementing stock
    const replayed = await executeCreateCustomerOrder({
      callerUid: 'cust_order_1',
      callerEmail: 'cust@example.com',
      runTransaction: runTx,
      input: {
        idempotencyKey: 'idem_valid_1',
        customerName: 'Ayesha Khan',
        phone: '03001234567',
        city: 'Lahore',
        address: 'House 12, Model Town',
        paymentMethod: 'COD',
        items: [{ productId: 'prod_silk_1', quantity: 2 }],
      },
    });
    assert.equal(replayed.ok, true);
    if (replayed.ok) {
      assert.equal(replayed.replayed, true);
      assert.equal(replayed.orderId, created.orderId);
    }
    assert.equal(productsDb.get('prod_silk_1')?.stockQuantity, 1);

    // Exceeding remaining stock (request 2 when 1 left) returns 409 INSUFFICIENT_STOCK
    const outOfStock = await executeCreateCustomerOrder({
      callerUid: 'cust_order_1',
      callerEmail: 'cust@example.com',
      runTransaction: runTx,
      input: {
        idempotencyKey: 'idem_oos_1',
        customerName: 'Ayesha Khan',
        phone: '03001234567',
        city: 'Lahore',
        address: 'House 12, Model Town',
        paymentMethod: 'COD',
        items: [{ productId: 'prod_silk_1', quantity: 2 }],
      },
    });
    assert.equal(outOfStock.ok, false);
    if (!outOfStock.ok) {
      assert.equal(outOfStock.status, 409);
      assert.equal(outOfStock.code, 'INSUFFICIENT_STOCK');
    }
  });

  await t.test('7. Cron backup route /api/admin/backups/cron enforces CRON_SECRET and BACKUP_EXPORT_PASSPHRASE', async () => {
    const origCron = process.env.CRON_SECRET;
    const origBackupCron = process.env.BACKUP_CRON_SECRET;
    const origPass = process.env.BACKUP_EXPORT_PASSPHRASE;

    try {
      delete process.env.CRON_SECRET;
      delete process.env.BACKUP_CRON_SECRET;
      delete process.env.BACKUP_EXPORT_PASSPHRASE;

      // Unconfigured secret -> 503
      const disabledResp = await fetch(`${baseUrl}/api/admin/backups/cron`);
      assert.equal(disabledResp.status, 503);
      assert.equal(((await disabledResp.json()) as { code?: string }).code, 'CRON_BACKUP_DISABLED');

      process.env.CRON_SECRET = 'cron-secret-test-value-32chars-01';
      // Wrong bearer token -> 401
      const wrongResp = await fetch(`${baseUrl}/api/admin/backups/cron`, {
        headers: { Authorization: 'Bearer wrong-token' },
      });
      assert.equal(wrongResp.status, 401);

      // Valid secret without passphrase -> 503 BACKUP_ENCRYPTION_REQUIRED (plaintext never stored)
      const noPassResp = await fetch(`${baseUrl}/api/admin/backups/cron`, {
        headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
      });
      assert.equal(noPassResp.status, 503);
      assert.equal(((await noPassResp.json()) as { code?: string }).code, 'BACKUP_ENCRYPTION_REQUIRED');

      // Valid secret + passphrase -> 200 encrypted backup metadata
      process.env.BACKUP_EXPORT_PASSPHRASE = 'StrongBackupPassphrase!2026';
      const okResp = await fetch(`${baseUrl}/api/admin/backups/cron`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
      });
      assert.equal(okResp.status, 200);
      const okJson = (await okResp.json()) as { ok?: boolean; encrypted?: boolean; backupId?: string };
      assert.equal(okJson.ok, true);
      assert.equal(okJson.encrypted, true);
      assert.ok(okJson.backupId?.startsWith('bkp_'));
    } finally {
      if (origCron === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = origCron;
      if (origBackupCron === undefined) delete process.env.BACKUP_CRON_SECRET;
      else process.env.BACKUP_CRON_SECRET = origBackupCron;
      if (origPass === undefined) delete process.env.BACKUP_EXPORT_PASSPHRASE;
      else process.env.BACKUP_EXPORT_PASSPHRASE = origPass;
    }
  });

  await t.test('8. Rate limiter invokes distributedCounterOverride hook and enforces 429 across instances', async () => {
    let sharedHits = 0;
    const limiter = createRateLimiter({
      name: 'remediation_dist_test',
      windowMs: 60_000,
      maxRequests: 2,
      distributedCounterOverride: async () => {
        sharedHits += 1;
        return sharedHits;
      },
    });

    const runOne = async (): Promise<number> => {
      let status = 200;
      await new Promise<void>((resolve) => {
        limiter(
          { headers: {}, originalUrl: '/api/orders/create', socket: { remoteAddress: '10.0.0.1' } } as unknown as ExpressRequest,
          {
            setHeader() {},
            status(code: number) {
              status = code;
              return this;
            },
            json() {
              resolve();
              return this;
            },
          } as unknown as ExpressResponse,
          (() => resolve()) as NextFunction
        );
      });
      return status;
    };

    assert.equal(await runOne(), 200);
    assert.equal(await runOne(), 200);
    assert.equal(await runOne(), 429);
  });
});
