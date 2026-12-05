import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';

import { createApiApp } from '../server/app.js';
import { buildAdminSlotsSummary, validateNewAdminCandidate } from '../server/adminTeam.js';
import { validateAuthoritativeCheckout } from '../server/checkoutSecurity.js';
import {
  isValidHttpsBlobUrl,
  verifyWhatsAppWebhookSignature,
} from '../server/securityMiddleware.js';
import {
  MAX_ADMINS,
  MAX_SECONDARY_ADMINS,
  PRIMARY_ADMIN_EMAIL,
  isAuthorizedAdminEmail,
  isMainAdminEmail,
  isValidAsciiEmail,
  normalizeEmail,
  parseAdditionalAdminEmailsFromEnv,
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

test('Part 1 Security Suite', async (t) => {
  await startTestServer();
  t.after(async () => {
    await stopTestServer();
  });

  await t.test('1. Unauthenticated requests rejected with 401 on protected endpoints', async () => {
    const protectedEndpoints: Array<{ method: string; path: string; body?: unknown }> = [
      { method: 'GET', path: '/api/admin/auth/verify' },
      { method: 'GET', path: '/api/admin/team' },
      { method: 'POST', path: '/api/admin/team/requests', body: { candidateEmail: 'a@example.com' } },
      { method: 'POST', path: '/api/admin/products', body: {} },
      { method: 'GET', path: '/api/integrations/status' },
      { method: 'GET', path: '/api/whatsapp/collection-updates' },
      {
        method: 'POST',
        path: '/api/orders/validate-checkout',
        body: { idempotencyKey: '12345678', items: [{ productId: 'p1', quantity: 1 }] },
      },
      { method: 'POST', path: '/api/payments/initiate', body: { paymentMethod: 'COD' } },
    ];

    for (const ep of protectedEndpoints) {
      const resp = await fetch(`${baseUrl}${ep.path}`, {
        method: ep.method,
        headers: ep.body ? { 'Content-Type': 'application/json' } : undefined,
        body: ep.body ? JSON.stringify(ep.body) : undefined,
      });
      assert.equal(resp.status, 401, `${ep.method} ${ep.path} must return 401 without token`);
      const json = (await resp.json()) as Record<string, unknown>;
      assert.equal('diagnostics' in json, false, `${ep.path} must never leak diagnostics`);
    }
  });

  await t.test('2. Forged alg=none & malformed Bearer tokens rejected with 401 and zero diagnostics', async () => {
    const algNoneHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const forgedPayload = Buffer.from(
      JSON.stringify({
        email: PRIMARY_ADMIN_EMAIL,
        email_verified: true,
        sub: 'forged-uid',
        exp: Math.floor(Date.now() / 1000) + 3600,
      })
    ).toString('base64url');
    const forgedAlgNoneToken = `${algNoneHeader}.${forgedPayload}.`;

    for (const badToken of [forgedAlgNoneToken, 'not.a.jwt', 'eyJbad.eyJbad.sig']) {
      const resp = await fetch(`${baseUrl}/api/admin/auth/verify`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${badToken}` },
      });
      assert.equal(resp.status, 401);
      const body = (await resp.json()) as Record<string, unknown>;
      assert.equal(body.authorized, false);
      assert.equal('diagnostics' in body, false);
      assert.equal('restEndpoint' in body, false);
      assert.equal('dbPath' in body, false);
    }
  });

  await t.test('3. Security headers set cleanly and X-Frame-Options omitted for preview iframe', async () => {
    const resp = await fetch(`${baseUrl}/api/health`);
    assert.equal(resp.status, 200);
    assert.equal(resp.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(resp.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(resp.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
    assert.equal(resp.headers.get('x-frame-options'), null);
  });

  await t.test('4. Strict ASCII email validation rejects homoglyphs & env helper caps Secondary Admins at 3', () => {
    assert.equal(isMainAdminEmail(PRIMARY_ADMIN_EMAIL), true);
    assert.equal(isMainAdminEmail(` ${PRIMARY_ADMIN_EMAIL.toUpperCase()} `), true);

    // Cyrillic 'о' (U+043E) homoglyph attack
    const homoglyph = 'nikzorahgroupofc\u043Empanies@gmail.com';
    assert.equal(isValidAsciiEmail(homoglyph), false);
    assert.equal(normalizeEmail(homoglyph), '');
    assert.equal(isMainAdminEmail(homoglyph), false);

    // Control char / whitespace rejection
    assert.equal(normalizeEmail('admin@nikzorah.com\n'), '');
    assert.equal(normalizeEmail('admin\0@nikzorah.com'), '');
    assert.equal(normalizeEmail('admin @nikzorah.com'), '');

    const parsed = parseAdditionalAdminEmailsFromEnv(
      `${PRIMARY_ADMIN_EMAIL}, sec1@example.com, sec2@example.com, sec3@example.com, sec4@example.com, bad\u0430@example.com`
    );
    assert.deepEqual(parsed.emails, ['sec1@example.com', 'sec2@example.com', 'sec3@example.com']);
    assert.equal(parsed.emails.length, MAX_SECONDARY_ADMINS);
    assert.equal(parsed.truncatedCount, 1);
    assert.equal(parsed.ignoredInvalidCount, 1);
    assert.equal(isAuthorizedAdminEmail('sec2@example.com', parsed.emails), true);
    assert.equal(isAuthorizedAdminEmail('sec4@example.com', parsed.emails), false);
  });

  await t.test('5. Four-Admin governance strictly enforces 1 Main + max 3 Secondary & rejects 5th Admin', () => {
    const emptySlots = buildAdminSlotsSummary([]);
    assert.equal(emptySlots.length, MAX_ADMINS);
    assert.equal(emptySlots[0].email, PRIMARY_ADMIN_EMAIL);
    assert.equal(emptySlots[0].immutable, true);
    assert.equal(emptySlots[1].email, null);
    assert.equal(emptySlots[2].email, null);
    assert.equal(emptySlots[3].email, null);

    // Reject requesting Main Admin
    const mainReq = validateNewAdminCandidate({
      candidateEmailRaw: PRIMARY_ADMIN_EMAIL,
      existingSecondaryEmails: [],
    });
    assert.equal(mainReq.ok, false);
    if (!mainReq.ok) assert.equal(mainReq.code, 'CANNOT_REQUEST_MAIN_ADMIN');

    // Allow up to 3 Secondary Admins cleanly
    const secCheck = validateNewAdminCandidate({
      candidateEmailRaw: 'manager2@example.com',
      existingSecondaryEmails: ['manager1@example.com'],
    });
    assert.equal(secCheck.ok, true);

    // Strictly reject 5th Admin (1 Main + 3 Secondary already active)
    const fifthCheck = validateNewAdminCandidate({
      candidateEmailRaw: 'fifthadmin@example.com',
      existingSecondaryEmails: [
        'admin2@example.com',
        'admin3@example.com',
        'admin4@example.com',
      ],
    });
    assert.equal(fifthCheck.ok, false);
    if (!fifthCheck.ok) {
      assert.equal(fifthCheck.status, 409);
      assert.equal(fifthCheck.code, 'MAX_ADMIN_LIMIT_REACHED');
    }
  });

  await t.test('6. Authoritative checkout rejects price tampering, spoofed discounts & computes delivery fees', async () => {
    const mockProductLookup = async (productId: string) => {
      if (productId === 'lawn_suit_1') {
        return {
          id: 'lawn_suit_1',
          published: true,
          retailPrice: 4500,
          salePrice: 3900,
          stockQuantity: 10,
          isPreOrder: false,
          effectiveUnitPrice: 3900,
        };
      }
      return null;
    };

    const mockCouponLookup = async (couponCode: string, subtotalPkr: number) => {
      if (couponCode === 'VIP10') {
        return { valid: true, discountAmount: Math.round(subtotalPkr * 0.1), code: 'VIP10' };
      }
      return { valid: false, discountAmount: 0, error: 'Invalid coupon.' };
    };

    // Attempted unitPrice tampering (sending PKR 1 instead of PKR 3900)
    const tamperedPrice = await validateAuthoritativeCheckout({
      items: [{ productId: 'lawn_suit_1', unitPrice: 1, quantity: 1 }],
      idToken: 'mock',
      productLookup: mockProductLookup,
      couponLookup: mockCouponLookup,
    });
    assert.equal(tamperedPrice.ok, false);
    if (!tamperedPrice.ok) assert.equal(tamperedPrice.code, 'PRICE_TAMPERING_DETECTED');

    // Attempted unverified discount without coupon code
    const spoofedDiscount = await validateAuthoritativeCheckout({
      items: [{ productId: 'lawn_suit_1', quantity: 1 }],
      clientDiscountAmount: 1000,
      idToken: 'mock',
      productLookup: mockProductLookup,
      couponLookup: mockCouponLookup,
    });
    assert.equal(spoofedDiscount.ok, false);
    if (!spoofedDiscount.ok) assert.equal(spoofedDiscount.code, 'UNVERIFIED_DISCOUNT_REJECTED');

    // Valid checkout (<5 units -> PKR 300 delivery)
    const validUnder5 = await validateAuthoritativeCheckout({
      items: [{ productId: 'lawn_suit_1', quantity: 2 }],
      couponCode: 'VIP10',
      idToken: 'mock',
      productLookup: mockProductLookup,
      couponLookup: mockCouponLookup,
    });
    assert.equal(validUnder5.ok, true);
    if (validUnder5.ok) {
      assert.equal(validUnder5.breakdown.productTotal, 7800);
      assert.equal(validUnder5.breakdown.discountAmount, 780);
      assert.equal(validUnder5.breakdown.deliveryCharges, 300);
      assert.equal(validUnder5.breakdown.grandTotal, 7320);
    }

    // Valid checkout (>=5 units -> Free delivery)
    const validFreeShipping = await validateAuthoritativeCheckout({
      items: [{ productId: 'lawn_suit_1', quantity: 5 }],
      idToken: 'mock',
      productLookup: mockProductLookup,
      couponLookup: mockCouponLookup,
    });
    assert.equal(validFreeShipping.ok, true);
    if (validFreeShipping.ok) {
      assert.equal(validFreeShipping.breakdown.deliveryCharges, 0);
      assert.equal(validFreeShipping.breakdown.grandTotal, 19500);
    }
  });

  await t.test('7. WhatsApp webhook HMAC-SHA256 verification blocks forged/missing signatures', async () => {
    const prevToken = process.env.WHATSAPP_ACCESS_TOKEN;
    const prevPhone = process.env.WHATSAPP_PHONE_NUMBER_ID;
    const prevSecret = process.env.WHATSAPP_APP_SECRET;

    process.env.WHATSAPP_ACCESS_TOKEN = 'test_wa_token';
    process.env.WHATSAPP_PHONE_NUMBER_ID = 'test_wa_phone';
    process.env.WHATSAPP_APP_SECRET = 'super_secret_meta_app_key';

    try {
      const payloadStr = JSON.stringify({ entry: [] });
      const rawBuf = Buffer.from(payloadStr, 'utf8');
      const validSig =
        'sha256=' +
        crypto
          .createHmac('sha256', process.env.WHATSAPP_APP_SECRET)
          .update(rawBuf)
          .digest('hex');

      assert.equal(
        verifyWhatsAppWebhookSignature(rawBuf, validSig, process.env.WHATSAPP_APP_SECRET).valid,
        true
      );
      assert.equal(
        verifyWhatsAppWebhookSignature(rawBuf, 'sha256=' + '0'.repeat(64), process.env.WHATSAPP_APP_SECRET)
          .valid,
        false
      );

      // Tampered signature over HTTP must return 401
      const badResp = await fetch(`${baseUrl}/api/whatsapp/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': 'sha256=' + 'f'.repeat(64),
        },
        body: payloadStr,
      });
      assert.equal(badResp.status, 401);

      // Valid HMAC signature passes verification
      const okResp = await fetch(`${baseUrl}/api/whatsapp/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': validSig,
        },
        body: payloadStr,
      });
      assert.equal(okResp.status, 200);
    } finally {
      if (prevToken === undefined) delete process.env.WHATSAPP_ACCESS_TOKEN;
      else process.env.WHATSAPP_ACCESS_TOKEN = prevToken;
      if (prevPhone === undefined) delete process.env.WHATSAPP_PHONE_NUMBER_ID;
      else process.env.WHATSAPP_PHONE_NUMBER_ID = prevPhone;
      if (prevSecret === undefined) delete process.env.WHATSAPP_APP_SECRET;
      else process.env.WHATSAPP_APP_SECRET = prevSecret;
    }
  });

  await t.test('8. Tightened CORS rejects untrusted *.vercel.app origins on /api/media/*', async () => {
    const resp = await fetch(`${baseUrl}/api/media/list`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://evil-phish-site.vercel.app',
      },
    });
    assert.equal(resp.status, 401);
    const body = (await resp.json()) as { code?: string };
    assert.equal(body.code, 'CROSS_ORIGIN_REJECTED');
  });

  await t.test('9. SSRF blob URL validator enforces HTTPS and exact Vercel Blob hostname', () => {
    assert.equal(
      isValidHttpsBlobUrl('https://abc123.public.blob.vercel-storage.com/products/suit.webp'),
      true
    );
    assert.equal(
      isValidHttpsBlobUrl('http://abc123.public.blob.vercel-storage.com/products/suit.webp'),
      false
    );
    assert.equal(
      isValidHttpsBlobUrl('https://attacker.com/abc.blob.vercel-storage.com/suit.webp'),
      false
    );
    assert.equal(
      isValidHttpsBlobUrl('https://user:pass@abc.blob.vercel-storage.com/suit.webp'),
      false
    );
    assert.equal(isValidHttpsBlobUrl('https://169.254.169.254/latest/meta-data/'), false);
  });

  await t.test('10. Sliding-window rate limiter enforces HTTP 429 on burst requests', async () => {
    const burstIp = '198.51.100.42';
    let lastStatus = 0;
    let saw429 = false;
    let retryAfterHeader: string | null = null;

    // checkoutLimiter maxRequests = 20 per minute
    for (let i = 0; i < 22; i++) {
      const resp = await fetch(`${baseUrl}/api/orders/validate-checkout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': burstIp,
        },
        body: JSON.stringify({ idempotencyKey: `key-${i}`, items: [] }),
      });
      lastStatus = resp.status;
      if (resp.status === 429) {
        saw429 = true;
        retryAfterHeader = resp.headers.get('retry-after');
        break;
      }
    }

    assert.equal(saw429, true, `Expected HTTP 429 after exceeding rate limit, last status was ${lastStatus}`);
    assert.ok(Number(retryAfterHeader || '0') >= 1);
  });
});
