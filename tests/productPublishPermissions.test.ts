import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { getApps } from 'firebase-admin/app';

import { createApiApp } from '../server/app.js';
import {
  firebaseConfig,
  getFirestoreTargetConfig,
  type FirestoreTargetConfig,
} from '../server/aiProductAssistant.js';
import {
  setAdminProductStoreForTests,
  validateProductPayload as serverValidateProductPayload,
  type AdminProductStore,
} from '../server/adminProducts.js';
import {
  EXPECTED_FIREBASE_PROJECT_ID,
  EXPECTED_FIRESTORE_DATABASE_ID,
  classifyAdminFirestoreError,
  getAdminFirebaseServices,
  parseAdminServiceAccountFromEnv,
  resetAdminFirebaseCacheForTests,
} from '../server/firebaseAdmin.js';
import { PRIMARY_ADMIN_EMAIL } from '../shared/businessPolicy.js';
import { PRODUCT_ALLOWED_FIELDS } from '../shared/productSchema.js';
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

test('NikZorah Product Publish & Firebase Admin SDK Permission Suite (12 Scenarios)', async (t) => {
  const expectedProjectId = EXPECTED_FIREBASE_PROJECT_ID;
  const expectedDbId = EXPECTED_FIRESTORE_DATABASE_ID;
  const origProjectId = firebaseConfig.projectId;
  const origDbId = firebaseConfig.firestoreDatabaseId;

  firebaseConfig.projectId = expectedProjectId;
  firebaseConfig.firestoreDatabaseId = expectedDbId;

  const memProducts = new Map<string, Record<string, unknown>>();
  const recordedWriteTargets: Array<{ projectId: string; databaseId: string; docPath: string }> = [];
  let simulateIamPermissionDenied = false;
  const testSaEmail = 'firebase-adminsdk-fbsvc@gen-lang-client-0932102618.iam.gserviceaccount.com';
  const originalFetch = globalThis.fetch;

  const mockAdminStore: AdminProductStore = {
    async getProduct({ productId, target }) {
      assert.equal(target.projectId, expectedProjectId);
      assert.equal(target.databaseId, expectedDbId);
      if (simulateIamPermissionDenied) {
        const classified = classifyAdminFirestoreError({
          code: 7,
          message: '7 PERMISSION_DENIED: Missing or insufficient permissions.',
        });
        return {
          ok: false,
          stage: 'get',
          status: classified.httpStatus,
          code: classified.code,
          firestoreStatus: classified.firestoreStatus,
          error: classified.message,
          serviceAccountConfigured: true,
          serviceAccountSource: 'FIREBASE_SERVICE_ACCOUNT_JSON',
          serviceAccountEmail: testSaEmail,
        };
      }
      const existing = memProducts.get(productId);
      if (!existing) {
        return {
          ok: false,
          stage: 'get',
          status: 404,
          code: 'PRODUCT_NOT_FOUND',
          firestoreStatus: 'NOT_FOUND',
          error: 'Product not found.',
          serviceAccountConfigured: true,
          serviceAccountSource: 'FIREBASE_SERVICE_ACCOUNT_JSON',
          serviceAccountEmail: testSaEmail,
        };
      }
      return {
        ok: true,
        product: { ...existing },
        hasValidCreatedAtTimestamp: true,
      };
    },

    async createProduct({ productId, cleanPayload, target }: { productId: string; cleanPayload: Record<string, unknown>; target: FirestoreTargetConfig }) {
      assert.equal(target.projectId, expectedProjectId);
      assert.equal(target.databaseId, expectedDbId);
      if (simulateIamPermissionDenied) {
        const classified = classifyAdminFirestoreError({
          code: 7,
          message: '7 PERMISSION_DENIED: Caller does not have permission to write Firestore.',
        });
        return {
          ok: false,
          stage: 'commit',
          status: classified.httpStatus,
          code: classified.code,
          firestoreStatus: classified.firestoreStatus,
          error: classified.message,
          serviceAccountConfigured: true,
          serviceAccountSource: 'FIREBASE_SERVICE_ACCOUNT_JSON',
          serviceAccountEmail: testSaEmail,
        };
      }
      const nowIso = new Date().toISOString();
      const docData: Record<string, unknown> = {
        ...cleanPayload,
        id: productId,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      memProducts.set(productId, docData);
      recordedWriteTargets.push({
        projectId: target.projectId,
        databaseId: target.databaseId,
        docPath: `products/${productId}`,
      });
      return { ok: true, product: { ...docData } };
    },

    async updateProduct({ productId, callerUid, patch, target }) {
      assert.equal(target.projectId, expectedProjectId);
      assert.equal(target.databaseId, expectedDbId);
      if (simulateIamPermissionDenied) {
        const classified = classifyAdminFirestoreError({
          code: 7,
          message: '7 PERMISSION_DENIED: Missing or insufficient permissions.',
        });
        return {
          ok: false,
          stage: 'commit',
          status: classified.httpStatus,
          code: classified.code,
          firestoreStatus: classified.firestoreStatus,
          error: classified.message,
          serviceAccountConfigured: true,
          serviceAccountSource: 'FIREBASE_SERVICE_ACCOUNT_JSON',
          serviceAccountEmail: testSaEmail,
        };
      }
      const existing = memProducts.get(productId);
      if (!existing) {
        return {
          ok: false,
          stage: 'preread',
          status: 404,
          code: 'PRODUCT_NOT_FOUND',
          firestoreStatus: 'NOT_FOUND',
          error: 'Product not found.',
          serviceAccountConfigured: true,
          serviceAccountSource: 'FIREBASE_SERVICE_ACCOUNT_JSON',
          serviceAccountEmail: testSaEmail,
        };
      }
      const patchCopy: Record<string, unknown> = { ...patch };
      delete patchCopy.createdBy;
      delete patchCopy.createdAt;
      delete patchCopy.updatedAt;
      const merged: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(existing)) {
        if (k !== 'id' && k !== 'createdAt' && k !== 'updatedAt' && PRODUCT_ALLOWED_FIELDS.has(k) && v !== null) {
          merged[k] = v;
        }
      }
      Object.assign(merged, patchCopy);
      if (merged.published === undefined) merged.published = false;
      if (!merged.createdBy) merged.createdBy = callerUid;
      const existingHasCat = Boolean(existing.productCategory);
      const validation = serverValidateProductPayload(merged, true, existingHasCat);
      if (!validation.valid) {
        return {
          ok: false,
          stage: 'preread',
          status: 400,
          code: validation.code || 'INVALID_PRODUCT_PAYLOAD',
          failedField: validation.failedField,
          error: validation.message || 'Invalid product payload.',
          serviceAccountConfigured: true,
          serviceAccountSource: 'FIREBASE_SERVICE_ACCOUNT_JSON',
          serviceAccountEmail: testSaEmail,
        };
      }
      const nowIso = new Date().toISOString();
      const nextDoc: Record<string, unknown> = {
        ...merged,
        id: productId,
        createdAt: existing.createdAt || nowIso,
        updatedAt: nowIso,
      };
      memProducts.set(productId, nextDoc);
      recordedWriteTargets.push({
        projectId: target.projectId,
        databaseId: target.databaseId,
        docPath: `products/${productId}`,
      });
      return {
        ok: true,
        previousProduct: { ...existing },
        product: { ...nextDoc },
      };
    },

    async deleteProduct({ productId, target }) {
      assert.equal(target.projectId, expectedProjectId);
      assert.equal(target.databaseId, expectedDbId);
      if (!memProducts.has(productId)) {
        return {
          ok: false,
          stage: 'preread',
          status: 404,
          code: 'PRODUCT_NOT_FOUND',
          firestoreStatus: 'NOT_FOUND',
          error: 'Product document not found.',
          serviceAccountConfigured: true,
          serviceAccountSource: 'FIREBASE_SERVICE_ACCOUNT_JSON',
          serviceAccountEmail: testSaEmail,
        };
      }
      memProducts.delete(productId);
      return { ok: true };
    },
  };

  setAdminProductStoreForTests(mockAdminStore);

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (rawUrl.startsWith('https://www.googleapis.com/robot/v1/metadata/x509/')) {
      return new Response(JSON.stringify({ [TEST_KID]: TEST_PUBLIC_KEY }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'cache-control': 'max-age=3600' },
      });
    }

    if (rawUrl.startsWith('https://firestore.googleapis.com/v1/')) {
      // Admin registry / audit log REST reads in test runtime
      if (rawUrl.includes('/documents/adminConfig/registry')) {
        return new Response(JSON.stringify({ error: { code: 404, message: 'Not found' } }), { status: 404 });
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
    GOOGLE_APPLICATION_CREDENTIALS_JSON: process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON,
    FIREBASE_CLIENT_EMAIL: process.env.FIREBASE_CLIENT_EMAIL,
    FIREBASE_PRIVATE_KEY: process.env.FIREBASE_PRIVATE_KEY,
    GOOGLE_APPLICATION_CREDENTIALS: process.env.GOOGLE_APPLICATION_CREDENTIALS,
    ADDITIONAL_ADMIN_EMAILS: process.env.ADDITIONAL_ADMIN_EMAILS,
    FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID,
    FIRESTORE_DATABASE_ID: process.env.FIRESTORE_DATABASE_ID,
  };
  delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  delete process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON;
  delete process.env.FIREBASE_CLIENT_EMAIL;
  delete process.env.FIREBASE_PRIVATE_KEY;
  delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
  delete process.env.ADDITIONAL_ADMIN_EMAILS;
  delete process.env.FIREBASE_PROJECT_ID;
  delete process.env.FIRESTORE_DATABASE_ID;

  t.after(async () => {
    setAdminProductStoreForTests(null);
    resetAdminFirebaseCacheForTests();
    globalThis.fetch = originalFetch;
    firebaseConfig.projectId = origProjectId;
    firebaseConfig.firestoreDatabaseId = origDbId;
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  const mainAdminToken = createSignedFirebaseToken({
    uid: 'main_admin_uid_1',
    email: PRIMARY_ADMIN_EMAIL,
    emailVerified: true,
    projectId: expectedProjectId,
  });

  let createdProductId = '';

  await t.test('1. Authorized Main Admin creates and publishes product targeting exact project & named database', async () => {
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
    assert.equal(recordedWriteTargets[0]?.projectId, expectedProjectId);
    assert.equal(recordedWriteTargets[0]?.databaseId, expectedDbId);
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
    }
  });

  await t.test('5. Missing FIREBASE_SERVICE_ACCOUNT_JSON fails closed with FIREBASE_ADMIN_NOT_CONFIGURED (zero fallback)', async () => {
    setAdminProductStoreForTests(null); // Use REAL FirestoreAdminSdkProductStore
    resetAdminFirebaseCacheForTests();
    try {
      const createResp = await fetch(`${baseUrl}/api/admin/products`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${mainAdminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ product: buildValidProductPayload(2) }),
      });
      assert.equal(createResp.status, 500);
      const json = (await createResp.json()) as {
        success: boolean;
        code: string;
        error: string;
        errorDetails: Record<string, unknown>;
      };
      assert.equal(json.success, false);
      assert.equal(json.code, 'FIREBASE_ADMIN_NOT_CONFIGURED');
      assert.match(json.error, /FIREBASE_SERVICE_ACCOUNT_JSON/);
      assert.equal(json.errorDetails.serviceAccountConfigured, false);
      assert.equal(json.errorDetails.fallbackEligible, false);
      assert.equal(json.errorDetails.adminSdkMode, 'firebase-admin-sdk');
    } finally {
      setAdminProductStoreForTests(mockAdminStore);
    }
  });

  await t.test('6. Malformed or incomplete FIREBASE_SERVICE_ACCOUNT_JSON fails closed with FIREBASE_ADMIN_INVALID_CONFIG', async () => {
    setAdminProductStoreForTests(null);
    resetAdminFirebaseCacheForTests();
    try {
      process.env.FIREBASE_SERVICE_ACCOUNT_JSON = '{not-valid-json';
      const malformedResp = await fetch(`${baseUrl}/api/admin/products`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${mainAdminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ product: buildValidProductPayload(2) }),
      });
      assert.equal(malformedResp.status, 500);
      const malformedJson = (await malformedResp.json()) as { code: string; error: string };
      assert.equal(malformedJson.code, 'FIREBASE_ADMIN_INVALID_CONFIG');
      assert.match(malformedJson.error, /invalid JSON/i);

      process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({
        project_id: expectedProjectId,
        client_email: testSaEmail,
        // private_key intentionally omitted
      });
      const missingKeyResp = await fetch(`${baseUrl}/api/admin/products`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${mainAdminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ product: buildValidProductPayload(2) }),
      });
      assert.equal(missingKeyResp.status, 500);
      const missingKeyJson = (await missingKeyResp.json()) as { code: string; error: string };
      assert.equal(missingKeyJson.code, 'FIREBASE_ADMIN_INVALID_CONFIG');
      assert.match(missingKeyJson.error, /private_key/);
    } finally {
      delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
      resetAdminFirebaseCacheForTests();
      setAdminProductStoreForTests(mockAdminStore);
    }
  });

  await t.test('7. Service account project_id mismatch fails closed with FIREBASE_ADMIN_PROJECT_MISMATCH', async () => {
    setAdminProductStoreForTests(null);
    resetAdminFirebaseCacheForTests();
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({
      project_id: 'wrong-firebase-project-999',
      client_email: 'sa@wrong-firebase-project-999.iam.gserviceaccount.com',
      private_key: SA_PRIVATE_KEY,
    });
    try {
      const saParse = parseAdminServiceAccountFromEnv(expectedProjectId);
      assert.equal(saParse.configured, false);
      if (saParse.configured === false) {
        assert.equal(saParse.code, 'FIREBASE_ADMIN_PROJECT_MISMATCH');
      }

      const resp = await fetch(`${baseUrl}/api/admin/products`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${mainAdminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ product: buildValidProductPayload(2) }),
      });
      assert.equal(resp.status, 500);
      const json = (await resp.json()) as { code: string; error: string; errorDetails: Record<string, unknown> };
      assert.equal(json.code, 'FIREBASE_ADMIN_PROJECT_MISMATCH');
      assert.match(json.error, /wrong-firebase-project-999/);
      assert.equal(json.errorDetails.fallbackEligible, false);
    } finally {
      delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
      resetAdminFirebaseCacheForTests();
      setAdminProductStoreForTests(mockAdminStore);
    }
  });

  await t.test('8. Valid service account + named database initializes Firebase Admin SDK singleton once', () => {
    resetAdminFirebaseCacheForTests();
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({
      project_id: expectedProjectId,
      client_email: testSaEmail,
      private_key: SA_PRIVATE_KEY,
    });
    try {
      const first = getAdminFirebaseServices();
      assert.equal(first.ok, true);
      if (!first.ok) throw new Error('Expected Admin SDK init to succeed');
      assert.equal(first.projectId, expectedProjectId);
      assert.equal(first.databaseId, expectedDbId);
      assert.equal(first.firestore.databaseId, expectedDbId);

      const second = getAdminFirebaseServices();
      assert.equal(second.ok, true);
      if (!second.ok) throw new Error('Expected cached Admin SDK singleton');
      assert.strictEqual(second.app, first.app);
      assert.strictEqual(second.firestore, first.firestore);
      assert.strictEqual(second.auth, first.auth);
      assert.equal(getApps().filter((a) => a.name.startsWith('nikzorah-admin-sdk')).length, 1);
    } finally {
      delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
      resetAdminFirebaseCacheForTests();
    }
  });

  await t.test('9. Simulated Admin SDK IAM PERMISSION_DENIED classifies accurately, preserves data, and leaks zero secrets', async () => {
    simulateIamPermissionDenied = true;
    const beforeSnapshot = JSON.stringify(memProducts.get(createdProductId));
    try {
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
      assert.equal(failJson.code, 'FIREBASE_ADMIN_IAM_PERMISSION_DENIED');
      assert.match(failJson.error, /IAM permission denied/);
      assert.match(failJson.error, /roles\/datastore\.user/);
      assert.equal(failJson.errorDetails.firestoreStatus, 'PERMISSION_DENIED');
      assert.equal(failJson.errorDetails.projectId, expectedProjectId);
      assert.equal(failJson.errorDetails.databaseId, expectedDbId);
      assert.equal(failJson.errorDetails.actorEmail, PRIMARY_ADMIN_EMAIL);
      assert.equal(failJson.errorDetails.fallbackEligible, false);
      assert.equal(failJson.errorDetails.adminSdkMode, 'firebase-admin-sdk');

      const serialized = JSON.stringify(failJson);
      assert.equal(serialized.includes(mainAdminToken), false);
      assert.equal(serialized.includes('BEGIN PRIVATE KEY'), false);

      const afterSnapshot = JSON.stringify(memProducts.get(createdProductId));
      assert.equal(afterSnapshot, beforeSnapshot);
    } finally {
      simulateIamPermissionDenied = false;
    }
  });

  await t.test('10. Verified Secondary Admin works via Admin SDK store while attackers remain blocked', async () => {
    process.env.ADDITIONAL_ADMIN_EMAILS = 'secondary.manager@example.com';
    try {
      const secondaryToken = createSignedFirebaseToken({
        uid: 'secondary_uid_1',
        email: 'secondary.manager@example.com',
        emailVerified: true,
        projectId: expectedProjectId,
      });

      const createResp = await fetch(`${baseUrl}/api/admin/products`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secondaryToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ product: buildValidProductPayload(4, { published: true }) }),
      });
      assert.equal(createResp.status, 201);
      const createJson = (await createResp.json()) as { success: boolean; product: Record<string, unknown> };
      assert.equal(createJson.success, true);
      assert.equal(createJson.product.published, true);
      assert.equal(createJson.product.createdBy, 'secondary_uid_1');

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
      delete process.env.ADDITIONAL_ADMIN_EMAILS;
    }
  });

  await t.test('11. Misconfigured databaseId == projectId fails closed with FIREBASE_CONFIG_INVALID', async () => {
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

  await t.test('12. Client Firestore SDK fallback on products is removed and Admin SDK error tags format verbatim', () => {
    const clientFirestoreSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/firestore.ts'), 'utf8');
    assert.equal(clientFirestoreSrc.includes('createProductViaDirectSdk'), false);
    assert.equal(clientFirestoreSrc.includes('updateProductViaDirectSdk'), false);
    assert.equal(clientFirestoreSrc.includes('isEligibleForDirectSdkFallback'), false);
    assert.equal(clientFirestoreSrc.includes('addDoc('), false);
    assert.equal(clientFirestoreSrc.includes('updateDoc('), false);

    for (const tag of [
      'FIREBASE_ADMIN_NOT_CONFIGURED',
      'FIREBASE_ADMIN_INVALID_CONFIG',
      'FIREBASE_ADMIN_PROJECT_MISMATCH',
      'FIREBASE_ADMIN_IAM_PERMISSION_DENIED',
      'FIRESTORE_DATABASE_NOT_FOUND',
      'API_NETWORK_ERROR',
    ]) {
      const formatted = formatFirestoreErrorMessage(
        new Error(`[${tag}] Detailed diagnostic message for ${expectedDbId}`)
      );
      assert.equal(formatted, `[${tag}] Detailed diagnostic message for ${expectedDbId}`);
    }
  });
});
