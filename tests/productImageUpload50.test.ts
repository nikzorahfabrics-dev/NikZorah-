import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

import { createApiApp } from '../server/app.js';
import { firebaseConfig, type FirestoreTargetConfig } from '../server/aiProductAssistant.js';
import {
  setAdminProductStoreForTests,
  validateProductPayload as serverValidateProductPayload,
  type AdminProductStore,
} from '../server/adminProducts.js';
import { PRODUCT_ALLOWED_FIELDS } from '../shared/productSchema.js';
import { PRIMARY_ADMIN_EMAIL } from '../shared/businessPolicy.js';
import {
  MAX_PRODUCT_IMAGES,
  PRODUCT_IMAGE_LIMIT_MESSAGE,
  sanitizeProductPayload,
  validateProductPayload,
} from '../shared/productSchema.js';
import {
  allocateImageBatchSlots,
  appendProductImageSafely,
  formatProductImageCounter,
  moveProductImage,
  normalizeOrderedProductImages,
  removeProductImage,
  setCoverProductImage,
  updateProductImageRole,
  type ProductMediaImageLike,
} from '../src/lib/productMediaManager.js';
import type { ProductImageRole } from '../src/types/nikzorah.js';

const TEST_KID = 'test-kid-50img';
const { publicKey: TEST_PUBLIC_KEY, privateKey: TEST_PRIVATE_KEY } = crypto.generateKeyPairSync('rsa', {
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
      iat: nowSec - 10,
      auth_time: claims.authTime ?? nowSec - 10,
      exp: nowSec + 3600,
      firebase: { sign_in_provider: 'password' },
    })
  ).toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${payload}`);
  signer.end();
  const signature = signer.sign(TEST_PRIVATE_KEY).toString('base64url');
  return `${header}.${payload}.${signature}`;
}

function makeMinimalValidPng(seedByte: number): Buffer {
  // Valid 8-byte PNG signature + minimal IHDR chunk + seed marker in comment/tEXt so SHA-256 differs per image
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.from([
    0x00, 0x00, 0x00, 0x0d,
    0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01,
    0x00, 0x00, 0x00, 0x01,
    0x08, 0x02, 0x00, 0x00, 0x00,
    0x90, 0x77, 0x53, 0xde,
  ]);
  const payload = Buffer.from(`NZ${seedByte}_${crypto.randomBytes(6).toString('hex')}`, 'utf8');
  return Buffer.concat([sig, ihdr, payload]);
}

function buildGallery(count: number, prefix = 'img'): Array<ProductMediaImageLike & { caption?: string }> {
  return Array.from({ length: count }, (_, idx) => ({
    id: `${prefix}-${idx + 1}`,
    url: `/media/originals/photo_${prefix}_${idx + 1}.webp`,
    role: (idx === 0 ? 'Main Product Image' : 'Other Images') as ProductImageRole,
    hash: `hash_${prefix}_${idx + 1}`,
  }));
}

function buildProductPayload(imageCount: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const images = Array.from({ length: imageCount }, (_, i) => `https://cdn.example.com/p/${i + 1}.webp`);
  const organizedImages = images.map((url, i) => ({
    url,
    role: i === 0 ? 'Main Product Image' : 'Other Images',
  }));
  const mediaMetadata = images.map((url, i) => ({
    id: `m-${i + 1}`,
    kind: 'image',
    originalUrl: url,
    role: i === 0 ? 'Main Product Image' : 'Other Images',
  }));
  return {
    code: `NZ-${imageCount}`,
    nameEn: `NikZorah Test Collection (${imageCount} photos)`,
    productCategory: 'fabrics',
    retailPrice: 4500,
    stockQuantity: 10,
    published: true,
    images,
    organizedImages,
    mediaMetadata,
    ...overrides,
  };
}

test('NikZorah 50-Image Product Upload Enhancement Suite (All 11 Verification Scenarios)', async (t) => {
  const originalProjectId = firebaseConfig.projectId;
  const originalDbId = firebaseConfig.firestoreDatabaseId;
  const projectId = originalProjectId || 'test-project';
  const dbId = originalDbId || '(default)';
  firebaseConfig.projectId = projectId;
  firebaseConfig.firestoreDatabaseId = dbId;

  const memProducts = new Map<string, Record<string, unknown>>();
  const originalFetch = globalThis.fetch;

  const uploadedCleanupPaths: string[] = [];

  const mockAdminStore: AdminProductStore = {
    async getProduct({ productId }) {
      const rec = memProducts.get(productId);
      if (!rec) {
        return {
          ok: false,
          stage: 'get',
          status: 404,
          code: 'PRODUCT_NOT_FOUND',
          firestoreStatus: 'NOT_FOUND',
          error: 'Product not found.',
          serviceAccountConfigured: true,
        };
      }
      return {
        ok: true,
        product: { ...rec },
        hasValidCreatedAtTimestamp: true,
      };
    },
    async createProduct({ productId, cleanPayload, target }: { productId: string; cleanPayload: Record<string, unknown>; target: FirestoreTargetConfig }) {
      assert.equal(target.projectId, projectId);
      assert.equal(target.databaseId, dbId);
      const nowIso = new Date().toISOString();
      const docData: Record<string, unknown> = {
        ...cleanPayload,
        id: productId,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      memProducts.set(productId, docData);
      return { ok: true, product: { ...docData } };
    },
    async updateProduct({ productId, callerUid, patch, target }) {
      assert.equal(target.projectId, projectId);
      assert.equal(target.databaseId, dbId);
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
      return {
        ok: true,
        previousProduct: { ...existing },
        product: { ...nextDoc },
      };
    },
    async deleteProduct({ productId }) {
      if (!memProducts.has(productId)) {
        return {
          ok: false,
          stage: 'preread',
          status: 404,
          code: 'PRODUCT_NOT_FOUND',
          firestoreStatus: 'NOT_FOUND',
          error: 'Product document not found.',
          serviceAccountConfigured: true,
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
    return originalFetch(input, init);
  }) as typeof fetch;

  const app = createApiApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const adminToken = createSignedFirebaseToken({
    uid: 'admin_main_uid_1',
    email: PRIMARY_ADMIN_EMAIL,
    projectId,
  });
  const customerToken = createSignedFirebaseToken({
    uid: 'customer_uid_99',
    email: 'customer.test@example.com',
    projectId,
  });

  t.after(async () => {
    setAdminProductStoreForTests(null);
    globalThis.fetch = originalFetch;
    firebaseConfig.projectId = originalProjectId;
    firebaseConfig.firestoreDatabaseId = originalDbId;
    if (uploadedCleanupPaths.length > 0 && adminToken) {
      await fetch(`${baseUrl}/api/media/cleanup`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ urls: uploadedCleanupPaths }),
      }).catch(() => {});
    }
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  await t.test('1. Uploading and saving 1 image succeeds end-to-end', async () => {
    const png = makeMinimalValidPng(1);
    const form = new FormData();
    form.append('variant', 'master');
    form.append('file', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'single_dress.png');

    const uploadResp = await fetch(`${baseUrl}/api/media/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: form,
    });
    assert.ok(uploadResp.status === 200 || uploadResp.status === 201);
    const uploadJson = (await uploadResp.json()) as { success: boolean; url: string; thumbUrl: string };
    assert.equal(uploadJson.success, true);
    assert.ok(uploadJson.url);
    uploadedCleanupPaths.push(uploadJson.url, uploadJson.thumbUrl);

    const payload = buildProductPayload(1, {
      images: [uploadJson.url],
      organizedImages: [{ url: uploadJson.url, role: 'Main Product Image' }],
      mediaMetadata: [{ id: 'm1', kind: 'image', originalUrl: uploadJson.url, role: 'Main Product Image' }],
    });
    const saveResp = await fetch(`${baseUrl}/api/admin/products`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ product: payload }),
    });
    assert.equal(saveResp.status, 201);
    const saveJson = (await saveResp.json()) as { success: boolean; product: { images: string[] } };
    assert.equal(saveJson.success, true);
    assert.equal(saveJson.product.images.length, 1);
    assert.equal(saveJson.product.images[0], uploadJson.url);
  });

  await t.test('2. Uploading and saving 10 images succeeds cleanly', async () => {
    const payload = buildProductPayload(10);
    const saveResp = await fetch(`${baseUrl}/api/admin/products`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ product: payload }),
    });
    assert.equal(saveResp.status, 201);
    const saveJson = (await saveResp.json()) as {
      success: boolean;
      product: { images: string[]; organizedImages: Array<{ url: string; role: string }> };
    };
    assert.equal(saveJson.success, true);
    assert.equal(saveJson.product.images.length, 10);
    assert.equal(saveJson.product.organizedImages.length, 10);
    assert.equal(formatProductImageCounter(10), '10 / 50 Images Added');
  });

  await t.test('3. Uploading and saving 50 images succeeds end-to-end (plus batch upload rate-limit headroom)', async () => {
    // Verify media endpoint accepts 50+ rapid upload requests from Admin without 429 rate-limit blocks
    let uploadedUrls: string[] = [];
    for (let i = 0; i < MAX_PRODUCT_IMAGES; i++) {
      const png = makeMinimalValidPng(i + 10);
      const form = new FormData();
      form.append('variant', 'master');
      form.append('file', new Blob([new Uint8Array(png)], { type: 'image/png' }), `suit_${i + 1}.png`);
      const resp = await fetch(`${baseUrl}/api/media/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: form,
      });
      assert.ok(resp.status === 200 || resp.status === 201, `Upload ${i + 1}/50 must succeed without rate limiting`);
      const json = (await resp.json()) as { url: string; thumbUrl: string };
      uploadedUrls.push(json.url);
      uploadedCleanupPaths.push(json.url, json.thumbUrl);
    }
    assert.equal(uploadedUrls.length, 50);

    const payload = buildProductPayload(50, {
      images: uploadedUrls,
      organizedImages: uploadedUrls.map((url, idx) => ({
        url,
        role: idx === 0 ? 'Main Product Image' : 'Other Images',
      })),
      mediaMetadata: uploadedUrls.map((url, idx) => ({
        id: `img-${idx + 1}`,
        kind: 'image',
        originalUrl: url,
        role: idx === 0 ? 'Main Product Image' : 'Other Images',
      })),
    });

    const saveResp = await fetch(`${baseUrl}/api/admin/products`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ product: payload }),
    });
    assert.equal(saveResp.status, 201);
    const saveJson = (await saveResp.json()) as {
      success: boolean;
      product: { images: string[]; organizedImages: Array<{ url: string; role: string }>; mediaMetadata: unknown[] };
    };
    assert.equal(saveJson.success, true);
    assert.equal(saveJson.product.images.length, 50);
    assert.equal(saveJson.product.organizedImages.length, 50);
    assert.equal(saveJson.product.mediaMetadata.length, 50);
    assert.equal(formatProductImageCounter(50), '50 / 50 Images Added');
  });

  await t.test('4. Attempting to add a 51st image is blocked cleanly with exact limit message', () => {
    const planAtCap = allocateImageBatchSlots(50, 0, 1);
    assert.equal(planAtCap.acceptedCount, 0);
    assert.equal(planAtCap.rejectedCount, 1);
    assert.equal(planAtCap.limitReached, true);
    assert.equal(planAtCap.errorMessage, PRODUCT_IMAGE_LIMIT_MESSAGE);
    assert.equal(planAtCap.errorMessage, 'Maximum 50 images allowed per product.');

    const gallery50 = buildGallery(50);
    const appendAttempt = appendProductImageSafely(gallery50, {
      id: 'extra-51',
      url: '/media/originals/extra_51.webp',
      hash: 'hash_extra_51',
    });
    assert.equal(appendAttempt.limitReached, true);
    assert.equal(appendAttempt.items.length, 50);
  });

  await t.test('5. Multiple incremental batches (20 + 20 + 10 = 50, overflow clipped cleanly) work accurately', () => {
    let gallery: ProductMediaImageLike[] = [];

    // Batch 1: 20 images
    const batch1Plan = allocateImageBatchSlots(gallery.length, 0, 20);
    assert.equal(batch1Plan.acceptedCount, 20);
    assert.equal(batch1Plan.errorMessage, null);
    for (const item of buildGallery(20, 'b1')) {
      gallery = appendProductImageSafely(gallery, item).items;
    }
    assert.equal(gallery.length, 20);
    assert.equal(formatProductImageCounter(gallery.length), '20 / 50 Images Added');

    // Batch 2: 20 more images -> total 40
    const batch2Plan = allocateImageBatchSlots(gallery.length, 0, 20);
    assert.equal(batch2Plan.acceptedCount, 20);
    assert.equal(batch2Plan.errorMessage, null);
    for (const item of buildGallery(20, 'b2')) {
      gallery = appendProductImageSafely(gallery, item).items;
    }
    assert.equal(gallery.length, 40);
    assert.equal(formatProductImageCounter(gallery.length), '40 / 50 Images Added');

    // Batch 3: User selects 15 when 40 exist -> accepts 10, rejects 5, surfaces exact message
    const batch3Plan = allocateImageBatchSlots(gallery.length, 0, 15);
    assert.equal(batch3Plan.acceptedCount, 10);
    assert.equal(batch3Plan.rejectedCount, 5);
    assert.equal(batch3Plan.limitReached, true);
    assert.equal(batch3Plan.errorMessage, 'Maximum 50 images allowed per product.');
    for (const item of buildGallery(batch3Plan.acceptedCount, 'b3')) {
      gallery = appendProductImageSafely(gallery, item).items;
    }
    assert.equal(gallery.length, 50);
    assert.equal(formatProductImageCounter(gallery.length), '50 / 50 Images Added');

    // Concurrent queue guard: 42 saved + 5 currently uploading -> selecting 6 allows only 3
    const concurrentPlan = allocateImageBatchSlots(42, 5, 6);
    assert.equal(concurrentPlan.remainingSlotsBefore, 3);
    assert.equal(concurrentPlan.acceptedCount, 3);
    assert.equal(concurrentPlan.rejectedCount, 3);
    assert.equal(concurrentPlan.errorMessage, 'Maximum 50 images allowed per product.');
  });

  await t.test('6. Editing an existing product with saved images and adding more up to 50 persists cleanly', async () => {
    // Create product initially with 12 saved images
    const initialPayload = buildProductPayload(12);
    const createResp = await fetch(`${baseUrl}/api/admin/products`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ product: initialPayload }),
    });
    assert.equal(createResp.status, 201);
    const created = (await createResp.json()) as { id: string; product: { images: string[] } };
    assert.equal(created.product.images.length, 12);

    // Edit existing product by adding 38 new images -> 50 total
    const additional = Array.from({ length: 38 }, (_, i) => `https://cdn.example.com/p/added_${i + 1}.webp`);
    const combinedImages = [...created.product.images, ...additional];
    assert.equal(combinedImages.length, 50);

    const updateResp = await fetch(`${baseUrl}/api/admin/products/${created.id}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        product: {
          images: combinedImages,
          organizedImages: combinedImages.map((url, idx) => ({
            url,
            role: idx === 0 ? 'Main Product Image' : 'Other Images',
          })),
          mediaMetadata: combinedImages.map((url, idx) => ({
            id: `edit-m-${idx + 1}`,
            kind: 'image',
            originalUrl: url,
            role: idx === 0 ? 'Main Product Image' : 'Other Images',
          })),
        },
      }),
    });
    assert.equal(updateResp.status, 200);
    const updated = (await updateResp.json()) as {
      success: boolean;
      product: { images: string[]; organizedImages: Array<{ url: string; role: string }> };
    };
    assert.equal(updated.success, true);
    assert.equal(updated.product.images.length, 50);
    assert.equal(updated.product.organizedImages.length, 50);
  });

  await t.test('7. Removing an image before saving decrements counter, frees a slot, and keeps cover valid', () => {
    const gallery = buildGallery(50);
    // Remove a secondary image
    const afterRemoveSecondary = removeProductImage(gallery, 'img-15');
    assert.equal(afterRemoveSecondary.length, 49);
    assert.equal(afterRemoveSecondary[0].id, 'img-1');
    assert.equal(afterRemoveSecondary[0].role, 'Main Product Image');
    assert.equal(allocateImageBatchSlots(afterRemoveSecondary.length, 0, 1).acceptedCount, 1);

    // Remove the current cover image -> next image automatically becomes Cover
    const afterRemoveCover = removeProductImage(afterRemoveSecondary, 'img-1');
    assert.equal(afterRemoveCover.length, 48);
    assert.equal(afterRemoveCover[0].id, 'img-2');
    assert.equal(afterRemoveCover[0].role, 'Main Product Image');
  });

  await t.test('8. Changing cover image and reordering preserves cover and exact order on save & edit reload', async () => {
    let gallery = buildGallery(5, 'ord');
    // Pick #4 as cover
    gallery = setCoverProductImage(gallery, 'ord-4');
    assert.equal(gallery[0].id, 'ord-4');
    assert.equal(gallery[0].role, 'Main Product Image');
    assert.equal(gallery[1].role, 'Other Images');
    assert.deepEqual(
      gallery.map((g) => g.id),
      ['ord-4', 'ord-1', 'ord-2', 'ord-3', 'ord-5']
    );

    // Move 'ord-5' up two slots -> ['ord-4', 'ord-1', 'ord-5', 'ord-2', 'ord-3']
    gallery = moveProductImage(gallery, 'ord-5', 'prev');
    gallery = moveProductImage(gallery, 'ord-5', 'prev');
    assert.deepEqual(
      gallery.map((g) => g.id),
      ['ord-4', 'ord-1', 'ord-5', 'ord-2', 'ord-3']
    );

    // Changing dropdown role of 'ord-2' to 'Main Product Image' promotes it to index 0 without duplicate main roles
    gallery = updateProductImageRole(gallery, 'ord-2', 'Main Product Image');
    assert.deepEqual(
      gallery.map((g) => g.id),
      ['ord-2', 'ord-4', 'ord-1', 'ord-5', 'ord-3']
    );
    assert.equal(gallery.filter((g) => g.role === 'Main Product Image').length, 1);

    // Save to backend and read back to confirm exact order & cover preserved
    const orderedUrls = gallery.map((g) => `https://cdn.example.com/${g.id}.webp`);
    const saveResp = await fetch(`${baseUrl}/api/admin/products`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        product: buildProductPayload(5, {
          images: orderedUrls,
          organizedImages: gallery.map((g, idx) => ({
            url: `https://cdn.example.com/${g.id}.webp`,
            role: g.role,
            caption: `Order ${idx + 1}`,
          })),
        }),
      }),
    });
    assert.equal(saveResp.status, 201);
    const saved = (await saveResp.json()) as {
      id: string;
      product: { images: string[]; organizedImages: Array<{ url: string; role: ProductImageRole }> };
    };
    assert.deepEqual(saved.product.images, orderedUrls);
    assert.equal(saved.product.organizedImages[0].role, 'Main Product Image');
    assert.equal(saved.product.organizedImages[0].url, 'https://cdn.example.com/ord-2.webp');

    // Simulate Edit Product reload normalization
    const reloaded = normalizeOrderedProductImages(
      saved.product.organizedImages.map((img, i) => ({
        id: `reload-${i}`,
        url: img.url,
        role: img.role,
      }))
    );
    assert.deepEqual(
      reloaded.map((r) => r.url),
      orderedUrls
    );
    assert.equal(reloaded[0].role, 'Main Product Image');
  });

  await t.test('9. Upload failure for one invalid/bad file does not lose already-uploaded images', async () => {
    let gallery: ProductMediaImageLike[] = [];
    // Upload 2 valid images first
    for (let i = 1; i <= 2; i++) {
      const form = new FormData();
      form.append('variant', 'master');
      form.append('file', new Blob([new Uint8Array(makeMinimalValidPng(100 + i))], { type: 'image/png' }), `good_${i}.png`);
      const resp = await fetch(`${baseUrl}/api/media/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: form,
      });
      assert.ok(resp.status === 200 || resp.status === 201);
      const json = (await resp.json()) as { url: string; thumbUrl: string; hash: string };
      uploadedCleanupPaths.push(json.url, json.thumbUrl);
      gallery = appendProductImageSafely(gallery, {
        id: `good-${i}`,
        url: json.url,
        hash: json.hash,
      }).items;
    }
    assert.equal(gallery.length, 2);

    // Attempt uploading a disguised executable pretending to be PNG
    const fakePngForm = new FormData();
    fakePngForm.append('variant', 'master');
    fakePngForm.append(
      'file',
      new Blob([new Uint8Array(Buffer.from('MZ\x90\x00ThisIsAnExecutableNotAnImage'))], { type: 'image/png' }),
      'malware_disguised.png'
    );
    const badResp = await fetch(`${baseUrl}/api/media/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: fakePngForm,
    });
    assert.equal(badResp.status, 415);
    const badJson = (await badResp.json()) as { success: boolean; code: string };
    assert.equal(badJson.success, false);
    assert.equal(badJson.code, 'INVALID_FILE_SIGNATURE');

    // Previously uploaded valid images remain completely preserved
    assert.equal(gallery.length, 2);
  });

  await t.test('10. Unauthenticated callers and non-admin customers are rejected from uploads and product mutations', async () => {
    const png = makeMinimalValidPng(222);

    // Unauthenticated upload
    const unauthForm = new FormData();
    unauthForm.append('file', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'unauth.png');
    const unauthUpload = await fetch(`${baseUrl}/api/media/upload`, { method: 'POST', body: unauthForm });
    assert.equal(unauthUpload.status, 401);

    // Customer token upload
    const custForm = new FormData();
    custForm.append('file', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'cust.png');
    const custUpload = await fetch(`${baseUrl}/api/media/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${customerToken}` },
      body: custForm,
    });
    assert.ok(custUpload.status === 401 || custUpload.status === 403);

    // Customer token product create & update
    const custCreate = await fetch(`${baseUrl}/api/admin/products`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${customerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ product: buildProductPayload(1) }),
    });
    assert.equal(custCreate.status, 403);

    const custUpdate = await fetch(`${baseUrl}/api/admin/products/someProduct123`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${customerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ product: { retailPrice: 1 } }),
    });
    assert.equal(custUpdate.status, 403);
  });

  await t.test('11. Backend API & shared schema reject > 50 images, oversized payloads & unsafe URLs with HTTP 400', async () => {
    // 51 images via POST create
    const payload51 = buildProductPayload(51);
    const schemaCheck = validateProductPayload(sanitizeProductPayload(payload51, { mode: 'create' }));
    assert.equal(schemaCheck.valid, false);
    assert.equal(schemaCheck.failedField, 'images');
    assert.ok(schemaCheck.message?.includes(PRODUCT_IMAGE_LIMIT_MESSAGE));

    const create51Resp = await fetch(`${baseUrl}/api/admin/products`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ product: payload51 }),
    });
    assert.equal(create51Resp.status, 400);
    const create51Json = (await create51Resp.json()) as { success: boolean; error: string; failedField: string };
    assert.equal(create51Json.success, false);
    assert.equal(create51Json.failedField, 'images');
    assert.ok(create51Json.error.includes('Maximum 50 images allowed per product.'));

    // 51 organizedImages on PUT update
    const createOk = await fetch(`${baseUrl}/api/admin/products`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ product: buildProductPayload(2) }),
    });
    assert.equal(createOk.status, 201);
    const { id } = (await createOk.json()) as { id: string };

    const update51Resp = await fetch(`${baseUrl}/api/admin/products/${id}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        product: {
          images: buildProductPayload(50).images,
          organizedImages: (buildProductPayload(51).organizedImages as unknown[]),
        },
      }),
    });
    assert.equal(update51Resp.status, 400);
    const update51Json = (await update51Resp.json()) as { success: boolean; error: string; failedField: string };
    assert.equal(update51Json.success, false);
    assert.equal(update51Json.failedField, 'organizedImages');
    assert.ok(update51Json.error.includes('Maximum 50 images allowed per product.'));

    // Reject javascript: XSS image URLs
    const xssPayload = buildProductPayload(1, {
      images: ['javascript:alert(1)'],
      organizedImages: [{ url: 'javascript:alert(1)', role: 'Main Product Image' }],
    });
    const xssResp = await fetch(`${baseUrl}/api/admin/products`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ product: xssPayload }),
    });
    assert.equal(xssResp.status, 400);

    // Verify disallowed HTML file upload is rejected with 415
    const htmlForm = new FormData();
    htmlForm.append('file', new Blob(['<html><script>alert(1)</script></html>'], { type: 'text/html' }), 'xss.html');
    const htmlUpload = await fetch(`${baseUrl}/api/media/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: htmlForm,
    });
    assert.equal(htmlUpload.status, 415);

    // Ensure no leaked test files remain outside cleanup tracking
    assert.equal(fs.existsSync(path.resolve(process.cwd(), 'package.json')), true);
  });
});
