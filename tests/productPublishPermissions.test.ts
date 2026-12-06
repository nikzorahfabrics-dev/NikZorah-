import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';

import { createApiApp } from '../server/app.js';
import {
  firebaseConfig,
  getFirestoreTargetConfig,
} from '../server/aiProductAssistant.js';
import { PRIMARY_ADMIN_EMAIL } from '../shared/businessPolicy.js';
import { formatFirestoreErrorMessage } from '../src/lib/firebase.js';

const TEST_KID = 'test-kid-publish-perm';
const { publicKey: TEST_PUBLIC_KEY, privateKey: TEST_PRIVATE_KEY } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const { privateKey: SA_PRIVATE_KEY } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

function createSignedFirebaseToken(claims: {
  uid: string;
  email: string;
  emailVerified?: boolean;
  projectId: string;
  authTime?: number;
  expired?: boolean;
}): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: TEST_KID, typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      aud: claims.projectId,
      iss: `https://securetoken.google.com/${claims.projectId}`,
      sub: claims.uid,
      email: claims.email,
      email_verified: claims.emailVerified ?? true,
      iat: nowSec - 30,
      auth_time: claims.authTime ?? nowSec - 15,
      exp: claims.expired ? nowSec - 60 : nowSec + 3600,
      firebase: { sign_in_provider: 'password' },
    })
  ).toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${payload}`);
  signer.end();
  const signature = signer.sign(TEST_PRIVATE_KEY).toString('base64url');
  return `${header}.${payload}.${signature}`;
}

function buildValidProductPayload(imageCount = 3, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const images = Array.from({ length: imageCount }, (_, i) => `https://cdn.example.com/nz/p_${i + 1}.webp`);
  const organizedImages = images.map((url, i) => ({
    url,
    role: i === 0 ? 'Main Product Image' : 'Other Images',
  }));
  const mediaMetadata = images.map((url, i) => ({
    id: `img_${i + 1}`,
    kind: 'image',
    originalUrl: url,
    role: i === 0 ? 'Main Product Image' : 'Other Images',
  }));
  return {
    code: 'NZ-TEST-001',
    nameEn: 'NikZorah Signature Embroidered Lawn Suit',
    productCategory: 'fabrics',
    categorySlug: 'summer-lawn',
    retailPrice: 5500,
    stockQuantity: 15,
    published: true,
    images,
    organizedImages,
    mediaMetadata,
    ...overrides,
  };
}

test('NikZorah Product Publish & Permission Diagnostics Suite', async (t) => {
  const expectedProjectId = 'gen-lang-client-0932102618';
  const expectedDbId = 'ai-studio-1da9843d-c608-447f-9ed9-4d7e707e2093';
  const origProjectId = firebaseConfig.projectId;
  const origDbId = firebaseConfig.firestoreDatabaseId;

  firebaseConfig.projectId = expectedProjectId;
  firebaseConfig.firestoreDatabaseId = expectedDbId;

  const firestoreDocs = new Map<string, { name: string; fields: Record<string, unknown> }>();
  const recordedCommitUrls: string[] = [];
  let forceUserToken403 = false;
  const serviceAccountAccessToken = 'mock_sa_oauth_token_for_tests_only';
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (rawUrl.startsWith('https://www.googleapis.com/robot/v1/metadata/x509/')) {
      return new Response(JSON.stringify({ [TEST_KID]: TEST_PUBLIC_KEY }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'cache-control': 'max-age=3600' },
      });
    }

    if (rawUrl === 'https://oauth2.googleapis.com/token') {
      return new Response(
        JSON.stringify({ access_token: serviceAccountAccessToken, expires_in: 3600, token_type: 'Bearer' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (rawUrl.startsWith('https://firestore.googleapis.com/v1/')) {
      const headers = new Headers(init?.headers || {});
      const authHeader = headers.get('authorization') || '';
      const isServiceAccountCall = authHeader === `Bearer ${serviceAccountAccessToken}`;

      const expectedPrefix = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        expectedProjectId
      )}/databases/${encodeURIComponent(expectedDbId)}/documents`;
      assert.ok(
        rawUrl.startsWith(expectedPrefix),
        `Firestore REST URL must target exact project/database (${expectedPrefix}), got ${rawUrl}`
      );

      if (forceUserToken403 && !isServiceAccountCall) {
        return new Response(
          JSON.stringify({
            error: {
              code: 403,
              status: 'PERMISSION_DENIED',
              message: 'Missing or insufficient permissions.',
            },
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        );
      }

      const tail = rawUrl.slice(expectedPrefix.length);
      const method = (init?.method || 'GET').toUpperCase();

      if (method === 'POST' && tail === ':commit') {
        recordedCommitUrls.push(rawUrl);
        const body = JSON.parse(String(init?.body || '{}')) as {
          writes?: Array<{
            update?: { name: string; fields?: Record<string, unknown> };
            currentDocument?: { exists?: boolean };
            updateMask?: { fieldPaths?: string[] };
            updateTransforms?: Array<{ fieldPath: string; setToServerValue?: string }>;
          }>;
        };
        const nowIso = new Date().toISOString();
        for (const w of body.writes || []) {
          if (!w.update?.name) continue;
          const docName = w.update.name;
          const existing = firestoreDocs.get(docName);
          if (w.currentDocument?.exists === false && existing) {
            return new Response(JSON.stringify({ error: { code: 409, message: 'Already exists' } }), { status: 409 });
          }
          if (w.currentDocument?.exists === true && !existing) {
            return new Response(JSON.stringify({ error: { code: 404, message: 'Not found' } }), { status: 404 });
          }
          const nextFields: Record<string, unknown> = existing ? { ...existing.fields } : {};
          const incoming = w.update.fields || {};
          if (w.updateMask?.fieldPaths && existing) {
            for (const fp of w.updateMask.fieldPaths) {
              if (fp in incoming) nextFields[fp] = incoming[fp];
              else delete nextFields[fp];
            }
          } else {
            Object.assign(nextFields, incoming);
          }
          for (const tr of w.updateTransforms || []) {
            if (tr.setToServerValue === 'REQUEST_TIME') {
              nextFields[tr.fieldPath] = { timestampValue: nowIso };
            }
          }
          firestoreDocs.set(docName, { name: docName, fields: nextFields });
        }
        return new Response(JSON.stringify({ writeResults: [{ updateTime: nowIso }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (method === 'GET' && tail.startsWith('/')) {
        const docKey = decodeURIComponent(tail.slice(1).split('?')[0]);
        const fullName = `projects/${expectedProjectId}/databases/${expectedDbId}/documents/${docKey}`;
        const rec = firestoreDocs.get(fullName);
        if (!rec) {
          return new Response(JSON.stringify({ error: { code: 404, message: 'Not found' } }), { status: 404 });
        }
        return new Response(JSON.stringify(rec), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      if (method === 'DELETE' && tail.startsWith('/')) {
        const docKey = decodeURIComponent(tail.slice(1).split('?')[0]);
        const fullName = `projects/${expectedProjectId}/databases/${expectedDbId}/documents/${docKey}`;
        if (!firestoreDocs.has(fullName)) {
          return new Response(JSON.stringify({ error: { code: 404, message: 'Not found' } }), { status: 404 });
        }
        firestoreDocs.delete(fullName);
        return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    return originalFetch(input, init);
  }) as typeof fetch;

  const app = createApiApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const savedEnv = {
    FIREBASE_SERVICE_ACCOUNT_JSON: process.env.FIREBASE_SERVICE_ACCOUNT_JSON,
    ADDITIONAL_ADMIN_EMAILS: process.env.ADDITIONAL_ADMIN_EMAILS,
  };
  delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  delete process.env.ADDITIONAL_ADMIN_EMAILS;

  t.after(async () => {
    globalThis.fetch = originalFetch;
    firebaseConfig.projectId = origProjectId;
    firebaseConfig.firestoreDatabaseId = origDbId;
    if (savedEnv.FIREBASE_SERVICE_ACCOUNT_JSON === undefined) delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    else process.env.FIREBASE_SERVICE_ACCOUNT_JSON = savedEnv.FIREBASE_SERVICE_ACCOUNT_JSON;
    if (savedEnv.ADDITIONAL_ADMIN_EMAILS === undefined) delete process.env.ADDITIONAL_ADMIN_EMAILS;
    else process.env.ADDITIONAL_ADMIN_EMAILS = savedEnv.ADDITIONAL_ADMIN_EMAILS;
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  const mainAdminToken = createSignedFirebaseToken({
    uid: 'main_admin_uid_1',
    email: PRIMARY_ADMIN_EMAIL,
    emailVerified: true,
    projectId: expectedProjectId,
  });

  let createdProductId = '';

  await t.test('1. Authorized Main Admin creates and publishes product to exact Firebase project/database', async () => {
    const resp = await fetch(`${baseUrl}/api/admin/products`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${mainAdminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ product: buildValidProductPayload(5, { published: true }) }),
    });
    assert.equal(resp.status, 201);
    const body = (await resp.json()) as {
      success: boolean;
      id: string;
      product: Record<string, unknown>;
    };
    assert.equal(body.success, true);
    assert.ok(body.id);
    createdProductId = body.id;
    assert.equal(body.product.published, true);
    assert.equal(body.product.approvalStatus, 'approved');
    assert.equal(body.product.createdBy, 'main_admin_uid_1');
    assert.equal(recordedCommitUrls.length > 0, true);
  });

  await t.test('2. Authorized Admin updates, unpublishes, republishes & preserves up to 50 images', async () => {
    assert.ok(createdProductId);

    const fiftyImagesPayload = buildValidProductPayload(50, {
      retailPrice: 6200,
      stockQuantity: 22,
      published: false,
    });
    const updateResp = await fetch(`${baseUrl}/api/admin/products/${createdProductId}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${mainAdminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ product: fiftyImagesPayload }),
    });
    assert.equal(updateResp.status, 200);
    const updated = (await updateResp.json()) as { success: boolean; product: Record<string, unknown> };
    assert.equal(updated.success, true);
    assert.equal(updated.product.retailPrice, 6200);
    assert.equal(updated.product.stockQuantity, 22);
    assert.equal(updated.product.published, false);
    assert.equal((updated.product.images as string[]).length, 50);

    const publishResp = await fetch(`${baseUrl}/api/admin/products/${createdProductId}/publish`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${mainAdminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ published: true }),
    });
    assert.equal(publishResp.status, 200);
    const pubJson = (await publishResp.json()) as { success: boolean; product: Record<string, unknown> };
    assert.equal(pubJson.success, true);
    assert.equal(pubJson.product.published, true);
    assert.equal(pubJson.product.approvalStatus, 'approved');
    assert.equal((pubJson.product.images as string[]).length, 50);
  });

  await t.test('3. Unauthorized user & unverified email rejected cleanly without leaking internals', async () => {
    const unauthorizedToken = createSignedFirebaseToken({
      uid: 'non_admin_uid',
      email: 'nikzorahfabrics@gmail.com',
      emailVerified: true,
      projectId: expectedProjectId,
    });
    const unverifiedMainToken = createSignedFirebaseToken({
      uid: 'main_admin_unverified',
      email: PRIMARY_ADMIN_EMAIL,
      emailVerified: false,
      projectId: expectedProjectId,
    });

    for (const [token, expectedCode] of [
      [unauthorizedToken, 'ADMIN_EMAIL_REQUIRED'],
      [unverifiedMainToken, 'EMAIL_NOT_VERIFIED'],
    ] as const) {
      const resp = await fetch(`${baseUrl}/api/admin/products`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ product: buildValidProductPayload(2) }),
      });
      assert.equal(resp.status, 403);
      const json = (await resp.json()) as Record<string, unknown>;
      assert.equal(json.code, expectedCode);
      assert.equal('errorDetails' in json, false);
      assert.equal('diagnostics' in json, false);
    }
  });

  await t.test('4. Invalid or expired tokens rejected with HTTP 401 and zero diagnostics', async () => {
    const expiredToken = createSignedFirebaseToken({
      uid: 'main_admin_uid_1',
      email: PRIMARY_ADMIN_EMAIL,
      emailVerified: true,
      projectId: expectedProjectId,
      expired: true,
    });

    for (const badAuth of ['', 'Bearer invalid.token.parts', `Bearer ${expiredToken}`]) {
      const resp = await fetch(`${baseUrl}/api/admin/products/${createdProductId}/publish`, {
        method: 'POST',
        headers: {
          ...(badAuth ? { Authorization: badAuth } : {}),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ published: false }),
      });
      assert.equal(resp.status, 401);
      const body = (await resp.json()) as Record<string, unknown>;
      assert.equal(body.success, false);
      assert.equal('errorDetails' in body, false);
      assert.equal('diagnostics' in body, false);
      assert.equal('restEndpoint' in body, false);
      assert.equal('dbPath' in body, false);
    }
  });

  await t.test('5. Firestore 403 error surfaces unmasked diagnostics & preserves existing product on failure', async () => {
    forceUserToken403 = true;
    try {
      const docKey = `products/${createdProductId}`;
      const beforeSnapshot = JSON.stringify(
        firestoreDocs.get(`projects/${expectedProjectId}/databases/${expectedDbId}/documents/${docKey}`)
      );

      // Update / publish attempt hits Firestore REST 403 when SA not configured
      const failResp = await fetch(`${baseUrl}/api/admin/products/${createdProductId}`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${mainAdminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ product: { retailPrice: 9999 } }),
      });
      assert.equal(failResp.status, 403);
      const failJson = (await failResp.json()) as {
        success: boolean;
        code: string;
        error: string;
        errorDetails: Record<string, unknown>;
      };

      assert.equal(failJson.success, false);
      assert.equal(failJson.code, 'PERMISSION_DENIED');
      assert.match(failJson.error, /Firestore HTTP 403 PERMISSION_DENIED/);
      assert.match(failJson.error, /Missing or insufficient permissions\./);
      assert.equal(failJson.errorDetails.httpStatus, 403);
      assert.equal(failJson.errorDetails.firestoreStatus, 'PERMISSION_DENIED');
      assert.equal(failJson.errorDetails.firestoreMessage, 'Missing or insufficient permissions.');
      assert.equal(failJson.errorDetails.projectId, expectedProjectId);
      assert.equal(failJson.errorDetails.databaseId, expectedDbId);
      assert.equal(failJson.errorDetails.actorEmail, PRIMARY_ADMIN_EMAIL);
      assert.equal(failJson.errorDetails.emailVerified, true);
      assert.equal(failJson.errorDetails.fallbackEligible, true);
      assert.equal(failJson.errorDetails.serviceAccountConfigured, false);

      // Zero secret/token leaks
      const serialized = JSON.stringify(failJson);
      assert.equal(serialized.includes(mainAdminToken), false);
      assert.equal(serialized.includes('BEGIN PRIVATE KEY'), false);

      // Client formatter must preserve the unmasked diagnostic verbatim
      const uiFormatted = formatFirestoreErrorMessage(new Error(`[${failJson.code}] ${failJson.error}`));
      assert.match(uiFormatted, /Missing or insufficient permissions\./);
      assert.match(uiFormatted, new RegExp(expectedDbId));

      // Existing product record in Firestore remains completely unchanged on failure
      const afterSnapshot = JSON.stringify(
        firestoreDocs.get(`projects/${expectedProjectId}/databases/${expectedDbId}/documents/${docKey}`)
      );
      assert.equal(afterSnapshot, beforeSnapshot);
    } finally {
      forceUserToken403 = false;
    }
  });

  await t.test('6. Server service-account fallback resolves 403 for verified Admins while keeping unauthorized users blocked', async () => {
    forceUserToken403 = true;
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({
      client_email: 'firebase-adminsdk-test@gen-lang-client-0932102618.iam.gserviceaccount.com',
      private_key: SA_PRIVATE_KEY,
      token_uri: 'https://oauth2.googleapis.com/token',
    });
    process.env.ADDITIONAL_ADMIN_EMAILS = 'secondary.manager@example.com';

    try {
      const secondaryToken = createSignedFirebaseToken({
        uid: 'secondary_uid_1',
        email: 'secondary.manager@example.com',
        emailVerified: true,
        projectId: expectedProjectId,
      });

      // Verified env-approved Secondary Admin succeeds cleanly even when user-token REST returned 403
      const createResp = await fetch(`${baseUrl}/api/admin/products`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secondaryToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ product: buildValidProductPayload(4, { published: true }) }),
      });
      assert.equal(createResp.status, 201);
      const createJson = (await createResp.json()) as { success: boolean; id: string; product: Record<string, unknown> };
      assert.equal(createJson.success, true);
      assert.equal(createJson.product.published, true);
      assert.equal(createJson.product.createdBy, 'secondary_uid_1');

      // Unauthorized user is STILL blocked before any service-account fallback ever runs
      const attackerToken = createSignedFirebaseToken({
        uid: 'attacker_uid',
        email: 'attacker@example.com',
        emailVerified: true,
        projectId: expectedProjectId,
      });
      const deniedResp = await fetch(`${baseUrl}/api/admin/products`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${attackerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ product: buildValidProductPayload(2) }),
      });
      assert.equal(deniedResp.status, 403);
      const deniedJson = (await deniedResp.json()) as { code: string };
      assert.equal(deniedJson.code, 'ADMIN_EMAIL_REQUIRED');
    } finally {
      forceUserToken403 = false;
      delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
      delete process.env.ADDITIONAL_ADMIN_EMAILS;
    }
  });

  await t.test('7. Misconfigured databaseId == projectId fails closed with FIREBASE_CONFIG_INVALID', async () => {
    const savedDb = firebaseConfig.firestoreDatabaseId;
    firebaseConfig.firestoreDatabaseId = expectedProjectId;
    try {
      const target = getFirestoreTargetConfig();
      assert.equal(target.valid, false);
      assert.match(target.configError || '', /matches projectId/);

      const resp = await fetch(`${baseUrl}/api/admin/products`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${mainAdminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ product: buildValidProductPayload(1) }),
      });
      assert.equal(resp.status, 500);
      const json = (await resp.json()) as { code: string };
      assert.equal(json.code, 'FIREBASE_CONFIG_INVALID');
    } finally {
      firebaseConfig.firestoreDatabaseId = savedDb;
    }
  });
});
