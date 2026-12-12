import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const STORAGE_RULES_PATH = path.resolve(process.cwd(), 'storage.rules');
const ENV_EMULATOR_PROJECT_ID = (process.env.GCLOUD_PROJECT || '').trim();
const ISOLATED_TEST_PROJECT_ID = ENV_EMULATOR_PROJECT_ID.startsWith('demo-')
  ? ENV_EMULATOR_PROJECT_ID
  : 'demo-nikzorah-storage-test';
const ISOLATED_TEST_BUCKET = `${ISOLATED_TEST_PROJECT_ID}.appspot.com`;
const TARGET_FIRESTORE_DB = 'ai-studio-1da9843d-c608-447f-9ed9-4d7e707e2093';

function makeEmulatorUserToken(claims: {
  uid: string;
  email: string;
  email_verified?: boolean;
}): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      iss: `https://securetoken.google.com/${ISOLATED_TEST_PROJECT_ID}`,
      aud: ISOLATED_TEST_PROJECT_ID,
      user_id: claims.uid,
      sub: claims.uid,
      email: claims.email,
      email_verified: claims.email_verified ?? true,
      iat: nowSec - 10,
      exp: nowSec + 3600,
    })
  ).toString('base64url');
  return `${header}.${payload}.`;
}

function normalizeOrigin(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  return /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
}

test('Storage Security Rules Static Policy Assertions', () => {
  const source = fs.readFileSync(STORAGE_RULES_PATH, 'utf8');

  assert.match(source, /rules_version\s*=\s*'2';/);
  assert.match(source, /match \/\{allPaths=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);

  // Main Admin MUST require verified email (`isVerified()`), never bare `isSignedIn()`
  assert.match(
    source,
    /function isMainAdmin\(\)\s*\{\s*return isVerified\(\)\s*&&\s*request\.auth\.token\.email is string/s
  );
  assert.doesNotMatch(
    source,
    /function isMainAdmin\(\)\s*\{\s*return isSignedIn\(\)/s
  );

  // Secondary Admin verification checks exact Firestore database ID
  assert.ok(source.includes(`/databases/${TARGET_FIRESTORE_DB}/documents/adminConfig/registry`));

  // SVG must NOT be in allowed image content types
  assert.match(source, /request\.resource\.contentType\.matches\('image\/\(jpeg\|jpg\|png\|webp\|avif\)'\)/);
  assert.doesNotMatch(source, /svg/i);

  // Return evidence restricts read/create/delete to verified owner or authorized admin
  assert.match(source, /match \/return-evidence\/orders\/\{orderId\}\/photos\/\{fileName\}/);
  assert.match(source, /match \/return-evidence\/orders\/\{orderId\}\/videos\/\{fileName\}/);
});

const rawStorageEmulatorHost = (process.env.FIREBASE_STORAGE_EMULATOR_HOST || '').trim();
const rawFirestoreEmulatorHost = (process.env.FIRESTORE_EMULATOR_HOST || '').trim();
const skipEmulatorReason =
  !rawStorageEmulatorHost || !rawFirestoreEmulatorHost
    ? 'Firebase Storage/Firestore Emulator not running (FIREBASE_STORAGE_EMULATOR_HOST or FIRESTORE_EMULATOR_HOST unset).'
    : false;

test(
  'Firebase Storage Emulator Authorization Suite',
  { skip: skipEmulatorReason },
  async (t) => {
    const storageOrigin = normalizeOrigin(rawStorageEmulatorHost);
    const firestoreOrigin = normalizeOrigin(rawFirestoreEmulatorHost);

    const seedFirestoreDoc = async (col: string, docId: string, fields: Record<string, unknown>) => {
      const url = `${firestoreOrigin}/v1/projects/${encodeURIComponent(
        ISOLATED_TEST_PROJECT_ID
      )}/databases/${encodeURIComponent(TARGET_FIRESTORE_DB)}/documents/${col}/${docId}`;
      const resp = await fetch(url, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer owner',
        },
        body: JSON.stringify({ fields }),
      });
      assert.ok(resp.ok, `Expected Firestore seed to succeed for ${col}/${docId}, got HTTP ${resp.status}`);
    };

    await seedFirestoreDoc('adminConfig', 'registry', {
      secondaryAdminEmails: {
        arrayValue: {
          values: [{ stringValue: 'secadmin@example.com' }],
        },
      },
    });
    await seedFirestoreDoc('orders', 'order_owner_1', {
      userId: { stringValue: 'cust_owner_1' },
    });

    const uploadToStorage = async (
      objectPath: string,
      contentType: string,
      token?: string
    ): Promise<Response> => {
      const url = `${storageOrigin}/v0/b/${encodeURIComponent(
        ISOLATED_TEST_BUCKET
      )}/o?uploadType=media&name=${encodeURIComponent(objectPath)}`;
      const headers: Record<string, string> = { 'Content-Type': contentType };
      if (token) headers.Authorization = `Bearer ${token}`;
      return fetch(url, {
        method: 'POST',
        headers,
        body: Buffer.from('mock-image-payload'),
      });
    };

    await t.test('1. Unverified Main Admin is denied write to /products/*', async () => {
      const unverifiedAdminToken = makeEmulatorUserToken({
        uid: 'main_unverified',
        email: 'nikzorahgroupofcompanies@gmail.com',
        email_verified: false,
      });
      const resp = await uploadToStorage('products/test-unverified.png', 'image/png', unverifiedAdminToken);
      assert.equal(resp.status, 403);
    });

    await t.test('2. Verified Main Admin and approved Secondary Admin can upload allowed images', async () => {
      const verifiedMainToken = makeEmulatorUserToken({
        uid: 'main_verified',
        email: 'nikzorahgroupofcompanies@gmail.com',
        email_verified: true,
      });
      const mainResp = await uploadToStorage('products/test-main.png', 'image/png', verifiedMainToken);
      assert.equal(mainResp.status, 200);

      const secToken = makeEmulatorUserToken({
        uid: 'sec_verified',
        email: 'secadmin@example.com',
        email_verified: true,
      });
      const secResp = await uploadToStorage('products/test-sec.png', 'image/png', secToken);
      assert.equal(secResp.status, 200);
    });

    await t.test('3. Non-admin customer cannot upload to /products/* and SVG is denied everywhere', async () => {
      const customerToken = makeEmulatorUserToken({
        uid: 'cust_owner_1',
        email: 'cust1@example.com',
        email_verified: true,
      });
      const custProdResp = await uploadToStorage('products/forbidden.png', 'image/png', customerToken);
      assert.equal(custProdResp.status, 403);

      const verifiedMainToken = makeEmulatorUserToken({
        uid: 'main_verified',
        email: 'nikzorahgroupofcompanies@gmail.com',
        email_verified: true,
      });
      const svgResp = await uploadToStorage('products/evil.svg', 'image/svg+xml', verifiedMainToken);
      assert.equal(svgResp.status, 403);
    });

    await t.test('4. Return-evidence uploads allow order owner and block other customers', async () => {
      const ownerToken = makeEmulatorUserToken({
        uid: 'cust_owner_1',
        email: 'cust1@example.com',
        email_verified: true,
      });
      const otherToken = makeEmulatorUserToken({
        uid: 'cust_other_2',
        email: 'cust2@example.com',
        email_verified: true,
      });

      const ownerResp = await uploadToStorage(
        'return-evidence/orders/order_owner_1/photos/proof.jpg',
        'image/jpeg',
        ownerToken
      );
      assert.equal(ownerResp.status, 200);

      const otherResp = await uploadToStorage(
        'return-evidence/orders/order_owner_1/photos/hijack.jpg',
        'image/jpeg',
        otherToken
      );
      assert.equal(otherResp.status, 403);
    });
  }
);
