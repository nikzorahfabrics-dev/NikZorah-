import crypto from 'crypto';
import { execFile } from 'child_process';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import Busboy from 'busboy';
import { authenticateProductAdmin, firebaseConfig, type VerifiedFirebaseUser } from './aiProductAssistant.js';
import { getAdminFirebaseServices } from './firebaseAdmin.js';
import { isValidHttpsBlobUrl } from './securityMiddleware.js';

function isTestRuntime(): boolean {
  return Boolean(process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV === 'test');
}

const __filename =
  typeof import.meta !== 'undefined' && import.meta.url
    ? fileURLToPath(import.meta.url)
    : path.join(process.cwd(), 'server', 'mediaUpload.ts');
const __dirname = path.dirname(__filename);

export const MAX_IMAGE_BYTES = 18 * 1024 * 1024; // 18 MB untouched original limit
export const MAX_VIDEO_BYTES = 80 * 1024 * 1024; // 80 MB video limit
export const MAX_CHUNK_BYTES = 16 * 1024 * 1024; // Safe under nginx 32M body limit

export const ALLOWED_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.avif',
  '.gif',
  '.mp4',
  '.webm',
]);
export const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
  'video/mp4',
  'video/webm',
]);

const ALLOWED_UPLOAD_VARIANTS = new Set(['master', 'large', 'card', 'thumb']);

export const IS_VERCEL = Boolean(process.env.VERCEL);
export const UPLOAD_ROOT = IS_VERCEL
  ? path.join('/tmp', 'nikzorah-uploads')
  : path.resolve(__dirname, '..', 'uploads');
export const ORIGINALS_DIR = path.join(UPLOAD_ROOT, 'originals');
export const THUMBS_DIR = path.join(UPLOAD_ROOT, 'thumbs');
export const TMP_DIR = path.join(UPLOAD_ROOT, 'tmp');
const INDEX_PATH = path.join(UPLOAD_ROOT, '.media-index.json');

export type ActiveStorageProvider = 'vercel_blob' | 'cloudinary' | 'local' | 'unconfigured';

export function resolveActiveStorageProvider(): ActiveStorageProvider {
  if (process.env.BLOB_READ_WRITE_TOKEN && process.env.BLOB_READ_WRITE_TOKEN.trim()) {
    return 'vercel_blob';
  }
  if (
    process.env.CLOUDINARY_CLOUD_NAME &&
    process.env.CLOUDINARY_API_KEY &&
    process.env.CLOUDINARY_API_SECRET
  ) {
    return 'cloudinary';
  }
  if (IS_VERCEL || Boolean(process.env.VERCEL)) {
    return 'unconfigured';
  }
  return 'local';
}

class StorageNotConfiguredError extends Error {
  readonly code = 'STORAGE_NOT_CONFIGURED';
  constructor(message: string) {
    super(message);
    this.name = 'StorageNotConfiguredError';
  }
}

export interface MediaIndexRecord {
  hash: string;
  kind: 'image' | 'video';
  mimeType: string;
  originalFilename: string;
  thumbFilename: string;
  displayName: string;
  originalUrl: string;
  thumbUrl: string;
  sizeBytes: number;
  thumbSizeBytes?: number;
  thumbnailStatus: 'processing' | 'ready' | 'failed';
  uploadedByUid: string;
  createdAt: string;
}

interface ChunkUploadSession {
  uploadId: string;
  uid: string;
  displayName: string;
  safeStem: string;
  expectedKind: 'image' | 'video';
  maxBytes: number;
  totalChunks: number;
  nextChunkIndex: number;
  bytesReceived: number;
  partPath: string;
  magicVerified: MagicDetection | null;
  createdAt: number;
}

const mediaIndex = new Map<string, MediaIndexRecord>();
const inFlightThumbJobs = new Map<string, Promise<void>>();
const chunkSessions = new Map<string, ChunkUploadSession>();
let persistChain: Promise<void> = Promise.resolve();

async function persistMediaRecordToFirestore(record: MediaIndexRecord): Promise<void> {
  if (isTestRuntime() || !firebaseConfig.projectId) return;
  const services = getAdminFirebaseServices();
  if (!services.ok) return;
  try {
    await services.firestore.collection('mediaLibrary').doc(record.hash).set(record, { merge: true });
  } catch {
    // Non-fatal fallback to disk/in-memory index
  }
}

async function lookupMediaRecordFromFirestore(hash: string): Promise<MediaIndexRecord | undefined> {
  if (isTestRuntime() || !firebaseConfig.projectId || !/^[a-f0-9]{64}$/.test(hash)) return undefined;
  const services = getAdminFirebaseServices();
  if (!services.ok) return undefined;
  try {
    const snap = await services.firestore.collection('mediaLibrary').doc(hash).get();
    if (!snap.exists) return undefined;
    const data = snap.data() as MediaIndexRecord | undefined;
    if (data && typeof data.hash === 'string' && typeof data.originalUrl === 'string') {
      mediaIndex.set(data.hash, data);
      return data;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

async function listMediaRecordsFromFirestore(limit = 100): Promise<MediaIndexRecord[]> {
  if (isTestRuntime() || !firebaseConfig.projectId) return [];
  const services = getAdminFirebaseServices();
  if (!services.ok) return [];
  try {
    const snap = await services.firestore
      .collection('mediaLibrary')
      .orderBy('createdAt', 'desc')
      .limit(limit)
      .get();
    const rows: MediaIndexRecord[] = [];
    for (const docSnap of snap.docs) {
      const data = docSnap.data() as MediaIndexRecord | undefined;
      if (data && typeof data.hash === 'string') {
        mediaIndex.set(data.hash, data);
        rows.push(data);
      }
    }
    return rows;
  } catch {
    return [];
  }
}

async function saveChunkSessionMeta(session: ChunkUploadSession): Promise<void> {
  chunkSessions.set(session.uploadId, session);
  if (IS_VERCEL && !isTestRuntime() && firebaseConfig.projectId) {
    const services = getAdminFirebaseServices();
    if (services.ok) {
      await services.firestore
        .collection('mediaUploadChunkSessions')
        .doc(session.uploadId)
        .set({ ...session }, { merge: true })
        .catch(() => undefined);
    }
    return;
  }
  try {
    const metaPath = resolveConfinedPath(TMP_DIR, `chunk_${session.uploadId}.meta.json`);
    await fs.promises.writeFile(metaPath, JSON.stringify(session), 'utf8');
  } catch {
    // Non-fatal local persistence fallback
  }
}

async function loadChunkSessionMeta(uploadId: string): Promise<ChunkUploadSession | undefined> {
  const mem = chunkSessions.get(uploadId);
  if (mem) return mem;
  if (IS_VERCEL && !isTestRuntime() && firebaseConfig.projectId) {
    const services = getAdminFirebaseServices();
    if (services.ok) {
      try {
        const snap = await services.firestore.collection('mediaUploadChunkSessions').doc(uploadId).get();
        if (snap.exists) {
          const parsed = snap.data() as ChunkUploadSession;
          if (parsed && parsed.uploadId === uploadId) {
            chunkSessions.set(uploadId, parsed);
            return parsed;
          }
        }
      } catch {
        return undefined;
      }
    }
    return undefined;
  }
  try {
    const metaPath = resolveConfinedPath(TMP_DIR, `chunk_${uploadId}.meta.json`);
    if (fs.existsSync(metaPath)) {
      const parsed = JSON.parse(await fs.promises.readFile(metaPath, 'utf8')) as ChunkUploadSession;
      if (parsed && parsed.uploadId === uploadId) {
        chunkSessions.set(uploadId, parsed);
        return parsed;
      }
    }
  } catch {
    // Ignore malformed metadata
  }
  return undefined;
}

async function deleteChunkSessionMeta(uploadId: string): Promise<void> {
  chunkSessions.delete(uploadId);
  if (IS_VERCEL && !isTestRuntime() && firebaseConfig.projectId) {
    const services = getAdminFirebaseServices();
    if (services.ok) {
      await services.firestore.collection('mediaUploadChunkSessions').doc(uploadId).delete().catch(() => undefined);
      const chunksSnap = await services.firestore
        .collection('mediaUploadChunks')
        .where('uploadId', '==', uploadId)
        .limit(128)
        .get()
        .catch(() => null);
      if (chunksSnap) {
        for (const docSnap of chunksSnap.docs) {
          await docSnap.ref.delete().catch(() => undefined);
        }
      }
    }
    return;
  }
  try {
    const metaPath = resolveConfinedPath(TMP_DIR, `chunk_${uploadId}.meta.json`);
    await fs.promises.unlink(metaPath).catch(() => {});
  } catch {
    // Ignore cleanup errors
  }
}

async function storeRemoteChunkPart(uploadId: string, chunkIndex: number, buf: Buffer): Promise<void> {
  if (!IS_VERCEL || isTestRuntime()) return;
  const services = getAdminFirebaseServices();
  if (!services.ok) {
    throw new Error('Chunk persistence requires Firestore Admin SDK in serverless environment.');
  }
  const SLICE_BYTES = 450_000;
  const sliceCount = Math.max(1, Math.ceil(buf.length / SLICE_BYTES));
  for (let s = 0; s < sliceCount; s += 1) {
    const slice = buf.subarray(s * SLICE_BYTES, (s + 1) * SLICE_BYTES);
    await services.firestore
      .collection('mediaUploadChunks')
      .doc(`${uploadId}_c${String(chunkIndex).padStart(4, '0')}_s${String(s).padStart(4, '0')}`)
      .set({
        uploadId,
        chunkIndex,
        sliceIndex: s,
        dataB64: slice.toString('base64'),
        createdAt: Date.now(),
      });
  }
}

async function reassembleRemoteChunksToFile(uploadId: string, destPath: string): Promise<void> {
  const services = getAdminFirebaseServices();
  if (!services.ok) {
    throw new Error('Admin SDK unavailable to reassemble uploaded chunks.');
  }
  const snap = await services.firestore
    .collection('mediaUploadChunks')
    .where('uploadId', '==', uploadId)
    .get();
  const docs = snap.docs
    .map((d) => d.data() as { chunkIndex: number; sliceIndex: number; dataB64: string })
    .sort((a, b) => a.chunkIndex - b.chunkIndex || a.sliceIndex - b.sliceIndex);
  const buffers = docs.map((d) => Buffer.from(d.dataB64, 'base64'));
  await fs.promises.writeFile(destPath, Buffer.concat(buffers));
}

function logDiag(stage: string, meta: Record<string, unknown>): void {
  console.info(`[MediaUpload] ${stage}`, JSON.stringify(meta));
}

function ensureUploadDirs(): void {
  try {
    fs.mkdirSync(ORIGINALS_DIR, { recursive: true });
    fs.mkdirSync(THUMBS_DIR, { recursive: true });
    fs.mkdirSync(TMP_DIR, { recursive: true });
  } catch (err) {
    console.warn('[MediaUpload] Upload directory init skipped:', err instanceof Error ? err.message : err);
    return;
  }

  // Clean up stale abandoned temp files (> 2 hours old)
  try {
    const cutoff = Date.now() - 2 * 60 * 60 * 1000;
    for (const entry of fs.readdirSync(TMP_DIR)) {
      const p = path.join(TMP_DIR, entry);
      try {
        const st = fs.statSync(p);
        if (st.isFile() && st.mtimeMs < cutoff) {
          fs.unlinkSync(p);
        }
      } catch {
        // Ignore transient temp errors
      }
    }
  } catch {
    // Ignore cleanup errors
  }

  // Load persisted index from disk
  syncIndexFromDisk();
}

function syncIndexFromDisk(): void {
  try {
    if (fs.existsSync(INDEX_PATH)) {
      const raw = fs.readFileSync(INDEX_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, MediaIndexRecord>;
      for (const [k, v] of Object.entries(parsed)) {
        if (v && typeof v.hash === 'string' && typeof v.originalFilename === 'string' && !mediaIndex.has(k)) {
          mediaIndex.set(k, v);
        }
      }
    }
  } catch {
    // Ignore transient or partial disk reads
  }
}

try {
  ensureUploadDirs();
} catch {
  // Lazy retry occurs during upload requests
}

function persistIndexStrict(): Promise<void> {
  const snapshot: Record<string, MediaIndexRecord> = {};
  for (const [k, v] of mediaIndex.entries()) {
    snapshot[k] = v;
  }
  const serialized = JSON.stringify(snapshot, null, 2);

  const task = persistChain
    .catch(() => {}) // Recover chain if an earlier flush failed
    .then(async () => {
      const tmpIndex = `${INDEX_PATH}.${crypto.randomUUID()}.tmp`;
      await fs.promises.writeFile(tmpIndex, serialized, 'utf8');
      await fs.promises.rename(tmpIndex, INDEX_PATH);
    });

  persistChain = task;
  return task;
}

function resolveConfinedPath(baseDir: string, unsafeFilename: string): string {
  const baseName = path.basename(unsafeFilename);
  const resolved = path.resolve(baseDir, baseName);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Unsafe file path rejected.');
  }
  return resolved;
}

function sanitizeDisplayAndStem(rawName: string): { displayName: string; safeStem: string; ext: string } {
  const base = path.basename(String(rawName || 'upload').replace(/[\0\r\n]/g, ''));
  const ext = path.extname(base).toLowerCase();
  const rawStem = ext ? base.slice(0, -ext.length) : base;
  const safeStem =
    rawStem
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'media';
  const displayName = base.slice(0, 140) || `${safeStem}${ext}`;
  return { displayName, safeStem, ext };
}

export interface MagicDetection {
  kind: 'image' | 'video';
  mimeType: string;
  canonicalExt: string;
}

export function sanitizeSvgBuffer(input: Buffer): Buffer | null {
  if (!input || input.length === 0 || input.includes(0x00)) {
    return null;
  }
  const raw = input.toString('utf8').replace(/^\uFEFF/, '').trim();
  if (!/<svg[\s>]/i.test(raw) || !/<\/svg\s*>/i.test(raw)) {
    return null;
  }
  const cleaned = raw
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<script\b[^>]*\/?>/gi, '')
    .replace(/<foreignObject\b[\s\S]*?<\/foreignObject\s*>/gi, '')
    .replace(/<iframe\b[\s\S]*?<\/iframe\s*>/gi, '')
    .replace(/<object\b[\s\S]*?<\/object\s*>/gi, '')
    .replace(/<embed\b[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\b(?:href|xlink:href|src)\s*=\s*(?:"\s*(?:javascript|vbscript|data:text\/html)[^"]*"|'\s*(?:javascript|vbscript|data:text\/html)[^']*')/gi, '')
    .replace(/(?:javascript|vbscript):/gi, '');

  if (!/<svg[\s>]/i.test(cleaned) || !/<\/svg\s*>/i.test(cleaned)) {
    return null;
  }
  return Buffer.from(cleaned, 'utf8');
}

export function detectMagicMediaType(header: Buffer): MagicDetection | null {
  if (header.length < 4) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    header.length >= 8 &&
    header[0] === 0x89 &&
    header[1] === 0x50 &&
    header[2] === 0x4e &&
    header[3] === 0x47 &&
    header[4] === 0x0d &&
    header[5] === 0x0a &&
    header[6] === 0x1a &&
    header[7] === 0x0a
  ) {
    return { kind: 'image', mimeType: 'image/png', canonicalExt: '.png' };
  }

  // JPEG: FF D8 FF
  if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) {
    return { kind: 'image', mimeType: 'image/jpeg', canonicalExt: '.jpg' };
  }

  // WEBP: "RIFF" .... "WEBP"
  if (
    header.length >= 12 &&
    header.subarray(0, 4).toString('ascii') === 'RIFF' &&
    header.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { kind: 'image', mimeType: 'image/webp', canonicalExt: '.webp' };
  }

  // GIF: "GIF87a" or "GIF89a"
  if (header.length >= 6) {
    const gifSig = header.subarray(0, 6).toString('ascii');
    if (gifSig === 'GIF87a' || gifSig === 'GIF89a') {
      return { kind: 'image', mimeType: 'image/gif', canonicalExt: '.gif' };
    }
  }

  // WEBM / Matroska EBML header: 1A 45 DF A3
  if (
    header[0] === 0x1a &&
    header[1] === 0x45 &&
    header[2] === 0xdf &&
    header[3] === 0xa3
  ) {
    return { kind: 'video', mimeType: 'video/webm', canonicalExt: '.webm' };
  }

  // ISO Base Media container ("ftyp"): check AVIF brands BEFORE MP4 fallback!
  if (header.length >= 12) {
    const boxType = header.subarray(4, 8).toString('ascii');
    if (boxType === 'ftyp') {
      const majorBrand = header.subarray(8, 12).toString('ascii').toLowerCase();
      const compatWindow = header.subarray(12, Math.min(header.length, 64)).toString('ascii').toLowerCase();
      if (
        majorBrand === 'avif' ||
        majorBrand === 'avis' ||
        (majorBrand === 'mif1' && (compatWindow.includes('avif') || compatWindow.includes('avis')))
      ) {
        return { kind: 'image', mimeType: 'image/avif', canonicalExt: '.avif' };
      }
      return { kind: 'video', mimeType: 'video/mp4', canonicalExt: '.mp4' };
    }
    if (boxType === 'wide' || boxType === 'free' || boxType === 'moov') {
      return { kind: 'video', mimeType: 'video/mp4', canonicalExt: '.mp4' };
    }
  }

  return null;
}

export function detectMagicImageBuffer(header: Buffer): MagicDetection | null {
  const detected = detectMagicMediaType(header);
  if (!detected || detected.kind !== 'image') return null;
  return detected;
}

async function moveFileSafe(src: string, dest: string): Promise<void> {
  try {
    await fs.promises.rename(src, dest);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EXDEV') {
      await fs.promises.copyFile(src, dest);
      await fs.promises.unlink(src).catch(() => {});
    } else {
      throw err;
    }
  }
}

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      '/usr/bin/ffmpeg',
      args,
      { timeout: 25000, maxBuffer: 2 * 1024 * 1024 },
      (err) => {
        if (err) reject(err);
        else resolve();
      }
    );
  });
}

function triggerAsyncThumbnail(record: MediaIndexRecord): void {
  if (record.originalUrl.startsWith('http://') || record.originalUrl.startsWith('https://')) {
    return;
  }
  if (inFlightThumbJobs.has(record.thumbFilename)) return;

  if (!fs.existsSync('/usr/bin/ffmpeg')) {
    record.thumbnailStatus = 'failed';
    mediaIndex.set(record.hash, record);
    return;
  }

  const originalPath = resolveConfinedPath(ORIGINALS_DIR, record.originalFilename);
  const thumbPath = resolveConfinedPath(THUMBS_DIR, record.thumbFilename);

  if (fs.existsSync(thumbPath)) {
    try {
      const st = fs.statSync(thumbPath);
      if (st.size > 0) {
        record.thumbnailStatus = 'ready';
        record.thumbSizeBytes = st.size;
        return;
      }
    } catch {
      // Regenerate below
    }
  }

  const jobPromise = (async () => {
    const tmpThumb = resolveConfinedPath(
      THUMBS_DIR,
      `${record.hash.slice(0, 16)}.${crypto.randomUUID().slice(0, 8)}.tmp.webp`
    );
    try {
      if (record.kind === 'image') {
        await runFfmpeg([
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-i',
          originalPath,
          '-vf',
          "scale='min(480,iw)':'min(480,ih)':force_original_aspect_ratio=decrease",
          '-c:v',
          'libwebp',
          '-quality',
          '82',
          '-preset',
          'picture',
          tmpThumb,
        ]);
      } else {
        try {
          await runFfmpeg([
            '-y',
            '-hide_banner',
            '-loglevel',
            'error',
            '-ss',
            '0.5',
            '-i',
            originalPath,
            '-frames:v',
            '1',
            '-vf',
            "scale='min(640,iw)':-2",
            '-c:v',
            'libwebp',
            '-quality',
            '80',
            tmpThumb,
          ]);
        } catch {
          await runFfmpeg([
            '-y',
            '-hide_banner',
            '-loglevel',
            'error',
            '-ss',
            '0',
            '-i',
            originalPath,
            '-frames:v',
            '1',
            '-vf',
            "scale='min(640,iw)':-2",
            '-c:v',
            'libwebp',
            '-quality',
            '80',
            tmpThumb,
          ]);
        }
      }

      const st = await fs.promises.stat(tmpThumb);
      if (st.size <= 0) {
        throw new Error('Generated WebP thumbnail is empty.');
      }
      await moveFileSafe(tmpThumb, thumbPath);
      record.thumbnailStatus = 'ready';
      record.thumbSizeBytes = st.size;
      mediaIndex.set(record.hash, record);
      void persistIndexStrict().catch(() => {});
    } catch {
      await fs.promises.unlink(tmpThumb).catch(() => {});
      record.thumbnailStatus = 'failed';
      mediaIndex.set(record.hash, record);
      void persistIndexStrict().catch(() => {});
    } finally {
      inFlightThumbJobs.delete(record.thumbFilename);
    }
  })();

  inFlightThumbJobs.set(record.thumbFilename, jobPromise);
}

function sendJsonError(
  res: Response,
  httpStatus: number,
  code: string,
  details: string,
  message?: string
): void {
  // Note: Reverse proxies (e.g. nginx proxy_intercept_errors on) replace 403 bodies with HTML!
  // Keeping client-facing upload API auth/permission errors on HTTP 401 ensures JSON reaches the client intact.
  const safeStatus = httpStatus === 403 ? 401 : httpStatus;
  const humanMessage = details || message || 'Upload failed';
  logDiag('API response generated', { httpStatus: safeStatus, success: false, code });
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.status(safeStatus).json({
    success: false,
    ok: false,
    message: humanMessage,
    errorCode: code,
    code,
    error: {
      code,
      details: humanMessage,
    },
  });
}

function sendJsonSuccess(
  res: Response,
  httpStatus: number,
  record: MediaIndexRecord,
  options: { deduplicated: boolean; displayName: string }
): void {
  const payloadData = {
    fileName: options.displayName || record.displayName,
    url: record.originalUrl,
    originalUrl: record.originalUrl,
    thumbUrl: record.thumbUrl,
    storageKey: record.originalFilename,
    hash: record.hash,
    kind: record.kind,
    mimeType: record.mimeType,
    size: record.sizeBytes,
    sizeBytes: record.sizeBytes,
    thumbSizeBytes: record.thumbSizeBytes,
    thumbnailStatus: record.thumbnailStatus,
    uploadedAt: record.createdAt,
  };

  logDiag('API response generated', {
    httpStatus,
    success: true,
    storageKey: record.originalFilename,
    deduplicated: options.deduplicated,
  });

  const message = options.deduplicated
    ? 'Duplicate file matched existing media'
    : record.kind === 'video'
    ? 'Video uploaded successfully'
    : 'Image uploaded successfully';

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.status(httpStatus).json({
    success: true,
    ok: true,
    message,
    status: 'completed',
    deduplicated: options.deduplicated,
    reused: options.deduplicated,
    data: payloadData,
    // Backward-compatible top-level mirrors matching the same schema
    ...payloadData,
  });
}

async function verifyUploadAdmin(req: Request, res: Response): Promise<VerifiedFirebaseUser | null> {
  const authResult = await authenticateProductAdmin(req);
  if ('status' in authResult) {
    sendJsonError(res, authResult.status, authResult.code, authResult.details, 'Authentication required');
    return null;
  }
  return authResult.caller;
}

function isAllowedOrigin(req: Request): string | null {
  const origin = req.headers.origin;
  if (!origin) return null;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return '';
    }
    const originHost = parsed.hostname.toLowerCase();

    const rawForwarded = String(req.headers['x-forwarded-host'] || '')
      .split(',')[0]
      .trim()
      .split(':')[0]
      .toLowerCase();
    const reqHost = (req.get('host') || '').split(':')[0].toLowerCase();
    let configuredAppHost = '';
    if (process.env.APP_URL) {
      try {
        configuredAppHost = new URL(process.env.APP_URL).hostname.toLowerCase();
      } catch {
        configuredAppHost = '';
      }
    }

    const extraAllowedHosts = `${process.env.CORS_ALLOWED_ORIGINS || ''},${process.env.ALLOWED_CORS_ORIGINS || ''}`
      .split(',')
      .map((entry) => {
        const trimmed = entry.trim();
        if (!trimmed) return '';
        try {
          return new URL(trimmed).hostname.toLowerCase();
        } catch {
          return trimmed.split(':')[0].toLowerCase();
        }
      })
      .filter(Boolean);

    const projectHostWeb = firebaseConfig.projectId
      ? `${firebaseConfig.projectId.toLowerCase()}.web.app`
      : '';
    const projectHostFirebase = firebaseConfig.projectId
      ? `${firebaseConfig.projectId.toLowerCase()}.firebaseapp.com`
      : '';

    const isLocalHost =
      process.env.NODE_ENV !== 'production' &&
      (originHost === 'localhost' || originHost === '127.0.0.1');

    if (
      (rawForwarded && originHost === rawForwarded) ||
      (reqHost && originHost === reqHost) ||
      (configuredAppHost && originHost === configuredAppHost) ||
      (projectHostWeb && originHost === projectHostWeb) ||
      (projectHostFirebase && originHost === projectHostFirebase) ||
      extraAllowedHosts.includes(originHost) ||
      isLocalHost
    ) {
      return origin;
    }
    return '';
  } catch {
    return '';
  }
}

export function mediaCorsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const allowedOrigin = isAllowedOrigin(req);
  if (allowedOrigin === '') {
    sendJsonError(
      res,
      401,
      'CROSS_ORIGIN_REJECTED',
      'Cross-origin upload rejected by server CORS policy.',
      'Origin not allowed'
    );
    return;
  }
  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Firebase-AppCheck');
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
}

async function uploadBufferToVercelBlob(params: {
  storageKey: string;
  mimeType: string;
  buffer: Buffer;
}): Promise<{ url: string }> {
  const token = (process.env.BLOB_READ_WRITE_TOKEN || '').trim();
  const pathname = `nikzorah/products/${params.storageKey}`;
  const resp = await fetch(`https://blob.vercel-storage.com/${pathname}`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'x-api-version': '7',
      'x-content-type': params.mimeType,
      'x-add-random-suffix': '0',
      'content-type': params.mimeType,
    },
    body: new Uint8Array(params.buffer),
  });
  const text = await resp.text();
  if (!resp.ok) {
    throw new Error(`Vercel Blob upload failed (HTTP ${resp.status}): ${text.slice(0, 200)}`);
  }
  let parsed: { url?: string; downloadUrl?: string } = {};
  try {
    parsed = JSON.parse(text) as { url?: string; downloadUrl?: string };
  } catch {
    throw new Error('Vercel Blob returned a non-JSON response.');
  }
  if (!parsed.url) {
    throw new Error('Vercel Blob response did not return a public URL.');
  }
  return { url: parsed.url };
}

async function uploadBufferToCloudinary(params: {
  storageKey: string;
  kind: 'image' | 'video';
  mimeType: string;
  buffer: Buffer;
}): Promise<{ url: string; thumbUrl: string }> {
  const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
  const apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();
  const timestamp = Math.floor(Date.now() / 1000);
  const publicId = params.storageKey.replace(/\.[^.]+$/, '');
  const folder = 'nikzorah/products';

  const signPayload = `folder=${folder}&public_id=${publicId}&timestamp=${timestamp}${apiSecret}`;
  const signature = crypto.createHash('sha1').update(signPayload).digest('hex');

  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(params.buffer)], { type: params.mimeType }), params.storageKey);
  form.append('api_key', apiKey);
  form.append('timestamp', String(timestamp));
  form.append('folder', folder);
  form.append('public_id', publicId);
  form.append('signature', signature);

  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/${params.kind}/upload`;
  const resp = await fetch(endpoint, { method: 'POST', body: form });
  const text = await resp.text();
  if (!resp.ok) {
    throw new Error(`Cloudinary upload failed (HTTP ${resp.status}): ${text.slice(0, 200)}`);
  }
  let parsed: { secure_url?: string } = {};
  try {
    parsed = JSON.parse(text) as { secure_url?: string };
  } catch {
    throw new Error('Cloudinary returned a non-JSON response.');
  }
  if (!parsed.secure_url) {
    throw new Error('Cloudinary response missing secure_url.');
  }
  const thumbUrl =
    params.kind === 'image'
      ? parsed.secure_url.replace('/upload/', '/upload/w_480,c_limit,f_webp,q_auto/')
      : parsed.secure_url.replace('/upload/', '/upload/w_640,c_limit,f_webp,so_0.5/').replace(/\.[^.]+$/, '.webp');
  return { url: parsed.secure_url, thumbUrl };
}

async function finalizeTempUploadToStorage(params: {
  tempPath: string;
  sha256: string;
  magic: MagicDetection;
  displayName: string;
  safeStem: string;
  sizeBytes: number;
  uid: string;
  variant?: string;
}): Promise<{ record: MediaIndexRecord; deduplicated: boolean }> {
  const provider = resolveActiveStorageProvider();

  if (provider === 'unconfigured') {
    await fs.promises.unlink(params.tempPath).catch(() => {});
    throw new StorageNotConfiguredError(
      'Persistent cloud storage is not configured on Vercel. Add BLOB_READ_WRITE_TOKEN (Vercel Blob) or CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET in Vercel Environment Variables.'
    );
  }

  let effectiveSha256 = params.sha256;
  let effectiveSizeBytes = params.sizeBytes;

  if (params.magic.canonicalExt === '.svg' || params.magic.mimeType === 'image/svg+xml') {
    await fs.promises.unlink(params.tempPath).catch(() => {});
    throw new Error('SVG uploads are disabled by security policy.');
  }

  let existing = mediaIndex.get(effectiveSha256);
  if (!existing) {
    existing = await lookupMediaRecordFromFirestore(effectiveSha256);
  }
  const skipAsyncThumb =
    params.variant === 'thumb' ||
    params.variant === 'card' ||
    params.magic.canonicalExt === '.gif';

  if (existing) {
    if (provider === 'local') {
      const existingOrigPath = resolveConfinedPath(ORIGINALS_DIR, existing.originalFilename);
      if (fs.existsSync(existingOrigPath)) {
        await fs.promises.unlink(params.tempPath).catch(() => {});
        if (!skipAsyncThumb && existing.thumbnailStatus !== 'ready') {
          triggerAsyncThumbnail(existing);
        }
        logDiag('Storage upload completed', {
          storageKey: existing.originalFilename,
          hashPrefix: existing.hash.slice(0, 12),
          sizeBytes: existing.sizeBytes,
          deduplicated: true,
        });
        return { record: existing, deduplicated: true };
      }
    } else if (existing.originalUrl.startsWith('https://')) {
      await fs.promises.unlink(params.tempPath).catch(() => {});
      return { record: existing, deduplicated: true };
    }
  }

  const shortHash = effectiveSha256.slice(0, 16);
  const variantTag = params.variant && ALLOWED_UPLOAD_VARIANTS.has(params.variant) ? `${params.variant}_` : '';
  const originalFilename = `${shortHash}_${variantTag}${params.safeStem}${params.magic.canonicalExt}`;
  const thumbFilename = `${shortHash}.webp`;

  logDiag('Storage upload started', {
    provider,
    storageKey: originalFilename,
    sizeBytes: effectiveSizeBytes,
    variant: params.variant || 'default',
  });

  if (provider === 'vercel_blob' || provider === 'cloudinary') {
    const buffer = await fs.promises.readFile(params.tempPath);
    await fs.promises.unlink(params.tempPath).catch(() => {});

    let originalUrl = '';
    let thumbUrl = '';
    if (provider === 'vercel_blob') {
      const blobRes = await uploadBufferToVercelBlob({
        storageKey: originalFilename,
        mimeType: params.magic.mimeType,
        buffer,
      });
      originalUrl = blobRes.url;
      thumbUrl = blobRes.url;
    } else {
      const cldRes = await uploadBufferToCloudinary({
        storageKey: originalFilename,
        kind: params.magic.kind,
        mimeType: params.magic.mimeType,
        buffer,
      });
      originalUrl = cldRes.url;
      thumbUrl = cldRes.thumbUrl;
    }

    const record: MediaIndexRecord = {
      hash: effectiveSha256,
      kind: params.magic.kind,
      mimeType: params.magic.mimeType,
      originalFilename,
      thumbFilename,
      displayName: params.displayName,
      originalUrl,
      thumbUrl,
      sizeBytes: buffer.length,
      thumbnailStatus: 'ready',
      uploadedByUid: params.uid,
      createdAt: new Date().toISOString(),
    };

    mediaIndex.set(effectiveSha256, record);
    await persistMediaRecordToFirestore(record);
    void persistIndexStrict().catch(() => {});
    logDiag('Storage upload completed', {
      provider,
      storageKey: originalFilename,
      hashPrefix: shortHash,
      sizeBytes: buffer.length,
      deduplicated: false,
    });
    return { record, deduplicated: false };
  }

  const destOriginalPath = resolveConfinedPath(ORIGINALS_DIR, originalFilename);
  await moveFileSafe(params.tempPath, destOriginalPath);

  // Confirm stored file exists and has non-zero size before persisting index record
  const storedStat = await fs.promises.stat(destOriginalPath);
  if (!storedStat.isFile() || storedStat.size !== effectiveSizeBytes) {
    await fs.promises.unlink(destOriginalPath).catch(() => {});
    throw new Error('Stored file integrity check failed after write.');
  }

  logDiag('Storage upload completed', {
    provider: 'local',
    storageKey: originalFilename,
    hashPrefix: shortHash,
    sizeBytes: storedStat.size,
    deduplicated: false,
  });

  const localOriginalUrl = `/media/originals/${encodeURIComponent(originalFilename)}`;
  const record: MediaIndexRecord = {
    hash: effectiveSha256,
    kind: params.magic.kind,
    mimeType: params.magic.mimeType,
    originalFilename,
    thumbFilename,
    displayName: params.displayName,
    originalUrl: localOriginalUrl,
    thumbUrl: skipAsyncThumb ? localOriginalUrl : `/media/thumbs/${encodeURIComponent(thumbFilename)}`,
    sizeBytes: storedStat.size,
    thumbnailStatus: skipAsyncThumb ? 'ready' : 'processing',
    uploadedByUid: params.uid,
    createdAt: new Date().toISOString(),
  };

  mediaIndex.set(effectiveSha256, record);
  await persistMediaRecordToFirestore(record);
  try {
    await persistIndexStrict();
  } catch (err) {
    // Roll back disk storage write if database/index persistence fails
    mediaIndex.delete(effectiveSha256);
    await fs.promises.unlink(destOriginalPath).catch(() => {});
    throw new Error(
      `Failed to persist media database record: ${err instanceof Error ? err.message : 'Disk index write error'}`
    );
  }

  logDiag('Database record created', {
    hashPrefix: shortHash,
    url: record.originalUrl,
  });

  if (!skipAsyncThumb) {
    triggerAsyncThumbnail(record);
  }

  return { record, deduplicated: false };
}

export async function handleMediaUpload(req: Request, res: Response): Promise<void> {
  logDiag('Upload request received', {
    method: req.method,
    path: req.path,
    contentType: req.headers['content-type'] || '',
    contentLength: req.headers['content-length'] || 'unknown',
  });

  let caller: VerifiedFirebaseUser | null = null;
  try {
    caller = await verifyUploadAdmin(req, res);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Authentication check failed.';
    if (!res.headersSent) {
      sendJsonError(res, 401, 'AUTH_CHECK_ERROR', msg, 'Authentication check failed');
    }
    return;
  }
  if (!caller) return;

  const contentType = (req.headers['content-type'] || '').toLowerCase();
  if (!contentType.includes('multipart/form-data')) {
    sendJsonError(
      res,
      400,
      'INVALID_MULTIPART',
      'Upload request must use multipart/form-data.'
    );
    return;
  }

  req.setTimeout(0);
  res.setTimeout(0);

  let responded = false;
  let aborted = false;
  let tempPath = '';
  let writeStream: fs.WriteStream | null = null;
  let fileSeen = false;

  const cleanupTemp = () => {
    if (writeStream) {
      try {
        writeStream.destroy();
      } catch {}
      writeStream = null;
    }
    if (tempPath) {
      const p = tempPath;
      tempPath = '';
      void fs.promises.unlink(p).catch(() => {});
    }
  };

  const abortWithError = (status: number, code: string, details: string) => {
    if (responded) return;
    responded = true;
    cleanupTemp();
    if (!res.writableEnded) {
      sendJsonError(res, status, code, details);
    }
  };

  req.on('aborted', () => {
    aborted = true;
    cleanupTemp();
  });

  res.on('close', () => {
    if (!res.writableFinished && !responded) {
      aborted = true;
      cleanupTemp();
    }
  });

  let bb: ReturnType<typeof Busboy>;
  try {
    bb = Busboy({
      headers: req.headers,
      limits: {
        files: 1,
        fields: 12,
        fileSize: MAX_VIDEO_BYTES,
      },
    });
  } catch {
    abortWithError(400, 'BAD_MULTIPART_HEADER', 'Malformed multipart/form-data boundary.');
    return;
  }

  let fileProcessPromise: Promise<void> | null = null;
  let streamRejected = false;
  let requestedVariant = '';

  bb.on('field', (name, val) => {
    if (name === 'variant') {
      const candidate = String(val || '').trim().toLowerCase();
      if (ALLOWED_UPLOAD_VARIANTS.has(candidate)) {
        requestedVariant = candidate;
      }
    }
  });

  bb.on('file', (fieldname, fileStream, info) => {
    if (fileSeen || (fieldname && fieldname !== 'file' && fieldname !== 'media')) {
      fileStream.resume();
      return;
    }
    fileSeen = true;

    const { displayName, safeStem, ext } = sanitizeDisplayAndStem(info.filename || 'upload');
    const declaredMime = (info.mimeType || '').toLowerCase().trim();

    const looksLikeImgExt = ['.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif'].includes(ext);
    const looksLikeVidExt = ['.mp4', '.webm'].includes(ext);
    const looksLikeImgMime = declaredMime.startsWith('image/') && ALLOWED_MIME_TYPES.has(declaredMime);
    const looksLikeVidMime = declaredMime.startsWith('video/') && ALLOWED_MIME_TYPES.has(declaredMime);

    if (ext === '.svg' || declaredMime === 'image/svg+xml') {
      streamRejected = true;
      fileStream.resume();
      abortWithError(
        415,
        'UNSUPPORTED_MEDIA_TYPE',
        `SVG uploads ("${displayName}") are rejected by security policy. Allowed formats: JPG, JPEG, PNG, WEBP, AVIF, GIF, MP4, WEBM.`
      );
      return;
    }

    if (!ALLOWED_EXTENSIONS.has(ext) && !ALLOWED_MIME_TYPES.has(declaredMime)) {
      streamRejected = true;
      fileStream.resume();
      abortWithError(
        415,
        'UNSUPPORTED_MEDIA_TYPE',
        `Unsupported file "${displayName}". Allowed formats: JPG, JPEG, PNG, WEBP, AVIF, GIF, MP4, WEBM.`
      );
      return;
    }

    if (declaredMime && !ALLOWED_MIME_TYPES.has(declaredMime) && declaredMime !== 'application/octet-stream') {
      streamRejected = true;
      fileStream.resume();
      abortWithError(
        415,
        'UNSUPPORTED_MEDIA_TYPE',
        `Unsupported MIME type "${declaredMime}" for "${displayName}".`
      );
      return;
    }

    const expectedIsVideo = looksLikeVidExt || looksLikeVidMime;
    const expectedIsImage = looksLikeImgExt || looksLikeImgMime;
    const expectedKind: 'image' | 'video' = expectedIsVideo && !expectedIsImage ? 'video' : 'image';
    const maxBytes = expectedKind === 'video' ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;

    logDiag('File validation completed', {
      kind: expectedKind,
      fileName: displayName,
      declaredMime,
      maxBytes,
      variant: requestedVariant || 'default',
    });

    ensureUploadDirs();
    try {
      tempPath = resolveConfinedPath(TMP_DIR, `${crypto.randomUUID()}.part`);
      writeStream = fs.createWriteStream(tempPath, { flags: 'wx' });
    } catch (err) {
      streamRejected = true;
      fileStream.resume();
      abortWithError(
        500,
        'TEMP_STORAGE_ERROR',
        err instanceof Error ? err.message : 'Unable to allocate temporary upload storage.'
      );
      return;
    }
    const hasher = crypto.createHash('sha256');

    let bytesReceived = 0;
    const headerChunks: Buffer[] = [];
    let headerBytesLen = 0;
    let magicVerified: MagicDetection | null = null;
    let sizeLimitExceeded = false;

    const currentStream = writeStream;

    fileProcessPromise = new Promise<void>((resolve, reject) => {
      currentStream.on('error', (err) => {
        if (!streamRejected && !aborted) {
          streamRejected = true;
          reject(err);
        }
      });

      fileStream.on('limit', () => {
        sizeLimitExceeded = true;
        streamRejected = true;
        fileStream.unpipe();
        fileStream.resume();
        abortWithError(
          413,
          'FILE_TOO_LARGE',
          `File "${displayName}" exceeds maximum upload size (${Math.round(maxBytes / (1024 * 1024))} MB).`
        );
        resolve();
      });

      fileStream.on('data', (chunk: Buffer) => {
        if (aborted || streamRejected || sizeLimitExceeded) return;

        bytesReceived += chunk.length;
        if (bytesReceived > maxBytes) {
          sizeLimitExceeded = true;
          streamRejected = true;
          fileStream.resume();
          abortWithError(
            413,
            'FILE_TOO_LARGE',
            `${expectedKind === 'video' ? 'Video' : 'Image'} "${displayName}" exceeds ${Math.round(
              maxBytes / (1024 * 1024)
            )} MB limit.`
          );
          resolve();
          return;
        }

        if (headerBytesLen < 512) {
          const needed = 512 - headerBytesLen;
          const slice = chunk.subarray(0, needed);
          headerChunks.push(slice);
          headerBytesLen += slice.length;

          if (!magicVerified && headerBytesLen >= 16) {
            const combined = Buffer.concat(headerChunks);
            magicVerified = detectMagicMediaType(combined);
            if (!magicVerified) {
              streamRejected = true;
              fileStream.resume();
              abortWithError(
                415,
                'INVALID_FILE_SIGNATURE',
                `Invalid file content for "${displayName}". Magic bytes do not match a valid JPG, PNG, WEBP, AVIF, GIF, MP4, or WEBM file.`
              );
              resolve();
              return;
            }
            if (
              (expectedKind === 'image' && magicVerified.kind !== 'image') ||
              (expectedKind === 'video' && magicVerified.kind !== 'video')
            ) {
              streamRejected = true;
              fileStream.resume();
              abortWithError(
                415,
                'MIME_EXTENSION_MISMATCH',
                `File "${displayName}" extension/MIME (${expectedKind}) does not match actual binary signature (${magicVerified.mimeType}).`
              );
              resolve();
              return;
            }
          }
        }

        hasher.update(chunk);
        const ok = currentStream.write(chunk);
        if (!ok) {
          fileStream.pause();
          currentStream.once('drain', () => fileStream.resume());
        }
      });

      fileStream.on('error', (err) => {
        if (!aborted && !streamRejected) {
          streamRejected = true;
          reject(err);
        } else {
          resolve();
        }
      });

      fileStream.on('end', () => {
        if (aborted || streamRejected || sizeLimitExceeded) {
          resolve();
          return;
        }
        currentStream.end(async () => {
          try {
            if (aborted || responded) {
              resolve();
              return;
            }
            if (bytesReceived === 0) {
              abortWithError(400, 'EMPTY_FILE', `File "${displayName}" is empty (0 bytes).`);
              resolve();
              return;
            }
            if (!magicVerified) {
              const combined = Buffer.concat(headerChunks);
              magicVerified = detectMagicMediaType(combined);
            }
            if (!magicVerified) {
              abortWithError(
                415,
                'INVALID_FILE_SIGNATURE',
                `File "${displayName}" is not a valid image or video binary.`
              );
              resolve();
              return;
            }
            if (
              (expectedKind === 'image' && magicVerified.kind !== 'image') ||
              (expectedKind === 'video' && magicVerified.kind !== 'video')
            ) {
              abortWithError(
                415,
                'MIME_EXTENSION_MISMATCH',
                `File "${displayName}" extension/MIME (${expectedKind}) does not match actual binary signature (${magicVerified.mimeType}).`
              );
              resolve();
              return;
            }

            const sha256 = hasher.digest('hex');
            const currentTmp = tempPath;
            tempPath = '';
            writeStream = null;

            const { record, deduplicated } = await finalizeTempUploadToStorage({
              tempPath: currentTmp,
              sha256,
              magic: magicVerified,
              displayName,
              safeStem,
              sizeBytes: bytesReceived,
              uid: caller!.uid,
              variant: requestedVariant,
            });

            responded = true;
            sendJsonSuccess(res, deduplicated ? 200 : 201, record, {
              deduplicated,
              displayName,
            });
            resolve();
          } catch (err) {
            reject(err);
          }
        });
      });
    });
  });

  bb.on('filesLimit', () => {
    if (!responded) {
      abortWithError(400, 'TOO_MANY_FILES', 'Upload requests accept one file per multipart transfer.');
    }
  });

  bb.on('error', (err) => {
    if (!responded && !aborted) {
      const msg = err instanceof Error ? err.message : 'Multipart stream parsing failed.';
      abortWithError(400, 'MULTIPART_PARSE_ERROR', msg);
    }
  });

  bb.on('close', async () => {
    if (!fileSeen && !responded && !aborted) {
      abortWithError(400, 'NO_FILE_PROVIDED', 'No file field received in multipart upload request.');
      return;
    }
    if (fileProcessPromise) {
      try {
        await fileProcessPromise;
      } catch (err) {
        if (!responded && !aborted) {
          const msg = err instanceof Error ? err.message : 'Server storage failed while saving upload.';
          if (err instanceof StorageNotConfiguredError) {
            abortWithError(503, err.code, msg);
          } else {
            abortWithError(500, 'STORAGE_WRITE_FAILED', msg);
          }
        }
      }
    }
  });

  const preBuffered = (req as Request & { rawBody?: Buffer }).rawBody;
  if (req.readableEnded && Buffer.isBuffer(preBuffered)) {
    bb.end(preBuffered);
  } else {
    req.pipe(bb);
  }
}

// Chunked multipart upload endpoint for large files (> 16MB, up to 80MB) so proxy body limits never trigger 413 HTML
export async function handleMediaChunkUpload(req: Request, res: Response): Promise<void> {
  ensureUploadDirs();
  const caller = await verifyUploadAdmin(req, res);
  if (!caller) return;

  const contentType = (req.headers['content-type'] || '').toLowerCase();
  if (!contentType.includes('multipart/form-data')) {
    sendJsonError(res, 400, 'INVALID_MULTIPART', 'Chunk upload request must use multipart/form-data.');
    return;
  }

  req.setTimeout(0);
  res.setTimeout(0);

  const fields: Record<string, string> = {};
  const chunkBuffers: Buffer[] = [];
  let chunkTooLarge = false;

  let bb: ReturnType<typeof Busboy>;
  try {
    bb = Busboy({
      headers: req.headers,
      limits: {
        files: 1,
        fields: 10,
        fileSize: MAX_CHUNK_BYTES,
      },
    });
  } catch {
    sendJsonError(res, 400, 'BAD_MULTIPART_HEADER', 'Malformed multipart/form-data chunk header.');
    return;
  }

  bb.on('field', (name, val) => {
    fields[name] = String(val || '').slice(0, 200);
  });

  bb.on('file', (_fieldname, stream) => {
    stream.on('limit', () => {
      chunkTooLarge = true;
      stream.resume();
    });
    stream.on('data', (d: Buffer) => {
      if (!chunkTooLarge) chunkBuffers.push(d);
    });
  });

  bb.on('error', (err) => {
    sendJsonError(res, 400, 'CHUNK_PARSE_ERROR', err instanceof Error ? err.message : 'Chunk parsing failed.');
  });

  bb.on('close', async () => {
    try {
      if (chunkTooLarge) {
        sendJsonError(res, 413, 'CHUNK_TOO_LARGE', 'Individual upload chunk exceeds 16 MB limit.');
        return;
      }

      const uploadId = String(fields.uploadId || '').replace(/[^a-zA-Z0-9_-]/g, '');
      const chunkIndex = Number(fields.chunkIndex);
      const totalChunks = Number(fields.totalChunks);
      const rawFileName = fields.fileName || 'upload.mp4';
      const declaredMime = (fields.mimeType || '').toLowerCase().trim();

      if (
        !uploadId ||
        uploadId.length < 6 ||
        !Number.isInteger(chunkIndex) ||
        !Number.isInteger(totalChunks) ||
        chunkIndex < 0 ||
        totalChunks < 1 ||
        totalChunks > 64 ||
        chunkIndex >= totalChunks
      ) {
        sendJsonError(res, 400, 'INVALID_CHUNK_METADATA', 'Invalid uploadId, chunkIndex, or totalChunks.');
        return;
      }

      const chunkBuf = Buffer.concat(chunkBuffers);
      if (chunkBuf.length === 0) {
        sendJsonError(res, 400, 'EMPTY_CHUNK', 'Chunk payload is empty.');
        return;
      }

      let session = await loadChunkSessionMeta(uploadId);
      if (chunkIndex === 0 && !session) {
        const { displayName, safeStem, ext } = sanitizeDisplayAndStem(rawFileName);
        if (ext === '.svg' || declaredMime === 'image/svg+xml') {
          sendJsonError(
            res,
            415,
            'UNSUPPORTED_MEDIA_TYPE',
            `SVG uploads ("${displayName}") are rejected by security policy. Allowed: JPG, JPEG, PNG, WEBP, MP4, WEBM.`
          );
          return;
        }
        if (!ALLOWED_EXTENSIONS.has(ext) && !ALLOWED_MIME_TYPES.has(declaredMime)) {
          sendJsonError(
            res,
            415,
            'UNSUPPORTED_MEDIA_TYPE',
            `Unsupported file "${displayName}". Allowed: JPG, JPEG, PNG, WEBP, MP4, WEBM.`
          );
          return;
        }
        const expectedKind: 'image' | 'video' =
          ['.mp4', '.webm'].includes(ext) || declaredMime.startsWith('video/') ? 'video' : 'image';
        const maxBytes = expectedKind === 'video' ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
        const partPath = resolveConfinedPath(TMP_DIR, `chunk_${uploadId}.part`);
        session = {
          uploadId,
          uid: caller.uid,
          displayName,
          safeStem,
          expectedKind,
          maxBytes,
          totalChunks,
          nextChunkIndex: 0,
          bytesReceived: 0,
          partPath,
          magicVerified: null,
          createdAt: Date.now(),
        };
        chunkSessions.set(uploadId, session);
        await saveChunkSessionMeta(session);
      }

      if (!session || session.uid !== caller.uid) {
        sendJsonError(res, 400, 'CHUNK_SESSION_NOT_FOUND', 'Chunk upload session expired or missing.');
        return;
      }

      if (chunkIndex !== session.nextChunkIndex) {
        sendJsonError(
          res,
          409,
          'CHUNK_OUT_OF_ORDER',
          `Expected chunk ${session.nextChunkIndex}, received chunk ${chunkIndex}.`
        );
        return;
      }

      if (session.bytesReceived + chunkBuf.length > session.maxBytes) {
        chunkSessions.delete(uploadId);
        await fs.promises.unlink(session.partPath).catch(() => {});
        sendJsonError(
          res,
          413,
          'FILE_TOO_LARGE',
          `File "${session.displayName}" exceeds ${Math.round(session.maxBytes / (1024 * 1024))} MB limit.`
        );
        return;
      }

      if (chunkIndex === 0) {
        const magic = detectMagicMediaType(chunkBuf.subarray(0, 32));
        if (!magic || magic.kind !== session.expectedKind) {
          chunkSessions.delete(uploadId);
          sendJsonError(
            res,
            415,
            'INVALID_FILE_SIGNATURE',
            `Invalid file signature for "${session.displayName}".`
          );
          return;
        }
        session.magicVerified = magic;
      }

      if (IS_VERCEL && !isTestRuntime()) {
        await storeRemoteChunkPart(uploadId, chunkIndex, chunkBuf);
      } else {
        await fs.promises.appendFile(session.partPath, chunkBuf);
      }
      session.bytesReceived += chunkBuf.length;
      session.nextChunkIndex += 1;
      await saveChunkSessionMeta(session);

      if (session.nextChunkIndex < session.totalChunks) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.status(200).json({
          success: true,
          ok: true,
          status: 'chunk_received',
          chunkIndex,
          totalChunks: session.totalChunks,
          bytesReceived: session.bytesReceived,
        });
        return;
      }

      // Final chunk arrived — reassemble if on serverless, compute SHA-256 and finalize atomically
      if (IS_VERCEL && !isTestRuntime()) {
        await reassembleRemoteChunksToFile(uploadId, session.partPath);
      }
      await deleteChunkSessionMeta(uploadId);
      const sha256 = await new Promise<string>((resolve, reject) => {
        const h = crypto.createHash('sha256');
        const rs = fs.createReadStream(session!.partPath);
        rs.on('data', (d) => h.update(d));
        rs.on('error', reject);
        rs.on('end', () => resolve(h.digest('hex')));
      });

      const { record, deduplicated } = await finalizeTempUploadToStorage({
        tempPath: session.partPath,
        sha256,
        magic: session.magicVerified!,
        displayName: session.displayName,
        safeStem: session.safeStem,
        sizeBytes: session.bytesReceived,
        uid: caller.uid,
      });

      sendJsonSuccess(res, deduplicated ? 200 : 201, record, {
        deduplicated,
        displayName: session.displayName,
      });
    } catch (err) {
      if (err instanceof StorageNotConfiguredError) {
        sendJsonError(res, 503, err.code, err.message);
      } else {
        sendJsonError(
          res,
          500,
          'CHUNK_FINALIZE_FAILED',
          err instanceof Error ? err.message : 'Failed to finalize chunked upload.'
        );
      }
    }
  });

  const preBuffered = (req as Request & { rawBody?: Buffer }).rawBody;
  if (req.readableEnded && Buffer.isBuffer(preBuffered)) {
    bb.end(preBuffered);
  } else {
    req.pipe(bb);
  }
}

export async function handleCancelChunkUpload(req: Request, res: Response): Promise<void> {
  const caller = await verifyUploadAdmin(req, res);
  if (!caller) return;
  const uploadId = String(req.params.uploadId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const session = await loadChunkSessionMeta(uploadId);
  if (session && session.uid === caller.uid) {
    await deleteChunkSessionMeta(uploadId);
    await fs.promises.unlink(session.partPath).catch(() => {});
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.status(200).json({ success: true, ok: true, message: 'Upload session cleaned up.' });
}

export async function handleCheckDuplicateMedia(req: Request, res: Response): Promise<void> {
  const caller = await verifyUploadAdmin(req, res);
  if (!caller) return;

  const { sha256 } = (req.body || {}) as { sha256?: string };
  const cleanHash = typeof sha256 === 'string' ? sha256.trim().toLowerCase() : '';
  if (!/^[a-f0-9]{64}$/.test(cleanHash)) {
    sendJsonError(res, 400, 'INVALID_SHA256', 'Valid 64-char SHA-256 hex digest required.');
    return;
  }

  let existing = mediaIndex.get(cleanHash);
  if (!existing) {
    syncIndexFromDisk();
    existing = mediaIndex.get(cleanHash);
  }
  if (!existing) {
    existing = await lookupMediaRecordFromFirestore(cleanHash);
  }
  if (!existing) {
    res.json({ success: true, ok: true, exists: false });
    return;
  }

  if (!existing.originalUrl.startsWith('https://')) {
    try {
      const origPath = resolveConfinedPath(ORIGINALS_DIR, existing.originalFilename);
      if (!fs.existsSync(origPath)) {
        res.json({ success: true, ok: true, exists: false });
        return;
      }
    } catch {
      res.json({ success: true, ok: true, exists: false });
      return;
    }
  }

  if (existing.thumbnailStatus !== 'ready') {
    triggerAsyncThumbnail(existing);
  }

  res.json({
    success: true,
    ok: true,
    exists: true,
    media: {
      hash: existing.hash,
      kind: existing.kind,
      mimeType: existing.mimeType,
      fileName: existing.displayName,
      url: existing.originalUrl,
      originalUrl: existing.originalUrl,
      thumbUrl: existing.thumbUrl,
      storageKey: existing.originalFilename,
      size: existing.sizeBytes,
      sizeBytes: existing.sizeBytes,
      thumbSizeBytes: existing.thumbSizeBytes,
      thumbnailStatus: existing.thumbnailStatus,
      uploadedAt: existing.createdAt,
    },
  });
}

export async function handleGetMediaStatus(req: Request, res: Response): Promise<void> {
  const caller = await verifyUploadAdmin(req, res);
  if (!caller) return;

  const cleanHash = String(req.params.hash || '').trim().toLowerCase();
  let existing = mediaIndex.get(cleanHash);
  if (!existing) {
    syncIndexFromDisk();
    existing = mediaIndex.get(cleanHash);
  }
  if (!existing) {
    existing = await lookupMediaRecordFromFirestore(cleanHash);
  }
  if (!existing) {
    sendJsonError(res, 404, 'MEDIA_NOT_FOUND', 'Media record not found.');
    return;
  }

  res.json({ success: true, ok: true, media: existing });
}

export async function handleListMedia(req: Request, res: Response): Promise<void> {
  const caller = await verifyUploadAdmin(req, res);
  if (!caller) return;

  syncIndexFromDisk();
  await listMediaRecordsFromFirestore(100);
  const items = Array.from(mediaIndex.values())
    .sort((a, b) => (b.createdAt > a.createdAt ? 1 : -1))
    .slice(0, 100);
  res.json({ success: true, ok: true, count: items.length, items });
}

export function createMediaServingRouter(): Router {
  const router = express.Router();

  router.get('/thumbs/:filename', async (req: Request, res: Response) => {
    const rawName = path.basename(String(req.params.filename || ''));
    if (!/^[a-f0-9]{16}\.webp$/i.test(rawName)) {
      res.status(404).end();
      return;
    }

    const activeJob = inFlightThumbJobs.get(rawName);
    if (activeJob) {
      await Promise.race([
        activeJob,
        new Promise<void>((resolve) => setTimeout(resolve, 4000)),
      ]);
    }

    try {
      const thumbPath = resolveConfinedPath(THUMBS_DIR, rawName);
      if (fs.existsSync(thumbPath)) {
        res.setHeader('Content-Type', 'image/webp');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.sendFile(thumbPath);
        return;
      }

      let match = Array.from(mediaIndex.values()).find((r) => r.thumbFilename === rawName);
      if (!match) {
        syncIndexFromDisk();
        match = Array.from(mediaIndex.values()).find((r) => r.thumbFilename === rawName);
      }

      if (match) {
        triggerAsyncThumbnail(match);
        const spawnedJob = inFlightThumbJobs.get(rawName);
        if (spawnedJob) {
          await Promise.race([
            spawnedJob,
            new Promise<void>((resolve) => setTimeout(resolve, 4000)),
          ]);
        }
        if (fs.existsSync(thumbPath)) {
          res.setHeader('Content-Type', 'image/webp');
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.sendFile(thumbPath);
          return;
        }
        if (match.kind === 'image') {
          const origPath = resolveConfinedPath(ORIGINALS_DIR, match.originalFilename);
          if (fs.existsSync(origPath)) {
            res.setHeader('Content-Type', match.mimeType);
            res.setHeader('Cache-Control', 'public, max-age=300');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.sendFile(origPath);
            return;
          }
        }
      }
    } catch {
      // Fall through to 404
    }
    res.status(404).end();
  });

  router.use(
    '/originals',
    express.static(ORIGINALS_DIR, {
      index: false,
      fallthrough: false,
      maxAge: '365d',
      immutable: true,
      setHeaders: (res, filePath) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        const ext = path.extname(filePath).toLowerCase();
        if (ext === '.mp4') res.setHeader('Content-Type', 'video/mp4');
        else if (ext === '.webm') res.setHeader('Content-Type', 'video/webm');
        else if (ext === '.png') res.setHeader('Content-Type', 'image/png');
        else if (ext === '.webp') res.setHeader('Content-Type', 'image/webp');
        else if (ext === '.avif') res.setHeader('Content-Type', 'image/avif');
        else if (ext === '.gif') res.setHeader('Content-Type', 'image/gif');
        else if (ext === '.jpg' || ext === '.jpeg') res.setHeader('Content-Type', 'image/jpeg');
      },
    })
  );

  router.get('/customer-temp/:filename', (req: Request, res: Response) => {
    const rawName = path.basename(String(req.params.filename || ''));
    if (!/^[a-f0-9]{16}_[a-zA-Z0-9_-]{1,48}\.(?:jpg|jpeg|png|webp|avif)$/i.test(rawName)) {
      res.status(404).end();
      return;
    }
    try {
      const customerTempDir = path.join(TMP_DIR, 'customer-inquiries');
      const resolved = path.resolve(customerTempDir, rawName);
      if (!resolved.startsWith(customerTempDir + path.sep) || !fs.existsSync(resolved)) {
        res.status(404).end();
        return;
      }
      const ext = path.extname(rawName).toLowerCase();
      const mime =
        ext === '.png'
          ? 'image/png'
          : ext === '.webp'
          ? 'image/webp'
          : ext === '.avif'
          ? 'image/avif'
          : 'image/jpeg';
      res.setHeader('Content-Type', mime);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.sendFile(resolved);
    } catch {
      res.status(404).end();
    }
  });

  router.use((_err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    res.status(404).end();
  });

  return router;
}

export const MAX_CUSTOMER_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB per customer inquiry photo
const ALLOWED_CUSTOMER_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif']);
const ALLOWED_CUSTOMER_IMAGE_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/avif']);

// Secure customer-facing image attachment upload for Customer AI Assistant inquiries
export async function handleCustomerAssistantImageUpload(req: Request, res: Response): Promise<void> {
  ensureUploadDirs();
  const contentType = (req.headers['content-type'] || '').toLowerCase();
  if (!contentType.includes('multipart/form-data')) {
    sendJsonError(res, 400, 'INVALID_MULTIPART', 'Image upload must use multipart/form-data.');
    return;
  }

  let responded = false;
  let aborted = false;
  let fileSeen = false;

  const abortWithJson = (status: number, code: string, details: string) => {
    if (responded) return;
    responded = true;
    if (!res.writableEnded) {
      sendJsonError(res, status, code, details);
    }
  };

  req.on('aborted', () => {
    aborted = true;
  });

  let bb: ReturnType<typeof Busboy>;
  try {
    bb = Busboy({
      headers: req.headers,
      limits: {
        files: 1,
        fields: 4,
        fileSize: MAX_CUSTOMER_IMAGE_BYTES,
      },
    });
  } catch {
    abortWithJson(400, 'BAD_MULTIPART_HEADER', 'Malformed multipart upload header.');
    return;
  }

  let processPromise: Promise<void> | null = null;
  let streamRejected = false;

  bb.on('file', (fieldname, fileStream, info) => {
    if (fileSeen || (fieldname && fieldname !== 'file' && fieldname !== 'image')) {
      fileStream.resume();
      return;
    }
    fileSeen = true;

    const { displayName, safeStem, ext } = sanitizeDisplayAndStem(info.filename || 'inquiry.jpg');
    const declaredMime = (info.mimeType || '').toLowerCase().trim();

    if (!ALLOWED_CUSTOMER_IMAGE_EXTS.has(ext) && !ALLOWED_CUSTOMER_IMAGE_MIMES.has(declaredMime)) {
      streamRejected = true;
      fileStream.resume();
      abortWithJson(
        415,
        'UNSUPPORTED_IMAGE_TYPE',
        `Unsupported image "${displayName}". Please attach JPG, JPEG, PNG, or WEBP.`
      );
      return;
    }

    if (declaredMime && !ALLOWED_CUSTOMER_IMAGE_MIMES.has(declaredMime) && declaredMime !== 'application/octet-stream') {
      streamRejected = true;
      fileStream.resume();
      abortWithJson(415, 'UNSUPPORTED_IMAGE_TYPE', `Unsupported image MIME type "${declaredMime}".`);
      return;
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let magicVerified: MagicDetection | null = null;

    processPromise = new Promise<void>((resolve, reject) => {
      fileStream.on('limit', () => {
        streamRejected = true;
        fileStream.resume();
        abortWithJson(
          413,
          'IMAGE_TOO_LARGE',
          `Image "${displayName}" exceeds the 10 MB upload limit.`
        );
        resolve();
      });

      fileStream.on('data', (chunk: Buffer) => {
        if (aborted || streamRejected) return;
        totalBytes += chunk.length;
        if (totalBytes > MAX_CUSTOMER_IMAGE_BYTES) {
          streamRejected = true;
          fileStream.resume();
          abortWithJson(413, 'IMAGE_TOO_LARGE', `Image "${displayName}" exceeds 10 MB limit.`);
          resolve();
          return;
        }
        chunks.push(chunk);
        if (!magicVerified && totalBytes >= 12) {
          const head = Buffer.concat(chunks, Math.min(32, totalBytes));
          magicVerified = detectMagicImageBuffer(head);
          if (!magicVerified) {
            streamRejected = true;
            fileStream.resume();
            abortWithJson(
              415,
              'INVALID_IMAGE_SIGNATURE',
              `File "${displayName}" is not a valid JPG, PNG, or WEBP image.`
            );
            resolve();
          }
        }
      });

      fileStream.on('error', (err) => {
        if (!aborted && !streamRejected) {
          streamRejected = true;
          reject(err);
        } else {
          resolve();
        }
      });

      fileStream.on('end', async () => {
        if (aborted || streamRejected || responded) {
          resolve();
          return;
        }
        try {
          if (totalBytes === 0) {
            abortWithJson(400, 'EMPTY_IMAGE', `Image "${displayName}" is empty.`);
            resolve();
            return;
          }
          const buffer = Buffer.concat(chunks);
          if (!magicVerified) {
            magicVerified = detectMagicImageBuffer(buffer.subarray(0, 32));
          }
          if (!magicVerified) {
            abortWithJson(415, 'INVALID_IMAGE_SIGNATURE', `File "${displayName}" has an invalid image signature.`);
            resolve();
            return;
          }

          const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
          const shortHash = sha256.slice(0, 16);
          const storageKey = `${shortHash}_${safeStem}${magicVerified.canonicalExt}`;
          const provider = resolveActiveStorageProvider();

          let publicUrl = '';
          let storageMode: string = provider;

          if (provider === 'vercel_blob') {
            const token = (process.env.BLOB_READ_WRITE_TOKEN || '').trim();
            const pathname = `nikzorah/customer-inquiries/${storageKey}`;
            const resp = await fetch(`https://blob.vercel-storage.com/${pathname}`, {
              method: 'PUT',
              headers: {
                Authorization: `Bearer ${token}`,
                'x-api-version': '7',
                'x-content-type': magicVerified.mimeType,
                'x-add-random-suffix': '0',
                'content-type': magicVerified.mimeType,
              },
              body: new Uint8Array(buffer),
            });
            if (resp.ok) {
              const parsed = JSON.parse(await resp.text()) as { url?: string };
              publicUrl = parsed.url || '';
            }
          } else if (provider === 'cloudinary') {
            const cld = await uploadBufferToCloudinary({
              storageKey: `inquiry_${storageKey}`,
              kind: 'image',
              mimeType: magicVerified.mimeType,
              buffer,
            });
            publicUrl = cld.url;
          } else if (provider === 'local') {
            const customerTempDir = path.join(TMP_DIR, 'customer-inquiries');
            await fs.promises.mkdir(customerTempDir, { recursive: true });
            const destPath = path.resolve(customerTempDir, storageKey);
            if (!fs.existsSync(destPath)) {
              await fs.promises.writeFile(destPath, buffer);
            }
            publicUrl = `/media/customer-temp/${encodeURIComponent(storageKey)}`;
          } else {
            // Vercel without Blob/Cloudinary configured: keep short-lived verified temp file in /tmp
            const customerTempDir = path.join(TMP_DIR, 'customer-inquiries');
            await fs.promises.mkdir(customerTempDir, { recursive: true });
            const destPath = path.resolve(customerTempDir, storageKey);
            if (!fs.existsSync(destPath)) {
              await fs.promises.writeFile(destPath, buffer);
            }
            storageMode = 'ephemeral_tmp';
            publicUrl = `tmp://${storageKey}`;
          }

          responded = true;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.status(200).json({
            success: true,
            ok: true,
            message: 'Inquiry image uploaded and verified',
            data: {
              id: shortHash,
              fileName: displayName,
              url: publicUrl,
              mimeType: magicVerified.mimeType,
              sizeBytes: buffer.length,
              hash: sha256,
              storageProvider: storageMode,
            },
          });
          resolve();
        } catch (err) {
          reject(err);
        }
      });
    });
  });

  bb.on('filesLimit', () => {
    if (!responded) {
      abortWithJson(400, 'TOO_MANY_FILES', 'Upload one image per transfer.');
    }
  });

  bb.on('error', (err) => {
    if (!responded && !aborted) {
      abortWithJson(400, 'MULTIPART_PARSE_ERROR', err instanceof Error ? err.message : 'Upload parsing failed.');
    }
  });

  bb.on('close', async () => {
    if (!fileSeen && !responded && !aborted) {
      abortWithJson(400, 'NO_IMAGE_PROVIDED', 'No image file was attached to the upload request.');
      return;
    }
    if (processPromise) {
      try {
        await processPromise;
      } catch (err) {
        if (!responded && !aborted) {
          abortWithJson(
            500,
            'INQUIRY_UPLOAD_FAILED',
            err instanceof Error ? err.message : 'Unable to process inquiry image right now.'
          );
        }
      }
    }
  });

  const preBuffered = (req as Request & { rawBody?: Buffer }).rawBody;
  if (req.readableEnded && Buffer.isBuffer(preBuffered)) {
    bb.end(preBuffered);
  } else {
    req.pipe(bb);
  }
}

export async function handleMediaCleanup(req: Request, res: Response): Promise<void> {
  const caller = await verifyUploadAdmin(req, res);
  if (!caller) return;

  const urls = Array.isArray((req.body as { urls?: unknown })?.urls)
    ? ((req.body as { urls: unknown[] }).urls.filter((u): u is string => typeof u === 'string').slice(0, 250))
    : [];

  let cleanedCount = 0;
  const provider = resolveActiveStorageProvider();

  if (provider === 'vercel_blob') {
    const token = (process.env.BLOB_READ_WRITE_TOKEN || '').trim();
    const blobUrls = urls.filter((u) => isValidHttpsBlobUrl(u));
    if (blobUrls.length > 0 && token) {
      for (let i = 0; i < blobUrls.length; i += 100) {
        const chunk = blobUrls.slice(i, i + 100);
        try {
          const resp = await fetch('https://blob.vercel-storage.com/delete', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'x-api-version': '7',
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ urls: chunk }),
          });
          if (resp.ok) cleanedCount += chunk.length;
        } catch {
          // Non-fatal cleanup
        }
      }
    }
  } else if (provider === 'local') {
    syncIndexFromDisk();
    for (const rawUrl of urls) {
      if (!rawUrl.startsWith('/media/originals/') && !rawUrl.startsWith('/media/thumbs/')) continue;
      const filename = decodeURIComponent(path.basename(rawUrl));
      try {
        if (rawUrl.startsWith('/media/thumbs/')) {
          const confinedThumb = resolveConfinedPath(THUMBS_DIR, filename);
          if (fs.existsSync(confinedThumb)) {
            await fs.promises.unlink(confinedThumb).catch(() => {});
            cleanedCount += 1;
          }
          continue;
        }
        const confinedOrig = resolveConfinedPath(ORIGINALS_DIR, filename);
        if (fs.existsSync(confinedOrig)) {
          await fs.promises.unlink(confinedOrig).catch(() => {});
          cleanedCount += 1;
        }
        for (const [hash, rec] of mediaIndex.entries()) {
          if (rec.originalFilename === filename) {
            const confinedThumb = resolveConfinedPath(THUMBS_DIR, rec.thumbFilename);
            await fs.promises.unlink(confinedThumb).catch(() => {});
            mediaIndex.delete(hash);
          }
        }
      } catch {
        // Skip invalid paths cleanly
      }
    }
    if (cleanedCount > 0) {
      await persistIndexStrict().catch(() => {});
    }
  }

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.status(200).json({
    success: true,
    ok: true,
    cleanedCount,
    message: `Safely processed cleanup for ${cleanedCount} unreferenced media file(s).`,
  });
}
