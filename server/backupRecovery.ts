import crypto from 'crypto';
import type { Request, Response } from 'express';
import {
  ADMIN_REAUTH_MAX_AGE_SEC,
  BACKUP_RETENTION_DAYS,
  BACKUP_RETENTION_MS,
  RESTORE_SAFE_COLLECTIONS,
  isMainAdminEmail,
  type RestoreSafeCollection,
} from '../shared/businessPolicy.js';
import {
  firebaseConfig,
  fromFirestoreValue,
  requireMainAdminCaller,
  toFirestoreValue,
  verifyProductAdminCaller,
  verifyRecentAdminReauth,
  type VerifiedFirebaseUser,
} from './aiProductAssistant.js';
import { recordServerAdminAudit } from './adminAuditService.js';
import {
  defaultSecurityMonitoring,
  scrubSensitiveSecurityText,
} from './securityMonitoring.js';
import { FieldValue, Timestamp, getAdminFirebaseServices } from './firebaseAdmin.js';
import { extractClientIp } from './securityMiddleware.js';

function isTestRuntime(): boolean {
  return Boolean(process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV === 'test');
}

function normalizeFirestoreAdminValue(val: unknown): unknown {
  if (val === null || val === undefined) return val;
  if (Array.isArray(val)) return val.map(normalizeFirestoreAdminValue);
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'object') {
    const maybeTs = val as { toDate?: () => Date };
    if (typeof maybeTs.toDate === 'function') {
      try {
        return maybeTs.toDate().toISOString();
      } catch {
        return new Date().toISOString();
      }
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = normalizeFirestoreAdminValue(v);
    }
    return out;
  }
  return val;
}

export const BACKUP_EXPORT_COLLECTIONS = [
  'categories',
  'subcategories',
  'collections',
  'products',
  'policies',
  'appSettings',
  'coupons',
  'banners',
  'users',
  'orders',
  'adminConfig',
] as const;

const SECRET_FIELD_KEYS = new Set([
  'password',
  'secret',
  'token',
  'idToken',
  'accessToken',
  'refreshToken',
  'apiKey',
  'otp',
  'sessionSecret',
  'privateKey',
]);

export interface BackupDocumentBundle {
  schemaVersion: 1;
  brand: 'NikZorah Group of Companies';
  backupId: string;
  createdAtIso: string;
  retainUntilIso: string;
  retentionDays: number;
  checksumSha256: string;
  collections: Record<string, Record<string, Record<string, unknown>>>;
  recordCounts: Record<string, number>;
}

export interface BackupMetadataItem {
  backupId: string;
  createdAtIso: string;
  retainUntilIso: string;
  retentionDays: number;
  checksumSha256: string;
  collectionsIncluded: string[];
  totalRecords: number;
  status: 'completed' | 'failed';
  encryptedExport: boolean;
  triggeredByEmail: string;
  errorSummary?: string;
}

export interface BackupRestoreAuditItem {
  restoreId: string;
  selectedBackupId: string;
  selectedBackupDate: string;
  targetCollections: string[];
  requestedByEmail: string;
  preRestoreBackupId: string;
  preRestoreChecksumSha256: string;
  restoredCount: number;
  verifiedCount: number;
  status: 'completed' | 'failed' | 'rejected';
  createdAtIso: string;
  errorSummary?: string;
}

function getFirestoreBaseUrl(): string {
  const projectId = firebaseConfig.projectId;
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(dbId)}`;
}

function getDocName(collectionName: string, docId: string): string {
  const projectId = firebaseConfig.projectId;
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  return `projects/${projectId}/databases/${dbId}/documents/${collectionName}/${docId}`;
}

export function stripSecretFieldsFromDoc(docData: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(docData)) {
    if (SECRET_FIELD_KEYS.has(k)) continue;
    clean[k] = v;
  }
  return clean;
}

function sortObjectKeysDeep(val: unknown): unknown {
  if (Array.isArray(val)) return val.map(sortObjectKeysDeep);
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(val as Record<string, unknown>).sort()) {
      out[k] = sortObjectKeysDeep((val as Record<string, unknown>)[k]);
    }
    return out;
  }
  return val;
}

export function computeBackupCollectionsChecksum(
  collections: Record<string, Record<string, Record<string, unknown>>>
): string {
  const canonical = JSON.stringify(sortObjectKeysDeep(collections));
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function encryptBackupBundle(
  bundle: BackupDocumentBundle,
  passphrase: string
): {
  encrypted: true;
  algorithm: 'aes-256-gcm';
  saltB64: string;
  ivB64: string;
  authTagB64: string;
  ciphertextB64: string;
  checksumSha256: string;
} {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(passphrase, salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(bundle), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    encrypted: true,
    algorithm: 'aes-256-gcm',
    saltB64: salt.toString('base64'),
    ivB64: iv.toString('base64'),
    authTagB64: authTag.toString('base64'),
    ciphertextB64: ciphertext.toString('base64'),
    checksumSha256: bundle.checksumSha256,
  };
}

export function decryptBackupBundle(
  envelope: {
    saltB64: string;
    ivB64: string;
    authTagB64: string;
    ciphertextB64: string;
  },
  passphrase: string
): BackupDocumentBundle {
  const salt = Buffer.from(envelope.saltB64, 'base64');
  const iv = Buffer.from(envelope.ivB64, 'base64');
  const authTag = Buffer.from(envelope.authTagB64, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertextB64, 'base64');
  const key = crypto.scryptSync(passphrase, salt, 32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  return JSON.parse(plaintext) as BackupDocumentBundle;
}

export function validateBackupRestoreRequest(params: {
  caller: VerifiedFirebaseUser;
  selectedBackupDate?: string;
  explicitConfirm?: boolean;
  confirmPhrase?: string;
  targetCollections?: unknown[];
  bundle?: Partial<BackupDocumentBundle> | null;
  nowSec?: number;
}):
  | {
      ok: true;
      safeCollections: RestoreSafeCollection[];
      bundleCollections: Record<string, Record<string, Record<string, unknown>>>;
      checksumSha256: string;
    }
  | { ok: false; status: 400 | 403; code: string; error: string } {
  // Step 1 & 2: Main Admin ONLY
  if (params.caller.isMainAdmin !== true || !isMainAdminEmail(params.caller.email)) {
    return {
      ok: false,
      status: 403,
      code: 'MAIN_ADMIN_ONLY',
      error: 'Only the Main Admin may restore production database backups.',
    };
  }

  // Step 3: Fresh password reauthentication <= 120s
  const reauth = verifyRecentAdminReauth(params.caller, ADMIN_REAUTH_MAX_AGE_SEC, params.nowSec);
  if (reauth.ok === false) {
    return {
      ok: false,
      status: 403,
      code: reauth.code,
      error: reauth.error,
    };
  }

  // Step 4: Scope & explicit confirmation
  if (
    params.explicitConfirm !== true ||
    params.confirmPhrase !== 'RESTORE NIKZORAH DATA' ||
    typeof params.selectedBackupDate !== 'string' ||
    params.selectedBackupDate.trim().length < 8
  ) {
    return {
      ok: false,
      status: 400,
      code: 'EXPLICIT_CONFIRMATION_REQUIRED',
      error:
        'Restore requires explicit confirmation, backup date confirmation, and exact confirmation phrase "RESTORE NIKZORAH DATA".',
    };
  }

  const bundle = params.bundle;
  if (!bundle || typeof bundle !== 'object' || !bundle.collections || typeof bundle.collections !== 'object') {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_BACKUP_BUNDLE',
      error: 'Provide a valid NikZorah backup snapshot bundle.',
    };
  }

  // Step 5: Verify cryptographic SHA-256 checksum
  const computedChecksum = computeBackupCollectionsChecksum(
    bundle.collections as Record<string, Record<string, Record<string, unknown>>>
  );
  if (
    !bundle.checksumSha256 ||
    typeof bundle.checksumSha256 !== 'string' ||
    bundle.checksumSha256 !== computedChecksum
  ) {
    return {
      ok: false,
      status: 400,
      code: 'BACKUP_CHECKSUM_MISMATCH',
      error: 'Backup integrity verification failed (SHA-256 checksum mismatch). Restore aborted safely.',
    };
  }

  // Step 6: Validate collection scope against safe allowlist (never blind-overwriting immutable logs)
  const requestedCols = Array.isArray(params.targetCollections)
    ? params.targetCollections.map((c) => String(c || '').trim())
    : Object.keys(bundle.collections).filter((c) =>
        (RESTORE_SAFE_COLLECTIONS as readonly string[]).includes(c)
      );

  const safeCollections: RestoreSafeCollection[] = [];
  for (const col of requestedCols) {
    if (!(RESTORE_SAFE_COLLECTIONS as readonly string[]).includes(col)) {
      return {
        ok: false,
        status: 400,
        code: 'DISALLOWED_RESTORE_COLLECTION',
        error: `Collection "${col}" is protected or outside the allowed restore scope.`,
      };
    }
    if (bundle.collections[col]) {
      safeCollections.push(col as RestoreSafeCollection);
    }
  }

  if (safeCollections.length === 0) {
    return {
      ok: false,
      status: 400,
      code: 'NO_RESTORE_COLLECTIONS_SELECTED',
      error: 'Select at least one valid collection present in the backup snapshot.',
    };
  }

  return {
    ok: true,
    safeCollections,
    bundleCollections: bundle.collections as Record<string, Record<string, Record<string, unknown>>>,
    checksumSha256: computedChecksum,
  };
}

const backupHistoryBuffer: BackupMetadataItem[] = [];
const restoreAuditBuffer: BackupRestoreAuditItem[] = [];

async function fetchCollectionDocsMap(
  collectionName: string,
  idToken: string
): Promise<Record<string, Record<string, unknown>>> {
  if (!firebaseConfig.projectId) return {};

  if (!isTestRuntime()) {
    const services = getAdminFirebaseServices();
    if (services.ok) {
      const docs: Record<string, Record<string, unknown>> = {};
      const snap = await services.firestore.collection(collectionName).get();
      for (const docSnap of snap.docs) {
        const normalized = normalizeFirestoreAdminValue(docSnap.data() || {}) as Record<string, unknown>;
        docs[docSnap.id] = stripSecretFieldsFromDoc(normalized);
      }
      return docs;
    }
  }

  if (!idToken) return {};
  const docs: Record<string, Record<string, unknown>> = {};
  let pageToken = '';
  let guard = 0;

  while (guard < 12) {
    guard += 1;
    const url = `${getFirestoreBaseUrl()}/documents/${encodeURIComponent(
      collectionName
    )}?pageSize=200${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (resp.status === 404) break;
    if (!resp.ok) {
      throw new Error(`Failed reading collection "${collectionName}" (HTTP ${resp.status}).`);
    }
    const data = (await resp.json()) as {
      documents?: Array<{ name?: string; fields?: Record<string, unknown> }>;
      nextPageToken?: string;
    };
    for (const d of data.documents || []) {
      const docId = d.name?.split('/').pop() || '';
      if (!docId) continue;
      const parsed: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(d.fields || {})) {
        parsed[k] = fromFirestoreValue(v);
      }
      docs[docId] = stripSecretFieldsFromDoc(parsed);
    }
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }

  return docs;
}

export async function createCollectionBackupBundle(params: {
  idToken: string;
  collections?: readonly string[];
}): Promise<BackupDocumentBundle> {
  const targetCols = params.collections?.length
    ? params.collections
    : BACKUP_EXPORT_COLLECTIONS;
  const nowMs = Date.now();
  const createdAtIso = new Date(nowMs).toISOString();
  const retainUntilIso = new Date(nowMs + BACKUP_RETENTION_MS).toISOString();
  const backupId = `bkp_${nowMs}_${crypto.randomBytes(4).toString('hex')}`;

  const collections: Record<string, Record<string, Record<string, unknown>>> = {};
  const recordCounts: Record<string, number> = {};

  for (const col of targetCols) {
    const colDocs = await fetchCollectionDocsMap(col, params.idToken);
    collections[col] = colDocs;
    recordCounts[col] = Object.keys(colDocs).length;
  }

  const checksumSha256 = computeBackupCollectionsChecksum(collections);

  return {
    schemaVersion: 1,
    brand: 'NikZorah Group of Companies',
    backupId,
    createdAtIso,
    retainUntilIso,
    retentionDays: BACKUP_RETENTION_DAYS,
    checksumSha256,
    collections,
    recordCounts,
  };
}

async function persistBackupMetadata(
  idToken: string,
  meta: BackupMetadataItem,
  extra?: { storageLocation?: string; chunkCount?: number }
): Promise<void> {
  backupHistoryBuffer.unshift(meta);
  if (backupHistoryBuffer.length > 100) {
    backupHistoryBuffer.length = 100;
  }
  if (!firebaseConfig.projectId) return;

  if (!isTestRuntime()) {
    const services = getAdminFirebaseServices();
    if (services.ok) {
      try {
        await services.firestore
          .collection('databaseBackups')
          .doc(meta.backupId)
          .set({
            backupId: meta.backupId,
            retentionDays: meta.retentionDays,
            retainUntil: Timestamp.fromDate(new Date(meta.retainUntilIso)),
            createdAtIso: meta.createdAtIso,
            retainUntilIso: meta.retainUntilIso,
            checksumSha256: meta.checksumSha256,
            collectionsIncluded: meta.collectionsIncluded,
            totalRecords: meta.totalRecords,
            status: meta.status,
            encryptedExport: meta.encryptedExport,
            triggeredByEmail: meta.triggeredByEmail,
            errorSummary: scrubSensitiveSecurityText(meta.errorSummary || '', 280),
            ...(extra?.storageLocation ? { storageLocation: extra.storageLocation } : {}),
            ...(typeof extra?.chunkCount === 'number' ? { chunkCount: extra.chunkCount } : {}),
            createdAt: FieldValue.serverTimestamp(),
          });
        return;
      } catch {
        // Fall back to REST if idToken supplied
      }
    }
  }

  if (!idToken) return;
  await fetch(`${getFirestoreBaseUrl()}/documents:commit`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      writes: [
        {
          update: {
            name: getDocName('databaseBackups', meta.backupId),
            fields: {
              backupId: toFirestoreValue(meta.backupId),
              retentionDays: toFirestoreValue(meta.retentionDays),
              retainUntil: { timestampValue: meta.retainUntilIso },
              checksumSha256: toFirestoreValue(meta.checksumSha256),
              collectionsIncluded: toFirestoreValue(meta.collectionsIncluded),
              totalRecords: toFirestoreValue(meta.totalRecords),
              status: toFirestoreValue(meta.status),
              encryptedExport: toFirestoreValue(meta.encryptedExport),
              triggeredByEmail: toFirestoreValue(meta.triggeredByEmail),
              errorSummary: toFirestoreValue(scrubSensitiveSecurityText(meta.errorSummary || '', 280)),
            },
          },
          currentDocument: { exists: false },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
        },
      ],
    }),
  }).catch(() => undefined);
}

async function persistEncryptedBackupArchive(
  backupId: string,
  retainUntilIso: string,
  envelope: ReturnType<typeof encryptBackupBundle>
): Promise<{ storageLocation: string; chunkCount: number }> {
  const serialized = JSON.stringify(envelope);
  const blobToken = (process.env.BLOB_READ_WRITE_TOKEN || '').trim();
  if (blobToken) {
    try {
      const resp = await fetch(
        `https://blob.vercel-storage.com/nikzorah/backups/${encodeURIComponent(backupId)}.enc.json`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${blobToken}`,
            'x-api-version': '7',
            'x-content-type': 'application/json',
            'x-add-random-suffix': '0',
            'content-type': 'application/json',
          },
          body: serialized,
        }
      );
      if (resp.ok) {
        const parsed = (await resp.json().catch(() => ({}))) as { url?: string };
        if (parsed.url) {
          return { storageLocation: `vercel_blob:${parsed.url}`, chunkCount: 1 };
        }
      }
    } catch {
      // Fall back to Firestore archive chunks below
    }
  }

  const services = getAdminFirebaseServices();
  if (!services.ok) {
    throw new Error('Admin Firestore SDK unavailable to persist encrypted backup archive.');
  }

  // Split serialized encrypted envelope into <= 600 KB Firestore-safe document chunks
  const CHUNK_SIZE = 600_000;
  const totalChunks = Math.max(1, Math.ceil(serialized.length / CHUNK_SIZE));
  const retainTs = Timestamp.fromDate(new Date(retainUntilIso));
  for (let i = 0; i < totalChunks; i += 1) {
    const chunkSlice = serialized.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
    await services.firestore
      .collection('databaseBackupArchives')
      .doc(`${backupId}_chunk_${i}`)
      .set({
        backupId,
        chunkIndex: i,
        totalChunks,
        checksumSha256: envelope.checksumSha256,
        payloadChunk: chunkSlice,
        retainUntil: retainTs,
        createdAt: FieldValue.serverTimestamp(),
      });
  }
  return { storageLocation: 'firestore_databaseBackupArchives', chunkCount: totalChunks };
}

async function pruneExpiredBackupsAndArchives(): Promise<number> {
  if (isTestRuntime() || !firebaseConfig.projectId) return 0;
  const services = getAdminFirebaseServices();
  if (!services.ok) return 0;

  const nowTs = Timestamp.fromDate(new Date());
  let deleted = 0;
  try {
    const expiredSnap = await services.firestore
      .collection('databaseBackups')
      .where('retainUntil', '<', nowTs)
      .limit(50)
      .get();
    for (const docSnap of expiredSnap.docs) {
      const backupId = docSnap.id;
      const chunksSnap = await services.firestore
        .collection('databaseBackupArchives')
        .where('backupId', '==', backupId)
        .limit(100)
        .get();
      for (const chunkDoc of chunksSnap.docs) {
        await chunkDoc.ref.delete().catch(() => undefined);
      }
      await docSnap.ref.delete().catch(() => undefined);
      deleted += 1;
    }
  } catch {
    // Non-fatal cleanup
  }
  return deleted;
}

export async function handleListBackups(req: Request, res: Response): Promise<void> {
  const caller = await requireMainAdminCaller(req, res);
  if (!caller) return;

  let firestoreBackups: BackupMetadataItem[] = [];
  if (firebaseConfig.projectId) {
    let readViaAdminSdk = false;
    if (!isTestRuntime()) {
      const services = getAdminFirebaseServices();
      if (services.ok) {
        readViaAdminSdk = true;
        try {
          const snap = await services.firestore
            .collection('databaseBackups')
            .orderBy('createdAt', 'desc')
            .limit(60)
            .get();
          firestoreBackups = snap.docs.map((docSnap) => {
            const out = normalizeFirestoreAdminValue(docSnap.data() || {}) as Record<string, unknown>;
            return {
              backupId: String(out.backupId || docSnap.id),
              createdAtIso: String(out.createdAt || out.createdAtIso || new Date().toISOString()),
              retainUntilIso: String(out.retainUntil || out.retainUntilIso || ''),
              retentionDays: Number(out.retentionDays || BACKUP_RETENTION_DAYS),
              checksumSha256: String(out.checksumSha256 || ''),
              collectionsIncluded: Array.isArray(out.collectionsIncluded)
                ? out.collectionsIncluded.map(String)
                : [],
              totalRecords: Number(out.totalRecords || 0),
              status: out.status === 'failed' ? 'failed' : 'completed',
              encryptedExport: Boolean(out.encryptedExport),
              triggeredByEmail: String(out.triggeredByEmail || ''),
              errorSummary: typeof out.errorSummary === 'string' && out.errorSummary ? out.errorSummary : undefined,
            };
          });
        } catch {
          firestoreBackups = [];
        }
      }
    }

    if (!readViaAdminSdk) {
      try {
        const resp = await fetch(
          `${getFirestoreBaseUrl()}/documents/databaseBackups?pageSize=60`,
          { headers: { Authorization: `Bearer ${caller.idToken}` } }
        );
        if (resp.ok) {
          const data = (await resp.json()) as {
            documents?: Array<{ name?: string; fields?: Record<string, unknown> }>;
          };
          firestoreBackups = (data.documents || []).map((doc) => {
            const out: Record<string, unknown> = {};
            for (const [k, v] of Object.entries(doc.fields || {})) {
              out[k] = fromFirestoreValue(v);
            }
            return {
              backupId: String(out.backupId || doc.name?.split('/').pop() || ''),
              createdAtIso: String(out.createdAt || new Date().toISOString()),
              retainUntilIso: String(out.retainUntil || ''),
              retentionDays: Number(out.retentionDays || BACKUP_RETENTION_DAYS),
              checksumSha256: String(out.checksumSha256 || ''),
              collectionsIncluded: Array.isArray(out.collectionsIncluded)
                ? out.collectionsIncluded.map(String)
                : [],
              totalRecords: Number(out.totalRecords || 0),
              status: out.status === 'failed' ? 'failed' : 'completed',
              encryptedExport: Boolean(out.encryptedExport),
              triggeredByEmail: String(out.triggeredByEmail || ''),
              errorSummary: typeof out.errorSummary === 'string' ? out.errorSummary : undefined,
            };
          });
        }
      } catch {
        firestoreBackups = [];
      }
    }
  }

  const byId = new Map<string, BackupMetadataItem>();
  for (const b of [...firestoreBackups, ...backupHistoryBuffer]) {
    if (b.backupId && !byId.has(b.backupId)) byId.set(b.backupId, b);
  }
  const merged = Array.from(byId.values()).sort((a, b) =>
    b.createdAtIso.localeCompare(a.createdAtIso)
  );

  const cronConfigured = Boolean(
    (process.env.BACKUP_CRON_SECRET || '').trim() || (process.env.CRON_SECRET || '').trim()
  );

  res.json({
    ok: true,
    isMainAdmin: caller.isMainAdmin === true || isMainAdminEmail(caller.email),
    retentionDays: BACKUP_RETENTION_DAYS,
    safeRestoreCollections: RESTORE_SAFE_COLLECTIONS,
    backups: merged.slice(0, 40),
    restoreHistory: restoreAuditBuffer.slice(0, 20),
    infrastructureStatus: {
      automatedManagedFirestoreDailyBackup: false,
      reason:
        'Scheduled Vercel Cron encrypted backup export (/api/admin/backups/cron) with 30-day retention tracking and protected Main-Admin restore is active when CRON_SECRET/BACKUP_CRON_SECRET and BACKUP_EXPORT_PASSPHRASE are configured.',
      encryptionEnvConfigured: Boolean((process.env.BACKUP_EXPORT_PASSPHRASE || '').trim()),
      cronSecretConfigured: cronConfigured,
    },
  });
}

export async function handleExportBackupSnapshot(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  if (caller.isMainAdmin !== true || !isMainAdminEmail(caller.email)) {
    res.status(403).json({
      ok: false,
      code: 'MAIN_ADMIN_ONLY',
      error: 'Only the Main Admin may export complete database snapshots.',
    });
    return;
  }

  const reauth = verifyRecentAdminReauth(caller, ADMIN_REAUTH_MAX_AGE_SEC);
  if (reauth.ok === false) {
    res.status(reauth.status).json({
      ok: false,
      code: reauth.code,
      error: reauth.error,
    });
    return;
  }

  const body = (req.body || {}) as { encryptPassphrase?: string };
  const passphrase =
    typeof body.encryptPassphrase === 'string' && body.encryptPassphrase.trim().length >= 8
      ? body.encryptPassphrase.trim()
      : (process.env.BACKUP_EXPORT_PASSPHRASE || '').trim();

  try {
    const bundle = await createCollectionBackupBundle({ idToken: caller.idToken });
    const totalRecords = Object.values(bundle.recordCounts).reduce((a, b) => a + b, 0);
    const meta: BackupMetadataItem = {
      backupId: bundle.backupId,
      createdAtIso: bundle.createdAtIso,
      retainUntilIso: bundle.retainUntilIso,
      retentionDays: BACKUP_RETENTION_DAYS,
      checksumSha256: bundle.checksumSha256,
      collectionsIncluded: Object.keys(bundle.collections),
      totalRecords,
      status: 'completed',
      encryptedExport: Boolean(passphrase),
      triggeredByEmail: caller.email,
    };

    await persistBackupMetadata(caller.idToken, meta);

    defaultSecurityMonitoring.recordLog({
      eventType: 'backup_failure',
      severity: 'low',
      actorUid: caller.uid,
      actorEmail: caller.email,
      targetPath: `databaseBackups/${bundle.backupId}`,
      clientIp: extractClientIp(req),
      summary: `Main Admin exported checksummed backup ${bundle.backupId} (${totalRecords} records, encrypted=${Boolean(passphrase)}, sha256=${bundle.checksumSha256.slice(0, 12)}...).`,
      outcome: 'allowed',
      idToken: caller.idToken,
    });

    await defaultSecurityMonitoring.flushPersistence();

    await recordServerAdminAudit({
      idToken: caller.idToken,
      action: 'backup_export',
      caller,
      targetPath: `databaseBackups/${bundle.backupId}`,
      summary: `Exported verified database snapshot ${bundle.backupId} (${totalRecords} records).`,
      result: 'success',
    });

    res.json({
      ok: true,
      metadata: meta,
      downloadPayload: passphrase ? encryptBackupBundle(bundle, passphrase) : bundle,
    });
  } catch (err) {
    const failedId = `bkp_fail_${Date.now()}`;
    const nowIso = new Date().toISOString();
    const failMeta: BackupMetadataItem = {
      backupId: failedId,
      createdAtIso: nowIso,
      retainUntilIso: new Date(Date.now() + BACKUP_RETENTION_MS).toISOString(),
      retentionDays: BACKUP_RETENTION_DAYS,
      checksumSha256: '0'.repeat(64),
      collectionsIncluded: [...BACKUP_EXPORT_COLLECTIONS],
      totalRecords: 0,
      status: 'failed',
      encryptedExport: false,
      triggeredByEmail: caller.email,
      errorSummary: scrubSensitiveSecurityText(err instanceof Error ? err.message : 'Backup export failed'),
    };
    await persistBackupMetadata(caller.idToken, failMeta);

    await defaultSecurityMonitoring.raiseAlert({
      triggerType: 'backup_failure',
      severity: 'high',
      actorUid: caller.uid,
      actorEmail: caller.email,
      targetPath: `databaseBackups/${failedId}`,
      clientIp: extractClientIp(req),
      summary: `Database backup export ${failedId} failed: ${failMeta.errorSummary || 'read failure'}. Immediate review recommended.`,
      idToken: caller.idToken,
    });

    res.status(500).json({
      ok: false,
      code: 'BACKUP_EXPORT_FAILED',
      error: 'Unable to complete database backup export. Security alert recorded.',
    });
  }
}

export async function handleMainAdminRestoreBackup(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  const body = (req.body || {}) as {
    selectedBackupDate?: string;
    explicitConfirm?: boolean;
    confirmPhrase?: string;
    confirmationPhrase?: string;
    targetCollections?: unknown[];
    decryptPassphrase?: string;
    decryptionPassphrase?: string;
    bundle?: Partial<BackupDocumentBundle> & {
      encrypted?: boolean;
      saltB64?: string;
      ivB64?: string;
      authTagB64?: string;
      ciphertextB64?: string;
    };
    encryptedEnvelope?: Partial<BackupDocumentBundle> & {
      encrypted?: boolean;
      saltB64?: string;
      ivB64?: string;
      authTagB64?: string;
      ciphertextB64?: string;
    };
  };

  const normalizedConfirmPhrase =
    typeof body.confirmPhrase === 'string' && body.confirmPhrase.trim()
      ? body.confirmPhrase
      : body.confirmationPhrase;
  const normalizedDecryptPassphrase =
    typeof body.decryptPassphrase === 'string' && body.decryptPassphrase.trim()
      ? body.decryptPassphrase.trim()
      : typeof body.decryptionPassphrase === 'string' && body.decryptionPassphrase.trim()
      ? body.decryptionPassphrase.trim()
      : '';

  let resolvedBundle: Partial<BackupDocumentBundle> | null = body.bundle || body.encryptedEnvelope || null;
  if (
    resolvedBundle &&
    'encrypted' in resolvedBundle &&
    resolvedBundle.encrypted === true &&
    typeof (resolvedBundle as { ciphertextB64?: string }).ciphertextB64 === 'string'
  ) {
    const passphrase = normalizedDecryptPassphrase || (process.env.BACKUP_EXPORT_PASSPHRASE || '').trim();
    if (!passphrase) {
      res.status(400).json({
        ok: false,
        code: 'BACKUP_PASSPHRASE_REQUIRED',
        error: 'This encrypted backup requires your decryption passphrase.',
      });
      return;
    }
    try {
      const enc = resolvedBundle as unknown as {
        saltB64: string;
        ivB64: string;
        authTagB64: string;
        ciphertextB64: string;
      };
      resolvedBundle = decryptBackupBundle(enc, passphrase);
    } catch {
      res.status(400).json({
        ok: false,
        code: 'BACKUP_DECRYPT_FAILED',
        error: 'Incorrect decryption passphrase or corrupted encrypted backup archive.',
      });
      return;
    }
  }

  const check = validateBackupRestoreRequest({
    caller,
    selectedBackupDate: body.selectedBackupDate,
    explicitConfirm: body.explicitConfirm,
    confirmPhrase: normalizedConfirmPhrase,
    targetCollections: body.targetCollections,
    bundle: resolvedBundle,
  });

  if (check.ok === false) {
    await defaultSecurityMonitoring.raiseAlert({
      triggerType: 'restore_operation',
      severity: 'high',
      actorUid: caller.uid,
      actorEmail: caller.email,
      targetPath: 'backupRestoreRequests',
      clientIp: extractClientIp(req),
      summary: `Blocked protected restore request by ${caller.email}: ${check.code}.`,
      idToken: caller.idToken,
    });
    res.status(check.status).json({
      ok: false,
      code: check.code,
      error: check.error,
    });
    return;
  }

  const restoreId = `restore_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

  try {
    // Step 7: Pre-Restore Safety Snapshot BEFORE writing anything
    const preRestoreSnapshot = await createCollectionBackupBundle({
      idToken: caller.idToken,
      collections: check.safeCollections,
    });
    const preTotal = Object.values(preRestoreSnapshot.recordCounts).reduce((a, b) => a + b, 0);
    await persistBackupMetadata(caller.idToken, {
      backupId: preRestoreSnapshot.backupId,
      createdAtIso: preRestoreSnapshot.createdAtIso,
      retainUntilIso: preRestoreSnapshot.retainUntilIso,
      retentionDays: BACKUP_RETENTION_DAYS,
      checksumSha256: preRestoreSnapshot.checksumSha256,
      collectionsIncluded: check.safeCollections,
      totalRecords: preTotal,
      status: 'completed',
      encryptedExport: false,
      triggeredByEmail: caller.email,
    });

    // Step 8: Controlled writes per selected safe collection (Admin SDK first in production)
    const services = !isTestRuntime() ? getAdminFirebaseServices() : { ok: false as const };
    let restoredDocCount = 0;

    if (services.ok) {
      let batch = services.firestore.batch();
      let batchOps = 0;
      for (const col of check.safeCollections) {
        const colDocs = check.bundleCollections[col] || {};
        for (const [docId, docFieldsRaw] of Object.entries(colDocs)) {
          if (!/^[a-zA-Z0-9_-]{1,128}$/.test(docId) || !docFieldsRaw || typeof docFieldsRaw !== 'object') {
            continue;
          }
          const cleaned = stripSecretFieldsFromDoc(docFieldsRaw);
          delete cleaned.updatedAt;
          if (typeof cleaned.createdAt === 'string' && !Number.isNaN(Date.parse(cleaned.createdAt))) {
            cleaned.createdAt = Timestamp.fromDate(new Date(cleaned.createdAt));
          } else {
            delete cleaned.createdAt;
          }
          cleaned.updatedAt = FieldValue.serverTimestamp();
          batch.set(services.firestore.collection(col).doc(docId), cleaned, { merge: true });
          batchOps += 1;
          restoredDocCount += 1;
          if (batchOps >= 400) {
            await batch.commit();
            batch = services.firestore.batch();
            batchOps = 0;
          }
        }
      }
      if (batchOps > 0) {
        await batch.commit();
      }
    } else {
      const writes: Array<Record<string, unknown>> = [];
      for (const col of check.safeCollections) {
        const colDocs = check.bundleCollections[col] || {};
        for (const [docId, docFieldsRaw] of Object.entries(colDocs)) {
          if (!/^[a-zA-Z0-9_-]{1,128}$/.test(docId) || !docFieldsRaw || typeof docFieldsRaw !== 'object') {
            continue;
          }
          const cleaned = stripSecretFieldsFromDoc(docFieldsRaw);
          delete cleaned.updatedAt;
          const fields: Record<string, unknown> = {};
          const transforms: Array<{ fieldPath: string; setToServerValue: string }> = [
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ];
          for (const [k, v] of Object.entries(cleaned)) {
            if (k === 'createdAt') {
              if (typeof v === 'string' && !Number.isNaN(Date.parse(v))) {
                fields[k] = { timestampValue: new Date(v).toISOString() };
              }
              continue;
            }
            fields[k] = toFirestoreValue(v);
          }
          writes.push({
            update: {
              name: getDocName(col, docId),
              fields,
            },
            updateTransforms: transforms,
          });
        }
      }
      restoredDocCount = writes.length;

      if (firebaseConfig.projectId && writes.length > 0) {
        for (let i = 0; i < writes.length; i += 400) {
          const chunk = writes.slice(i, i + 400);
          const commitResp = await fetch(`${getFirestoreBaseUrl()}/documents:commit`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${caller.idToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ writes: chunk }),
          });
          if (!commitResp.ok) {
            throw new Error(`Firestore restore commit rejected (HTTP ${commitResp.status}).`);
          }
        }
      }
    }

    // Step 9: Post-restore verification
    let verifiedCount = 0;
    if (firebaseConfig.projectId) {
      for (const col of check.safeCollections) {
        const afterMap = await fetchCollectionDocsMap(col, caller.idToken);
        verifiedCount += Object.keys(afterMap).length;
      }
    }

    const auditEntry: BackupRestoreAuditItem = {
      restoreId,
      selectedBackupId: String(resolvedBundle?.backupId || 'manual_upload').slice(0, 80),
      selectedBackupDate: String(body.selectedBackupDate || '').slice(0, 40),
      targetCollections: check.safeCollections,
      requestedByEmail: caller.email,
      preRestoreBackupId: preRestoreSnapshot.backupId,
      preRestoreChecksumSha256: preRestoreSnapshot.checksumSha256,
      restoredCount: restoredDocCount,
      verifiedCount,
      status: 'completed',
      createdAtIso: new Date().toISOString(),
    };
    restoreAuditBuffer.unshift(auditEntry);

    // Step 10: Persist restore approval & execution audit + raise alert
    if (firebaseConfig.projectId) {
      if (services.ok) {
        await services.firestore
          .collection('backupRestoreRequests')
          .doc(restoreId)
          .set({
            restoreId,
            selectedBackupId: auditEntry.selectedBackupId,
            selectedBackupDate: auditEntry.selectedBackupDate,
            targetCollections: auditEntry.targetCollections,
            requestedByEmail: caller.email,
            preRestoreBackupId: preRestoreSnapshot.backupId,
            preRestoreChecksumSha256: preRestoreSnapshot.checksumSha256,
            restoredCount: restoredDocCount,
            verifiedCount,
            status: 'completed',
            createdAt: FieldValue.serverTimestamp(),
          })
          .catch(() => undefined);
      } else {
        await fetch(`${getFirestoreBaseUrl()}/documents:commit`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${caller.idToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            writes: [
              {
                update: {
                  name: getDocName('backupRestoreRequests', restoreId),
                  fields: {
                    restoreId: toFirestoreValue(restoreId),
                    selectedBackupId: toFirestoreValue(auditEntry.selectedBackupId),
                    selectedBackupDate: toFirestoreValue(auditEntry.selectedBackupDate),
                    targetCollections: toFirestoreValue(auditEntry.targetCollections),
                    requestedByEmail: toFirestoreValue(caller.email),
                    preRestoreBackupId: toFirestoreValue(preRestoreSnapshot.backupId),
                    preRestoreChecksumSha256: toFirestoreValue(preRestoreSnapshot.checksumSha256),
                    restoredCount: toFirestoreValue(restoredDocCount),
                    verifiedCount: toFirestoreValue(verifiedCount),
                    status: toFirestoreValue('completed'),
                  },
                },
                currentDocument: { exists: false },
                updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
              },
            ],
          }),
        }).catch(() => undefined);
      }
    }

    await defaultSecurityMonitoring.raiseAlert({
      triggerType: 'restore_operation',
      severity: 'high',
      actorUid: caller.uid,
      actorEmail: caller.email,
      targetPath: `backupRestoreRequests/${restoreId}`,
      clientIp: extractClientIp(req),
      summary: `Main Admin executed protected restore ${restoreId} across [${check.safeCollections.join(', ')}] (${restoredDocCount} docs). Pre-restore snapshot: ${preRestoreSnapshot.backupId}.`,
      idToken: caller.idToken,
    });

    await recordServerAdminAudit({
      idToken: caller.idToken,
      action: 'backup_restore',
      caller,
      targetPath: `backupRestoreRequests/${restoreId}`,
      summary: `Restored ${restoredDocCount} documents across ${check.safeCollections.join(', ')}. Safety snapshot: ${preRestoreSnapshot.backupId}.`,
      result: 'success',
    });

    res.json({
      ok: true,
      restore: auditEntry,
      preRestoreSafetySnapshot: {
        backupId: preRestoreSnapshot.backupId,
        checksumSha256: preRestoreSnapshot.checksumSha256,
        totalRecords: preTotal,
      },
    });
  } catch (err) {
    const errSummary = scrubSensitiveSecurityText(err instanceof Error ? err.message : 'Restore failed');
    await defaultSecurityMonitoring.raiseAlert({
      triggerType: 'restore_operation',
      severity: 'critical',
      actorUid: caller.uid,
      actorEmail: caller.email,
      targetPath: `backupRestoreRequests/${restoreId}`,
      clientIp: extractClientIp(req),
      summary: `Protected restore ${restoreId} failed: ${errSummary}`,
      idToken: caller.idToken,
    });

    res.status(500).json({
      ok: false,
      code: 'BACKUP_RESTORE_FAILED',
      error: 'Unable to complete database restore. Check pre-restore snapshot metadata.',
    });
  }
}

export async function handleDailyBackupCronHook(req: Request, res: Response): Promise<void> {
  const configuredSecrets = [process.env.BACKUP_CRON_SECRET, process.env.CRON_SECRET]
    .map((s) => (s || '').trim())
    .filter(Boolean);

  if (configuredSecrets.length === 0) {
    res.status(503).json({
      ok: false,
      code: 'CRON_BACKUP_DISABLED',
      error:
        'Automated cron backup hook is disabled because neither CRON_SECRET nor BACKUP_CRON_SECRET is configured.',
    });
    return;
  }

  const authHeader = String(req.headers.authorization || '').trim();
  const aBuf = Buffer.from(authHeader, 'utf8');
  const authorized = configuredSecrets.some((secret) => {
    const eBuf = Buffer.from(`Bearer ${secret}`, 'utf8');
    return aBuf.length === eBuf.length && crypto.timingSafeEqual(aBuf, eBuf);
  });

  if (!authorized) {
    res.status(401).json({ ok: false, code: 'UNAUTHORIZED_CRON', error: 'Invalid cron authorization.' });
    return;
  }

  const passphrase = (process.env.BACKUP_EXPORT_PASSPHRASE || '').trim();
  if (passphrase.length < 8) {
    await defaultSecurityMonitoring.raiseAlert({
      triggerType: 'backup_failure',
      severity: 'high',
      actorUid: 'system_cron',
      actorEmail: 'cron@nikzorah',
      targetPath: 'databaseBackups/cron',
      clientIp: extractClientIp(req),
      summary:
        'Scheduled daily backup skipped safely because BACKUP_EXPORT_PASSPHRASE is missing or shorter than 8 characters (plaintext archive blocked).',
    });
    res.status(503).json({
      ok: false,
      code: 'BACKUP_ENCRYPTION_REQUIRED',
      error:
        'Scheduled backup requires BACKUP_EXPORT_PASSPHRASE (>= 8 characters) so archives are never stored in plaintext.',
    });
    return;
  }

  if (isTestRuntime()) {
    const mockBundle = await createCollectionBackupBundle({ idToken: '', collections: [] });
    const encrypted = encryptBackupBundle(mockBundle, passphrase);
    const meta: BackupMetadataItem = {
      backupId: mockBundle.backupId,
      createdAtIso: mockBundle.createdAtIso,
      retainUntilIso: mockBundle.retainUntilIso,
      retentionDays: BACKUP_RETENTION_DAYS,
      checksumSha256: encrypted.checksumSha256,
      collectionsIncluded: [...BACKUP_EXPORT_COLLECTIONS],
      totalRecords: 0,
      status: 'completed',
      encryptedExport: true,
      triggeredByEmail: 'system_cron',
    };
    await persistBackupMetadata('', meta);
    res.json({
      ok: true,
      backupId: mockBundle.backupId,
      checksumSha256: encrypted.checksumSha256,
      encrypted: true,
      totalRecords: 0,
      prunedCount: 0,
      retentionDays: BACKUP_RETENTION_DAYS,
      checkedAtIso: new Date().toISOString(),
    });
    return;
  }

  try {
    const bundle = await createCollectionBackupBundle({ idToken: '' });
    const encrypted = encryptBackupBundle(bundle, passphrase);
    const totalRecords = Object.values(bundle.recordCounts).reduce((a, b) => a + b, 0);
    const archiveDest = await persistEncryptedBackupArchive(
      bundle.backupId,
      bundle.retainUntilIso,
      encrypted
    );

    const meta: BackupMetadataItem = {
      backupId: bundle.backupId,
      createdAtIso: bundle.createdAtIso,
      retainUntilIso: bundle.retainUntilIso,
      retentionDays: BACKUP_RETENTION_DAYS,
      checksumSha256: bundle.checksumSha256,
      collectionsIncluded: Object.keys(bundle.collections),
      totalRecords,
      status: 'completed',
      encryptedExport: true,
      triggeredByEmail: 'system_cron',
    };
    await persistBackupMetadata('', meta, archiveDest);
    const prunedCount = await pruneExpiredBackupsAndArchives();

    defaultSecurityMonitoring.recordLog({
      eventType: 'backup_failure',
      severity: 'low',
      actorUid: 'system_cron',
      actorEmail: 'system_cron',
      targetPath: `databaseBackups/${bundle.backupId}`,
      clientIp: extractClientIp(req),
      summary: `Scheduled encrypted daily backup ${bundle.backupId} completed (${totalRecords} records, pruned=${prunedCount}).`,
      outcome: 'allowed',
    });
    await defaultSecurityMonitoring.flushPersistence();

    res.json({
      ok: true,
      backupId: bundle.backupId,
      checksumSha256: bundle.checksumSha256,
      encrypted: true,
      totalRecords,
      prunedCount,
      storageLocation: archiveDest.storageLocation,
      retentionDays: BACKUP_RETENTION_DAYS,
      checkedAtIso: new Date().toISOString(),
    });
  } catch (err) {
    const failedId = `bkp_cron_fail_${Date.now()}`;
    const errSummary = scrubSensitiveSecurityText(err instanceof Error ? err.message : 'Cron backup failed');
    await persistBackupMetadata('', {
      backupId: failedId,
      createdAtIso: new Date().toISOString(),
      retainUntilIso: new Date(Date.now() + BACKUP_RETENTION_MS).toISOString(),
      retentionDays: BACKUP_RETENTION_DAYS,
      checksumSha256: '0'.repeat(64),
      collectionsIncluded: [...BACKUP_EXPORT_COLLECTIONS],
      totalRecords: 0,
      status: 'failed',
      encryptedExport: false,
      triggeredByEmail: 'system_cron',
      errorSummary: errSummary,
    });
    await defaultSecurityMonitoring.raiseAlert({
      triggerType: 'backup_failure',
      severity: 'critical',
      actorUid: 'system_cron',
      actorEmail: 'system_cron',
      targetPath: `databaseBackups/${failedId}`,
      clientIp: extractClientIp(req),
      summary: `Scheduled daily backup ${failedId} failed: ${errSummary}`,
    });
    res.status(500).json({
      ok: false,
      code: 'CRON_BACKUP_FAILED',
      error: 'Scheduled encrypted backup failed. Main Admin security alert recorded.',
    });
  }
}
