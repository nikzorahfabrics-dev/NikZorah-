import crypto from 'crypto';
import { execFile } from 'child_process';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import Busboy from 'busboy';
import { verifyProductAdminCaller, type VerifiedFirebaseUser } from './aiProductAssistant';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const MAX_IMAGE_BYTES = 18 * 1024 * 1024; // 18 MB untouched original limit
export const MAX_VIDEO_BYTES = 80 * 1024 * 1024; // 80 MB video limit

const ALLOWED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.mp4', '.webm']);
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'video/mp4',
  'video/webm',
]);

export const UPLOAD_ROOT = path.resolve(__dirname, '..', 'uploads');
export const ORIGINALS_DIR = path.join(UPLOAD_ROOT, 'originals');
export const THUMBS_DIR = path.join(UPLOAD_ROOT, 'thumbs');
export const TMP_DIR = path.join(UPLOAD_ROOT, 'tmp');
const INDEX_PATH = path.join(UPLOAD_ROOT, '.media-index.json');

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

const mediaIndex = new Map<string, MediaIndexRecord>();
const inFlightThumbJobs = new Map<string, Promise<void>>();
let persistChain: Promise<void> = Promise.resolve();

function ensureUploadDirs(): void {
  fs.mkdirSync(ORIGINALS_DIR, { recursive: true });
  fs.mkdirSync(THUMBS_DIR, { recursive: true });
  fs.mkdirSync(TMP_DIR, { recursive: true });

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
  try {
    if (fs.existsSync(INDEX_PATH)) {
      const raw = fs.readFileSync(INDEX_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, MediaIndexRecord>;
      for (const [k, v] of Object.entries(parsed)) {
        if (v && typeof v.hash === 'string' && typeof v.originalFilename === 'string') {
          mediaIndex.set(k, v);
        }
      }
    }
  } catch {
    // Start fresh if index file is corrupt
  }
}

ensureUploadDirs();

function schedulePersistIndex(): Promise<void> {
  const snapshot: Record<string, MediaIndexRecord> = {};
  for (const [k, v] of mediaIndex.entries()) {
    snapshot[k] = v;
  }
  const serialized = JSON.stringify(snapshot, null, 2);
  persistChain = persistChain.then(async () => {
    const tmpIndex = `${INDEX_PATH}.${crypto.randomUUID()}.tmp`;
    await fs.promises.writeFile(tmpIndex, serialized, 'utf8');
    await fs.promises.rename(tmpIndex, INDEX_PATH);
  }).catch(() => {
    // Keep server resilient even on transient disk flush failure
  });
  return persistChain;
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

interface MagicDetection {
  kind: 'image' | 'video';
  mimeType: string;
  canonicalExt: string;
}

function detectMagicMediaType(header: Buffer): MagicDetection | null {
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

  // WEBM / Matroska EBML header: 1A 45 DF A3
  if (
    header[0] === 0x1a &&
    header[1] === 0x45 &&
    header[2] === 0xdf &&
    header[3] === 0xa3
  ) {
    return { kind: 'video', mimeType: 'video/webm', canonicalExt: '.webm' };
  }

  // MP4 / ISO Base Media: offset 4..7 == "ftyp" (or rare "moov"/"mdat"/"free"/"wide")
  if (header.length >= 12) {
    const boxType = header.subarray(4, 8).toString('ascii');
    if (boxType === 'ftyp' || boxType === 'wide' || boxType === 'free' || boxType === 'moov') {
      return { kind: 'video', mimeType: 'video/mp4', canonicalExt: '.mp4' };
    }
  }

  return null;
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
  if (inFlightThumbJobs.has(record.thumbFilename)) return;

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
    const tmpThumb = resolveConfinedPath(THUMBS_DIR, `${record.hash.slice(0, 16)}.${crypto.randomUUID().slice(0, 8)}.tmp.webp`);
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
          // Retry at 0.0s for very short videos (< 0.5s)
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
      void schedulePersistIndex();
    } catch {
      await fs.promises.unlink(tmpThumb).catch(() => {});
      record.thumbnailStatus = 'failed';
      mediaIndex.set(record.hash, record);
      void schedulePersistIndex();
    } finally {
      inFlightThumbJobs.delete(record.thumbFilename);
    }
  })();

  inFlightThumbJobs.set(record.thumbFilename, jobPromise);
}

function isAllowedOrigin(req: Request): string | null {
  const origin = req.headers.origin;
  if (!origin) return null;
  try {
    const parsed = new URL(origin);
    const reqHost = (req.get('host') || '').split(':')[0].toLowerCase();
    const originHost = parsed.hostname.toLowerCase();
    if (
      originHost === reqHost ||
      originHost === 'localhost' ||
      originHost === '127.0.0.1' ||
      originHost.endsWith('.run.app')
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
    res.status(403).json({ ok: false, error: 'Cross-origin upload rejected by server CORS policy.' });
    return;
  }
  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
}

export async function handleMediaUpload(req: Request, res: Response): Promise<void> {
  let caller: VerifiedFirebaseUser | null = null;
  try {
    caller = await verifyProductAdminCaller(req, res);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Authentication check failed.';
    if (!res.headersSent) {
      res.status(401).json({ ok: false, error: msg });
    }
    return;
  }
  if (!caller) return;

  const contentType = (req.headers['content-type'] || '').toLowerCase();
  if (!contentType.includes('multipart/form-data')) {
    res.status(400).json({
      ok: false,
      code: 'INVALID_MULTIPART',
      error: 'Upload request must use multipart/form-data.',
    });
    return;
  }

  // Allow long-running streaming uploads (e.g., up to 80MB video on slow links)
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

  const sendError = (status: number, code: string, error: string) => {
    if (responded) return;
    responded = true;
    cleanupTemp();
    if (!res.writableEnded) {
      res.status(status).json({ ok: false, code, error });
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
    sendError(400, 'BAD_MULTIPART_HEADER', 'Malformed multipart/form-data boundary.');
    return;
  }

  let fileProcessPromise: Promise<void> | null = null;
  let streamRejected = false;

  bb.on('file', (fieldname, fileStream, info) => {
    if (fileSeen || (fieldname && fieldname !== 'file' && fieldname !== 'media')) {
      fileStream.resume();
      return;
    }
    fileSeen = true;

    const { displayName, safeStem, ext } = sanitizeDisplayAndStem(info.filename || 'upload');
    const declaredMime = (info.mimeType || '').toLowerCase().trim();

    const looksLikeImgExt = ['.jpg', '.jpeg', '.png', '.webp'].includes(ext);
    const looksLikeVidExt = ['.mp4', '.webm'].includes(ext);
    const looksLikeImgMime = declaredMime.startsWith('image/') && ALLOWED_MIME_TYPES.has(declaredMime);
    const looksLikeVidMime = declaredMime.startsWith('video/') && ALLOWED_MIME_TYPES.has(declaredMime);

    if (!ALLOWED_EXTENSIONS.has(ext) && !ALLOWED_MIME_TYPES.has(declaredMime)) {
      streamRejected = true;
      fileStream.resume();
      sendError(
        415,
        'UNSUPPORTED_MEDIA_TYPE',
        `Unsupported file "${displayName}". Allowed formats: JPG, JPEG, PNG, WEBP, MP4, WEBM.`
      );
      return;
    }

    if (declaredMime && !ALLOWED_MIME_TYPES.has(declaredMime) && declaredMime !== 'application/octet-stream') {
      streamRejected = true;
      fileStream.resume();
      sendError(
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

    tempPath = resolveConfinedPath(TMP_DIR, `${crypto.randomUUID()}.part`);
    writeStream = fs.createWriteStream(tempPath, { flags: 'wx' });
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
        sendError(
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
          sendError(
            413,
            'FILE_TOO_LARGE',
            `${expectedKind === 'video' ? 'Video' : 'Image'} "${displayName}" exceeds ${Math.round(
              maxBytes / (1024 * 1024)
            )} MB limit.`
          );
          resolve();
          return;
        }

        if (headerBytesLen < 32) {
          const needed = 32 - headerBytesLen;
          const slice = chunk.subarray(0, needed);
          headerChunks.push(slice);
          headerBytesLen += slice.length;

          if (headerBytesLen >= 12 && !magicVerified) {
            const combined = Buffer.concat(headerChunks);
            magicVerified = detectMagicMediaType(combined);
            if (!magicVerified) {
              streamRejected = true;
              fileStream.resume();
              sendError(
                415,
                'INVALID_FILE_SIGNATURE',
                `Invalid file content for "${displayName}". Magic bytes do not match a real JPG, PNG, WEBP, MP4, or WEBM file.`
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
              sendError(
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
              sendError(400, 'EMPTY_FILE', `File "${displayName}" is empty (0 bytes).`);
              resolve();
              return;
            }
            if (!magicVerified) {
              const combined = Buffer.concat(headerChunks);
              magicVerified = detectMagicMediaType(combined);
            }
            if (!magicVerified) {
              sendError(
                415,
                'INVALID_FILE_SIGNATURE',
                `File "${displayName}" is not a valid image or video binary.`
              );
              resolve();
              return;
            }

            const sha256 = hasher.digest('hex');
            const existing = mediaIndex.get(sha256);
            if (existing) {
              const existingOrigPath = resolveConfinedPath(ORIGINALS_DIR, existing.originalFilename);
              if (fs.existsSync(existingOrigPath)) {
                cleanupTemp();
                if (existing.thumbnailStatus !== 'ready') {
                  triggerAsyncThumbnail(existing);
                }
                responded = true;
                res.status(200).json({
                  ok: true,
                  status: 'completed',
                  deduplicated: true,
                  reused: true,
                  hash: existing.hash,
                  kind: existing.kind,
                  mimeType: existing.mimeType,
                  fileName: displayName,
                  originalUrl: existing.originalUrl,
                  thumbUrl: existing.thumbUrl,
                  sizeBytes: existing.sizeBytes,
                  thumbSizeBytes: existing.thumbSizeBytes,
                  thumbnailStatus: existing.thumbnailStatus,
                  uploadedAt: existing.createdAt,
                });
                resolve();
                return;
              }
            }

            const shortHash = sha256.slice(0, 16);
            const originalFilename = `${shortHash}_${safeStem}${magicVerified.canonicalExt}`;
            const thumbFilename = `${shortHash}.webp`;
            const destOriginalPath = resolveConfinedPath(ORIGINALS_DIR, originalFilename);

            await moveFileSafe(tempPath, destOriginalPath);
            tempPath = '';
            writeStream = null;

            const record: MediaIndexRecord = {
              hash: sha256,
              kind: magicVerified.kind,
              mimeType: magicVerified.mimeType,
              originalFilename,
              thumbFilename,
              displayName,
              originalUrl: `/media/originals/${encodeURIComponent(originalFilename)}`,
              thumbUrl: `/media/thumbs/${encodeURIComponent(thumbFilename)}`,
              sizeBytes: bytesReceived,
              thumbnailStatus: 'processing',
              uploadedByUid: caller!.uid,
              createdAt: new Date().toISOString(),
            };

            mediaIndex.set(sha256, record);
            await schedulePersistIndex();

            // Generate WebP thumbnail / video poster asynchronously without delaying upload completion
            triggerAsyncThumbnail(record);

            responded = true;
            res.status(201).json({
              ok: true,
              status: 'completed',
              deduplicated: false,
              reused: false,
              hash: record.hash,
              kind: record.kind,
              mimeType: record.mimeType,
              fileName: record.displayName,
              originalUrl: record.originalUrl,
              thumbUrl: record.thumbUrl,
              sizeBytes: record.sizeBytes,
              thumbnailStatus: record.thumbnailStatus,
              uploadedAt: record.createdAt,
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
      sendError(400, 'TOO_MANY_FILES', 'Upload requests accept one file per multipart transfer.');
    }
  });

  bb.on('error', (err) => {
    if (!responded && !aborted) {
      const msg = err instanceof Error ? err.message : 'Multipart stream parsing failed.';
      sendError(400, 'MULTIPART_PARSE_ERROR', msg);
    }
  });

  bb.on('close', async () => {
    if (!fileSeen && !responded && !aborted) {
      sendError(400, 'NO_FILE_PROVIDED', 'No file field received in multipart upload request.');
      return;
    }
    if (fileProcessPromise) {
      try {
        await fileProcessPromise;
      } catch (err) {
        if (!responded && !aborted) {
          const msg = err instanceof Error ? err.message : 'Server storage failed while saving upload.';
          sendError(500, 'STORAGE_WRITE_FAILED', msg);
        }
      }
    }
  });

  req.pipe(bb);
}

export async function handleCheckDuplicateMedia(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  const { sha256 } = (req.body || {}) as { sha256?: string };
  const cleanHash = typeof sha256 === 'string' ? sha256.trim().toLowerCase() : '';
  if (!/^[a-f0-9]{64}$/.test(cleanHash)) {
    res.status(400).json({ ok: false, error: 'Valid 64-char SHA-256 hex digest required.' });
    return;
  }

  const existing = mediaIndex.get(cleanHash);
  if (!existing) {
    res.json({ ok: true, exists: false });
    return;
  }

  try {
    const origPath = resolveConfinedPath(ORIGINALS_DIR, existing.originalFilename);
    if (!fs.existsSync(origPath)) {
      res.json({ ok: true, exists: false });
      return;
    }
  } catch {
    res.json({ ok: true, exists: false });
    return;
  }

  if (existing.thumbnailStatus !== 'ready') {
    triggerAsyncThumbnail(existing);
  }

  res.json({
    ok: true,
    exists: true,
    media: {
      hash: existing.hash,
      kind: existing.kind,
      mimeType: existing.mimeType,
      fileName: existing.displayName,
      originalUrl: existing.originalUrl,
      thumbUrl: existing.thumbUrl,
      sizeBytes: existing.sizeBytes,
      thumbSizeBytes: existing.thumbSizeBytes,
      thumbnailStatus: existing.thumbnailStatus,
      uploadedAt: existing.createdAt,
    },
  });
}

export async function handleGetMediaStatus(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  const cleanHash = String(req.params.hash || '').trim().toLowerCase();
  const existing = mediaIndex.get(cleanHash);
  if (!existing) {
    res.status(404).json({ ok: false, error: 'Media record not found.' });
    return;
  }

  res.json({ ok: true, media: existing });
}

export async function handleListMedia(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  const items = Array.from(mediaIndex.values())
    .sort((a, b) => (b.createdAt > a.createdAt ? 1 : -1))
    .slice(0, 100);
  res.json({ ok: true, count: items.length, items });
}

export function createMediaServingRouter(): Router {
  const router = express.Router();

  // Serve WebP thumbnails (awaits in-flight async encoding up to 4s so fast UI renders never hit race-404s)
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

      // Fallback to original image if thumbnail generation failed for an image record
      const match = Array.from(mediaIndex.values()).find((r) => r.thumbFilename === rawName);
      if (match && match.kind === 'image') {
        const origPath = resolveConfinedPath(ORIGINALS_DIR, match.originalFilename);
        if (fs.existsSync(origPath)) {
          res.setHeader('Content-Type', match.mimeType);
          res.setHeader('Cache-Control', 'public, max-age=300');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.sendFile(origPath);
          return;
        }
      }
    } catch {
      // Fall through to 404
    }
    res.status(404).end();
  });

  // Serve untouched originals with HTTP Range support for MP4/WEBM streaming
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
        else if (ext === '.jpg' || ext === '.jpeg') res.setHeader('Content-Type', 'image/jpeg');
      },
    })
  );

  // Clean 404 for missing originals
  router.use((_err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    res.status(404).end();
  });

  return router;
}
