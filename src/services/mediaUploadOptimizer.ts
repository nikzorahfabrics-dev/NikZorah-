import type { User } from 'firebase/auth';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { apiFetch, getAppCheckHeaders } from '../lib/apiClient';
import {
  logUploadDiagnostic,
  parseFetchResponseHeaders,
  parseRawXhrResponseHeaders,
} from './uploadDiagnostics';
import type { PerformanceMetricDoc, ProductImageRole, ProductMediaMetadataItem } from '../types/nikzorah';

export const MAX_IMAGE_BYTES = 18 * 1024 * 1024; // 18 MB untouched original limit
export const MAX_VIDEO_BYTES = 80 * 1024 * 1024; // 80 MB original video limit
export const MAX_VISION_VIDEO_INLINE_BYTES = 5 * 1024 * 1024; // Send keyframes instead of large videos
export const SERVERLESS_SAFE_IMAGE_BYTES = 3.6 * 1024 * 1024; // Safe margin under Vercel 4.5 MB gateway cap
export const CLIENT_FAST_IMAGE_THRESHOLD_BYTES = 300 * 1024; // Pre-optimize heavy photos above 300 KB to WebP
export const CLIENT_TARGET_IMAGE_BYTES = 1.8 * 1024 * 1024; // Target ~1.8 MB WebP payload
export const VERCEL_SERVERLESS_BODY_CAP_BYTES = 4.2 * 1024 * 1024; // Safe single-request cap on serverless hosts
export const CHUNK_THRESHOLD_BYTES = 16 * 1024 * 1024; // Use chunked transfer above 16 MB on persistent hosts
export const CHUNK_SIZE_BYTES = 8 * 1024 * 1024; // 8 MB chunks (well below 32 MB proxy limit)
export const UPLOAD_CONCURRENCY_IMAGES = 3;
export const UPLOAD_CONCURRENCY_VIDEOS = 2;

const ALLOWED_IMAGE_MIME = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
]);
const ALLOWED_VIDEO_MIME = new Set(['video/mp4', 'video/webm']);
export type UploadVariantName = 'master' | 'large' | 'card' | 'thumb';

export function detectAnimatedGifBytes(bytes: Uint8Array): boolean {
  if (!bytes || bytes.length < 14) return false;
  const sig = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]);
  if (sig !== 'GIF87a' && sig !== 'GIF89a') return false;

  let pos = 13;
  const packed = bytes[10];
  if ((packed & 0x80) !== 0) {
    const gctSize = 3 * (1 << ((packed & 0x07) + 1));
    pos += gctSize;
  }

  let frameCount = 0;
  let gceCount = 0;

  while (pos < bytes.length) {
    const block = bytes[pos++];
    if (block === 0x3b) break; // Trailer
    if (block === 0x21) {
      if (pos >= bytes.length) break;
      const label = bytes[pos++];
      if (label === 0xf9) gceCount += 1;
      while (pos < bytes.length) {
        const subLen = bytes[pos++];
        if (subLen === 0) break;
        pos += subLen;
      }
      if (frameCount > 1 || gceCount > 1) return true;
      continue;
    }
    if (block === 0x2c) {
      frameCount += 1;
      if (frameCount > 1 || gceCount > 1) return true;
      if (pos + 9 > bytes.length) break;
      const localPacked = bytes[pos + 8];
      pos += 9;
      if ((localPacked & 0x80) !== 0) {
        pos += 3 * (1 << ((localPacked & 0x07) + 1));
      }
      if (pos >= bytes.length) break;
      pos += 1; // LZW minimum code size
      while (pos < bytes.length) {
        const subLen = bytes[pos++];
        if (subLen === 0) break;
        pos += subLen;
      }
      continue;
    }
    // Unknown byte: avoid infinite loop
    break;
  }

  return frameCount > 1 || gceCount > 1;
}

export function sanitizeSvgText(rawInput: string): string | null {
  if (!rawInput || rawInput.includes('\0')) return null;
  const trimmed = rawInput.replace(/^\uFEFF/, '').trim();
  if (!/<svg[\s>]/i.test(trimmed) || !/<\/svg\s*>/i.test(trimmed)) return null;
  const cleaned = trimmed
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<script\b[^>]*\/?>/gi, '')
    .replace(/<foreignObject\b[\s\S]*?<\/foreignObject\s*>/gi, '')
    .replace(/<iframe\b[\s\S]*?<\/iframe\s*>/gi, '')
    .replace(/<object\b[\s\S]*?<\/object\s*>/gi, '')
    .replace(/<embed\b[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\b(?:href|xlink:href|src)\s*=\s*(?:"\s*(?:javascript|vbscript|data:text\/html)[^"]*"|'\s*(?:javascript|vbscript|data:text\/html)[^']*')/gi, '')
    .replace(/(?:javascript|vbscript):/gi, '');

  if (!/<svg[\s>]/i.test(cleaned) || !/<\/svg\s*>/i.test(cleaned)) return null;
  return cleaned;
}

export class UploadCancelledError extends Error {
  constructor(message = 'Upload cancelled.') {
    super(message);
    this.name = 'UploadCancelledError';
  }
}

export async function recordPerformanceMetric(
  metric: Omit<PerformanceMetricDoc, 'id' | 'createdAt'>
): Promise<void> {
  try {
    const clean: Record<string, unknown> = {
      metricType: metric.metricType,
      durationMs: Math.max(0, Math.round(metric.durationMs || 0)),
      success: Boolean(metric.success),
      createdAt: serverTimestamp(),
    };
    if (metric.fileType) clean.fileType = String(metric.fileType).slice(0, 60);
    if (typeof metric.bytesOriginal === 'number' && metric.bytesOriginal >= 0) {
      clean.bytesOriginal = Math.round(metric.bytesOriginal);
    }
    if (typeof metric.bytesOptimized === 'number' && metric.bytesOptimized >= 0) {
      clean.bytesOptimized = Math.round(metric.bytesOptimized);
    }
    if (typeof metric.cacheHit === 'boolean') clean.cacheHit = metric.cacheHit;
    if (metric.errorCode) clean.errorCode = String(metric.errorCode).slice(0, 80);
    if (metric.errorMessage) clean.errorMessage = String(metric.errorMessage).slice(0, 400);
    if (metric.actorUid) clean.actorUid = String(metric.actorUid).slice(0, 128);

    await addDoc(collection(db, 'performanceMetrics'), clean);
  } catch {
    // Non-blocking telemetry
  }
}

export async function computeFileSha256(file: Blob): Promise<string> {
  await new Promise<void>((r) => setTimeout(r, 0));
  try {
    const buf = await file.arrayBuffer();
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', buf);
      const bytes = new Uint8Array(digest);
      return Array.from(bytes)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fallback below
  }
  const size = file.size;
  const type = file.type || 'bin';
  return `fallback-${size}-${type.replace(/[^a-z0-9]/gi, '')}-${Date.now().toString(36)}`;
}

export function validateMediaFile(
  file: File,
  expectedKind?: 'image' | 'video'
): { kind: 'image' | 'video'; error?: string } {
  if (!file || file.size === 0) {
    return { kind: expectedKind || 'image', error: `File "${file?.name || 'unknown'}" is empty (0 bytes).` };
  }
  const mime = (file.type || '').toLowerCase();
  const ext = file.name.split('.').pop()?.toLowerCase() || '';

  const isImg =
    ALLOWED_IMAGE_MIME.has(mime) || ['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'svg'].includes(ext);
  const isVid = ALLOWED_VIDEO_MIME.has(mime) || ['mp4', 'webm'].includes(ext);

  if (expectedKind === 'image' && !isImg) {
    return {
      kind: 'image',
      error: `Unsupported image "${file.name}". Allowed: JPG, JPEG, PNG, WEBP, AVIF, GIF, SVG.`,
    };
  }
  if (expectedKind === 'video' && !isVid) {
    return { kind: 'video', error: `Unsupported video "${file.name}". Allowed: MP4, WEBM.` };
  }
  if (!isImg && !isVid) {
    return {
      kind: 'image',
      error: `Unsupported file "${file.name}". Allowed: JPG, JPEG, PNG, WEBP, AVIF, GIF, SVG, MP4, WEBM.`,
    };
  }

  if (isVid) {
    if (file.size > MAX_VIDEO_BYTES) {
      return {
        kind: 'video',
        error: `Video "${file.name}" exceeds 80 MB limit (${(file.size / (1024 * 1024)).toFixed(1)} MB).`,
      };
    }
    return { kind: 'video' };
  }

  if (file.size > MAX_IMAGE_BYTES) {
    return {
      kind: 'image',
      error: `Image "${file.name}" exceeds 18 MB limit (${(file.size / (1024 * 1024)).toFixed(1)} MB).`,
    };
  }
  return { kind: 'image' };
}

interface ImageDerivatives {
  width: number;
  height: number;
  localThumbUrl: string;
  visionDataUrl: string;
}

async function decodeOrientationAwareSource(file: File): Promise<{
  width: number;
  height: number;
  drawTo: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  cleanup: () => void;
}> {
  let bitmap: ImageBitmap | null = null;
  if (typeof createImageBitmap === 'function') {
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      bitmap = null;
    }
  }
  if (bitmap) {
    const bm = bitmap;
    return {
      width: bm.width || 1,
      height: bm.height || 1,
      drawTo: (ctx, w, h) => ctx.drawImage(bm, 0, 0, w, h),
      cleanup: () => bm.close(),
    };
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Unable to decode image "${file.name}".`));
      el.src = objectUrl;
    });
    return {
      width: img.naturalWidth || img.width || 800,
      height: img.naturalHeight || img.height || 800,
      drawTo: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

async function generateImageDerivatives(file: File): Promise<ImageDerivatives> {
  const mime = (file.type || '').toLowerCase();
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (mime === 'image/svg+xml' || ext === 'svg') {
    const dataUrl = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => resolve('');
      reader.readAsDataURL(file);
    });
    return {
      width: 800,
      height: 800,
      localThumbUrl: dataUrl,
      visionDataUrl: '',
    };
  }

  const decoded = await decodeOrientationAwareSource(file);
  try {
    const naturalWidth = decoded.width;
    const naturalHeight = decoded.height;

    const visionScale = Math.min(1, 960 / Math.max(naturalWidth, naturalHeight));
    const vw = Math.max(1, Math.round(naturalWidth * visionScale));
    const vh = Math.max(1, Math.round(naturalHeight * visionScale));
    const visionCanvas = document.createElement('canvas');
    visionCanvas.width = vw;
    visionCanvas.height = vh;
    const vCtx = visionCanvas.getContext('2d');
    let visionDataUrl = '';
    if (vCtx) {
      decoded.drawTo(vCtx, vw, vh);
      visionDataUrl = visionCanvas.toDataURL('image/jpeg', 0.84);
    }

    const thumbScale = Math.min(1, 300 / Math.max(naturalWidth, naturalHeight));
    const tw = Math.max(1, Math.round(naturalWidth * thumbScale));
    const th = Math.max(1, Math.round(naturalHeight * thumbScale));
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = tw;
    thumbCanvas.height = th;
    const tCtx = thumbCanvas.getContext('2d');
    let localThumbUrl = '';
    if (tCtx) {
      decoded.drawTo(tCtx, tw, th);
      const webpUrl = thumbCanvas.toDataURL('image/webp', 0.78);
      localThumbUrl = webpUrl.startsWith('data:image/webp')
        ? webpUrl
        : thumbCanvas.toDataURL('image/png');
    }

    return {
      width: naturalWidth,
      height: naturalHeight,
      localThumbUrl,
      visionDataUrl,
    };
  } finally {
    decoded.cleanup();
  }
}

export async function createImageVisionDataUrlFromUrl(imageUrl: string): Promise<string> {
  if (!imageUrl || typeof imageUrl !== 'string') return '';

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    const resp = await fetch(imageUrl, { mode: 'cors', signal: controller.signal });
    window.clearTimeout(timer);
    if (resp.ok) {
      const blob = await resp.blob();
      if (blob.size > 0) {
        const tempFile = new File([blob], 'vision-source.jpg', {
          type: blob.type || 'image/jpeg',
        });
        const derivatives = await generateImageDerivatives(tempFile);
        if (derivatives.visionDataUrl) {
          return derivatives.visionDataUrl;
        }
      }
    }
  } catch {
    // Fall back to direct crossOrigin Image canvas draw below
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onerror = () => resolve('');
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width || 800;
        const h = img.naturalHeight || img.height || 800;
        const scale = Math.min(1, 960 / Math.max(w, h));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve('');
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.84));
      } catch {
        resolve('');
      }
    };
    img.src = imageUrl;
  });
}

export interface NormalizedBackendMediaData {
  fileName: string;
  url: string;
  originalUrl: string;
  thumbUrl: string;
  storageKey: string;
  hash: string;
  kind: 'image' | 'video';
  mimeType: string;
  size: number;
  sizeBytes: number;
  thumbSizeBytes?: number;
  thumbnailStatus?: 'processing' | 'ready' | 'failed';
  uploadedAt?: string;
}

export interface ParsedBackendUploadPayload {
  success: boolean;
  ok: boolean;
  message?: string;
  status?: string;
  deduplicated?: boolean;
  reused?: boolean;
  errorCode?: string;
  code?: string;
  data?: Partial<NormalizedBackendMediaData>;
  error?: { code?: string; details?: string } | string;
  // Legacy top-level properties
  fileName?: string;
  url?: string;
  originalUrl?: string;
  thumbUrl?: string;
  storageKey?: string;
  hash?: string;
  kind?: 'image' | 'video';
  mimeType?: string;
  size?: number;
  sizeBytes?: number;
  thumbSizeBytes?: number;
  thumbnailStatus?: 'processing' | 'ready' | 'failed';
  uploadedAt?: string;
}

export function parseUploadHttpResponse(
  status: number,
  contentType: string | null,
  rawText: string
): { parsed: ParsedBackendUploadPayload; parseError?: string } {
  const safeCt = (contentType || '').toLowerCase();
  const trimmed = (rawText || '').trim();

  if (!trimmed) {
    console.error('[MediaUpload] Empty server response', { status, contentType: safeCt });
    return {
      parsed: { success: false, ok: false },
      parseError: `Upload server returned an empty response (HTTP ${status}).`,
    };
  }

  const looksLikeHtml = safeCt.includes('text/html') || trimmed.startsWith('<');
  const looksLikeJsonContentType =
    !safeCt || safeCt.includes('application/json') || safeCt.includes('+json');

  if (looksLikeHtml || (!looksLikeJsonContentType && !trimmed.startsWith('{'))) {
    const snippet = trimmed.slice(0, 220);
    console.error('[MediaUpload] Non-JSON response received from upload endpoint', {
      status,
      contentType: safeCt,
      snippet,
    });

    if (status === 413) {
      return {
        parsed: { success: false, ok: false },
        parseError: 'File exceeds server/proxy upload size limit (HTTP 413).',
      };
    }
    if (status === 403) {
      return {
        parsed: { success: false, ok: false },
        parseError: 'Server proxy denied access (HTTP 403). Ensure you are signed in as admin and reload the page.',
      };
    }
    if (trimmed.includes('__cookie_check') || trimmed.includes('_aistudio-iframe')) {
      return {
        parsed: { success: false, ok: false },
        parseError: 'Preview session cookie expired or blocked. Refresh the page and try uploading again.',
      };
    }
    if (status >= 502 && status <= 504) {
      return {
        parsed: { success: false, ok: false },
        parseError: `Upload server temporarily unreachable (HTTP ${status}). Please retry.`,
      };
    }
    return {
      parsed: { success: false, ok: false },
      parseError: `Upload endpoint returned non-JSON (${safeCt || 'unknown content-type'}, HTTP ${status}).`,
    };
  }

  let rawParsed: unknown;
  try {
    rawParsed = JSON.parse(trimmed);
  } catch {
    console.error('[MediaUpload] Malformed JSON response', {
      status,
      contentType: safeCt,
      snippet: trimmed.slice(0, 220),
    });
    return {
      parsed: { success: false, ok: false },
      parseError:
        status >= 500
          ? `Upload server error (HTTP ${status}).`
          : `Server returned malformed JSON (HTTP ${status}).`,
    };
  }

  if (!rawParsed || typeof rawParsed !== 'object' || Array.isArray(rawParsed)) {
    return {
      parsed: { success: false, ok: false },
      parseError: `Unexpected upload JSON structure (HTTP ${status}).`,
    };
  }

  return { parsed: rawParsed as ParsedBackendUploadPayload };
}

function extractBackendErrorMessage(parsed: ParsedBackendUploadPayload, status: number): string {
  const errCode =
    parsed.errorCode ||
    parsed.code ||
    (parsed.error && typeof parsed.error === 'object' ? parsed.error.code : '') ||
    '';

  if (parsed.message && parsed.message !== 'Upload failed' && parsed.message !== 'Request failed') {
    return parsed.message;
  }
  if (parsed.error && typeof parsed.error === 'object' && parsed.error.details) {
    return parsed.error.details;
  }
  if (typeof parsed.error === 'string' && parsed.error.trim()) {
    return parsed.error;
  }
  if (errCode === 'STORAGE_NOT_CONFIGURED' || status === 503) {
    return 'Cloud image storage is not configured on this server deployment.';
  }
  if (status === 401) return 'Session expired or unauthorized. Please sign in as NikZorah Admin.';
  if (status === 403) return 'Admin permission required to upload product media.';
  if (status === 413) return 'File is larger than the allowed upload limit.';
  if (status === 415) return 'Unsupported or invalid image/video file format.';
  return `Upload failed (HTTP ${status}).`;
}

function validateNormalizedUploadData(
  parsed: ParsedBackendUploadPayload,
  status: number
): NormalizedBackendMediaData & { deduplicated: boolean } {
  if (status < 200 || status >= 300 || parsed.success === false || parsed.ok === false) {
    throw new Error(extractBackendErrorMessage(parsed, status));
  }

  const d = parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed;
  const resolvedUrl = d.url || d.originalUrl || parsed.url || parsed.originalUrl || '';
  const resolvedHash = d.hash || parsed.hash || '';
  const resolvedMime = d.mimeType || parsed.mimeType || '';
  const resolvedThumb = d.thumbUrl || parsed.thumbUrl || resolvedUrl;

  if (!resolvedUrl || !resolvedHash) {
    throw new Error('Server upload response was missing required stored file URL or hash.');
  }

  return {
    fileName: d.fileName || parsed.fileName || 'upload',
    url: resolvedUrl,
    originalUrl: resolvedUrl,
    thumbUrl: resolvedThumb,
    storageKey: d.storageKey || parsed.storageKey || '',
    hash: resolvedHash,
    kind: (d.kind || parsed.kind || 'image') as 'image' | 'video',
    mimeType: resolvedMime,
    size: Number(d.size ?? d.sizeBytes ?? parsed.size ?? parsed.sizeBytes ?? 0),
    sizeBytes: Number(d.sizeBytes ?? d.size ?? parsed.sizeBytes ?? parsed.size ?? 0),
    thumbSizeBytes: d.thumbSizeBytes ?? parsed.thumbSizeBytes,
    thumbnailStatus: d.thumbnailStatus ?? parsed.thumbnailStatus,
    uploadedAt: d.uploadedAt ?? parsed.uploadedAt,
    deduplicated: Boolean(parsed.deduplicated || parsed.reused),
  };
}

async function getFreshAuthToken(forceRefresh = false): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Authentication required. Please sign in as NikZorah Admin.');
  }
  return currentUser.getIdToken(forceRefresh);
}

function sendXhrFormData(
  endpoint: string,
  formData: FormData,
  idToken: string,
  options: {
    timeoutMs: number;
    signal?: AbortSignal;
    attempt?: number;
    payloadSummary?: {
      fileName?: string;
      mimeType?: string;
      sizeBytes?: number;
      kind?: string;
    };
    onXhrProgress?: (loaded: number, total: number) => void;
    onXhrBytesSent?: () => void;
  }
): Promise<{ status: number; contentType: string | null; rawText: string }> {
  return new Promise((resolve, reject) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      reject(new Error('You are currently offline. Check your connection and retry.'));
      return;
    }

    if (options.signal?.aborted) {
      reject(new UploadCancelledError());
      return;
    }

    const startedAt = performance.now();
    const requestHeaders: Record<string, string> = {
      Authorization: `Bearer ${idToken}`,
      Accept: 'application/json',
      'X-Upload-Diag': 'nikzorah-xhr-v1',
    };

    const xhr = new XMLHttpRequest();
    let stallTimer: number | null = null;
    let finished = false;

    const clearStallTimer = () => {
      if (stallTimer !== null) {
        window.clearTimeout(stallTimer);
        stallTimer = null;
      }
    };

    const recordDiagnostic = (status: number, statusText: string, contentType: string, rawText: string) => {
      const rawResponseHeaders =
        typeof xhr.getAllResponseHeaders === 'function' ? xhr.getAllResponseHeaders() : '';
      logUploadDiagnostic({
        transport: 'xhr',
        method: 'POST',
        url: endpoint,
        attempt: options.attempt || 1,
        requestHeaders,
        payloadSummary: options.payloadSummary,
        durationMs: performance.now() - startedAt,
        httpStatus: status,
        statusText,
        responseHeaders: parseRawXhrResponseHeaders(rawResponseHeaders),
        rawResponseHeaders,
        contentType,
        rawResponseSnippet: rawText,
      });
    };

    const bumpStallWatchdog = () => {
      clearStallTimer();
      stallTimer = window.setTimeout(() => {
        if (!finished) {
          xhr.abort();
          recordDiagnostic(0, 'StallTimeout', '', 'XHR stalled with no upload progress.');
          reject(new Error('Upload stalled with no data progress. Please check your connection and retry.'));
        }
      }, 60_000);
    };

    const onAbortSignal = () => {
      if (!finished) {
        finished = true;
        clearStallTimer();
        xhr.abort();
        reject(new UploadCancelledError('Upload cancelled by user.'));
      }
    };

    options.signal?.addEventListener('abort', onAbortSignal, { once: true });

    xhr.upload.onprogress = (ev: ProgressEvent) => {
      if (finished) return;
      bumpStallWatchdog();
      if (ev.lengthComputable && ev.total > 0) {
        options.onXhrProgress?.(ev.loaded, ev.total);
      }
    };

    xhr.upload.onload = () => {
      if (finished) return;
      clearStallTimer();
      options.onXhrBytesSent?.();
    };

    xhr.onerror = () => {
      if (finished) return;
      finished = true;
      clearStallTimer();
      options.signal?.removeEventListener('abort', onAbortSignal);
      recordDiagnostic(xhr.status || 0, xhr.statusText || 'NetworkError', '', xhr.responseText || '');
      const offlineMsg =
        typeof navigator !== 'undefined' && navigator.onLine === false
          ? 'Network disconnected during upload.'
          : 'Could not reach upload server. Please check your connection and retry.';
      reject(new Error(offlineMsg));
    };

    xhr.ontimeout = () => {
      if (finished) return;
      finished = true;
      clearStallTimer();
      options.signal?.removeEventListener('abort', onAbortSignal);
      recordDiagnostic(0, 'Timeout', '', xhr.responseText || 'XHR timeout reached.');
      reject(new Error('Upload timed out before completion. Please try again.'));
    };

    xhr.onabort = () => {
      if (finished) return;
      finished = true;
      clearStallTimer();
      options.signal?.removeEventListener('abort', onAbortSignal);
      reject(new UploadCancelledError());
    };

    xhr.onload = () => {
      if (finished) return;
      finished = true;
      clearStallTimer();
      options.signal?.removeEventListener('abort', onAbortSignal);
      const contentType = xhr.getResponseHeader('content-type') || '';
      const rawText = xhr.responseText || '';
      recordDiagnostic(xhr.status, xhr.statusText || '', contentType, rawText);
      resolve({
        status: xhr.status,
        contentType: contentType || null,
        rawText,
      });
    };

    void getAppCheckHeaders()
      .catch(() => ({} as Record<string, string>))
      .then((acHeaders) => {
        if (finished || options.signal?.aborted) return;
        for (const [k, v] of Object.entries(acHeaders)) {
          if (v && !requestHeaders[k]) requestHeaders[k] = v;
        }
        xhr.open('POST', endpoint, true);
        for (const [k, v] of Object.entries(requestHeaders)) {
          xhr.setRequestHeader(k, v);
        }
        xhr.timeout = options.timeoutMs;
        bumpStallWatchdog();
        xhr.send(formData);
      });
  });
}

function isVercelHostedOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]') return false;
  return host.endsWith('.vercel.app') || host.endsWith('.vercel.sh') || !host.endsWith('.run.app');
}

async function renderWebpVariant(
  decoded: {
    width: number;
    height: number;
    drawTo: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  },
  sourceFile: File,
  maxSide: number,
  initialQuality: number,
  maxBytes: number,
  variantName: UploadVariantName
): Promise<File> {
  const cleanBase = sourceFile.name.replace(/\.[^.]+$/, '') || 'image';
  const scale = Math.min(1, maxSide / Math.max(decoded.width, decoded.height));
  const targetW = Math.max(1, Math.round(decoded.width * scale));
  const targetH = Math.max(1, Math.round(decoded.height * scale));
  const qualities = [initialQuality, Math.max(0.7, initialQuality - 0.06), 0.66];

  for (let i = 0; i < qualities.length; i++) {
    const dimFactor = i === qualities.length - 1 && targetW > 640 ? 0.85 : 1;
    const w = Math.max(1, Math.round(targetW * dimFactor));
    const h = Math.max(1, Math.round(targetH * dimFactor));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) break;
    ctx.clearRect(0, 0, w, h);
    decoded.drawTo(ctx, w, h);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/webp', qualities[i])
    );
    if (!blob || blob.size === 0) break;

    // Prevent bloat: if source already is an ultra-compact WebP/AVIF at <= target dimension & smaller bytes, keep source
    if (
      scale === 1 &&
      (sourceFile.type === 'image/webp' || sourceFile.type === 'image/avif') &&
      blob.size >= sourceFile.size &&
      sourceFile.size <= maxBytes
    ) {
      return sourceFile;
    }

    if (blob.size <= maxBytes || i === qualities.length - 1) {
      return new File([blob], `${cleanBase}_${variantName}.webp`, { type: 'image/webp' });
    }
  }
  return sourceFile;
}

interface PreparedImageVariants {
  isPassthrough: boolean;
  passthruReason?: 'svg' | 'animated-gif';
  width: number;
  height: number;
  originalSizeBytes: number;
  localThumbUrl: string;
  visionDataUrl: string;
  thumbFile: File;
  cardFile: File;
  largeFile: File;
  masterFile: File;
}

async function prepareCompressedImageVariants(
  file: File,
  onCompressionProgress?: (pct: number) => void
): Promise<PreparedImageVariants> {
  onCompressionProgress?.(8);
  const mime = (file.type || '').toLowerCase();
  const ext = file.name.split('.').pop()?.toLowerCase() || '';

  // 1. SVG vector handling — never raster-compress; sanitize executable tags instead
  if (mime === 'image/svg+xml' || ext === 'svg') {
    const rawSvg = await file.text();
    const cleanedSvg = sanitizeSvgText(rawSvg);
    if (!cleanedSvg) {
      throw new Error(`SVG "${file.name}" is malformed or contains unsupported markup.`);
    }
    const cleanFile = new File(
      [cleanedSvg],
      file.name.toLowerCase().endsWith('.svg') ? file.name : `${file.name}.svg`,
      { type: 'image/svg+xml' }
    );
    onCompressionProgress?.(100);
    return {
      isPassthrough: true,
      passthruReason: 'svg',
      width: 800,
      height: 800,
      originalSizeBytes: file.size,
      localThumbUrl: URL.createObjectURL(cleanFile),
      visionDataUrl: '',
      thumbFile: cleanFile,
      cardFile: cleanFile,
      largeFile: cleanFile,
      masterFile: cleanFile,
    };
  }

  // 2. GIF handling — preserve animated GIF untouched; compress single-frame GIF cleanly
  if (mime === 'image/gif' || ext === 'gif') {
    const headBytes = new Uint8Array(await file.arrayBuffer());
    if (detectAnimatedGifBytes(headBytes)) {
      if (file.size > SERVERLESS_SAFE_IMAGE_BYTES && isVercelHostedOrigin()) {
        throw new Error(
          `Animated GIF "${file.name}" (${(file.size / (1024 * 1024)).toFixed(1)} MB) exceeds serverless limit (3.6 MB).`
        );
      }
      const dims = await decodeOrientationAwareSource(file)
        .then((d) => {
          const out = { width: d.width, height: d.height };
          d.cleanup();
          return out;
        })
        .catch(() => ({ width: 800, height: 800 }));
      onCompressionProgress?.(100);
      return {
        isPassthrough: true,
        passthruReason: 'animated-gif',
        width: dims.width,
        height: dims.height,
        originalSizeBytes: file.size,
        localThumbUrl: URL.createObjectURL(file),
        visionDataUrl: '',
        thumbFile: file,
        cardFile: file,
        largeFile: file,
        masterFile: file,
      };
    }
  }

  // 3. Static raster image — EXIF-oriented decode + WebP multi-variant compression
  onCompressionProgress?.(22);
  const decoded = await decodeOrientationAwareSource(file);
  try {
    const w0 = decoded.width;
    const h0 = decoded.height;
    const maxDim = Math.max(w0, h0);

    // Vision + instant local preview
    const vScale = Math.min(1, 960 / maxDim);
    const vCanvas = document.createElement('canvas');
    vCanvas.width = Math.max(1, Math.round(w0 * vScale));
    vCanvas.height = Math.max(1, Math.round(h0 * vScale));
    const vCtx = vCanvas.getContext('2d');
    let visionDataUrl = '';
    if (vCtx) {
      decoded.drawTo(vCtx, vCanvas.width, vCanvas.height);
      visionDataUrl = vCanvas.toDataURL('image/jpeg', 0.84);
    }
    onCompressionProgress?.(40);

    const thumbFile = await renderWebpVariant(decoded, file, 300, 0.78, 120 * 1024, 'thumb');
    const localThumbUrl = URL.createObjectURL(thumbFile);
    onCompressionProgress?.(58);

    const cardFile = await renderWebpVariant(decoded, file, 600, 0.82, 450 * 1024, 'card');
    onCompressionProgress?.(76);

    const largeFile = await renderWebpVariant(
      decoded,
      file,
      1200,
      0.83,
      Math.min(1.4 * 1024 * 1024, SERVERLESS_SAFE_IMAGE_BYTES),
      'large'
    );
    onCompressionProgress?.(90);

    const masterFile =
      maxDim > 1200
        ? await renderWebpVariant(
            decoded,
            file,
            2048,
            0.84,
            Math.min(CLIENT_TARGET_IMAGE_BYTES, SERVERLESS_SAFE_IMAGE_BYTES),
            'master'
          )
        : largeFile;

    onCompressionProgress?.(100);
    return {
      isPassthrough: false,
      width: w0,
      height: h0,
      originalSizeBytes: file.size,
      localThumbUrl,
      visionDataUrl,
      thumbFile,
      cardFile,
      largeFile,
      masterFile,
    };
  } finally {
    decoded.cleanup();
  }
}

async function optimizeImageUnderBytes(
  file: File,
  targetBytes = CLIENT_TARGET_IMAGE_BYTES
): Promise<File> {
  if (file.size <= CLIENT_FAST_IMAGE_THRESHOLD_BYTES && file.type === 'image/webp') {
    return file;
  }
  let decoded: Awaited<ReturnType<typeof decodeOrientationAwareSource>> | null = null;
  try {
    decoded = await decodeOrientationAwareSource(file);
    return await renderWebpVariant(decoded, file, 2048, 0.84, targetBytes, 'master');
  } catch {
    return file;
  } finally {
    decoded?.cleanup();
  }
}

async function tryCheckDuplicateMedia(
  sha256: string,
  token: string,
  signal?: AbortSignal
): Promise<(NormalizedBackendMediaData & { deduplicated: boolean }) | null> {
  if (!/^[a-f0-9]{64}$/i.test(sha256)) return null;
  try {
    const res = await apiFetch('/api/media/check-duplicate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ sha256: sha256.toLowerCase() }),
      signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      exists?: boolean;
      media?: Partial<NormalizedBackendMediaData> & {
        originalUrl?: string;
        thumbUrl?: string;
        createdAt?: string;
      };
    };
    if (!json?.exists || !json.media) return null;
    const m = json.media;
    const resolvedUrl = m.originalUrl || m.url || '';
    const resolvedHash = m.hash || sha256.toLowerCase();
    if (!resolvedUrl) return null;
    return {
      fileName: m.fileName || 'existing-media',
      url: resolvedUrl,
      originalUrl: resolvedUrl,
      thumbUrl: m.thumbUrl || resolvedUrl,
      storageKey: m.storageKey || '',
      hash: resolvedHash,
      kind: (m.kind || 'image') as 'image' | 'video',
      mimeType: m.mimeType || 'image/webp',
      size: Number(m.sizeBytes ?? m.size ?? 0),
      sizeBytes: Number(m.sizeBytes ?? m.size ?? 0),
      thumbSizeBytes: m.thumbSizeBytes,
      thumbnailStatus: m.thumbnailStatus,
      uploadedAt: m.createdAt || m.uploadedAt,
      deduplicated: true,
    };
  } catch {
    return null;
  }
}

async function uploadSingleRequestWithAuthRetry(
  file: File,
  kind: 'image' | 'video',
  options: {
    role?: ProductImageRole;
    variant?: UploadVariantName;
    skipRecompress?: boolean;
    signal?: AbortSignal;
    onProgress?: (transferred: number, total: number, pct: number, speedBytesPerSec: number) => void;
    onStageChange?: (stage: 'uploading' | 'processing') => void;
  }
): Promise<NormalizedBackendMediaData & { deduplicated: boolean }> {
  let uploadCandidate = file;
  if (!options.skipRecompress && kind === 'image' && file.size > CLIENT_FAST_IMAGE_THRESHOLD_BYTES) {
    uploadCandidate = await optimizeImageUnderBytes(file, CLIENT_TARGET_IMAGE_BYTES);
    if (uploadCandidate.size > SERVERLESS_SAFE_IMAGE_BYTES) {
      uploadCandidate = await optimizeImageUnderBytes(uploadCandidate, SERVERLESS_SAFE_IMAGE_BYTES);
    }
  }

  const buildForm = (targetFile: File) => {
    const fd = new FormData();
    fd.append('kind', kind);
    if (options.role) fd.append('role', options.role);
    if (options.variant) fd.append('variant', options.variant);
    fd.append('file', targetFile, targetFile.name);
    return fd;
  };

  let lastLoaded = 0;
  let lastTick = performance.now();
  let smoothedSpeed = 0;

  const attemptUpload = async (token: string, attempt: number, targetFile: File) => {
    lastLoaded = 0;
    lastTick = performance.now();
    options.onStageChange?.('uploading');

    return sendXhrFormData('/api/media/upload', buildForm(targetFile), token, {
      timeoutMs: kind === 'video' ? 10 * 60 * 1000 : 120 * 1000,
      signal: options.signal,
      attempt,
      payloadSummary: {
        fileName: targetFile.name,
        mimeType: targetFile.type || 'application/octet-stream',
        sizeBytes: targetFile.size,
        kind,
      },
      onXhrProgress: (loaded, total) => {
        const clampedTotal = total > 0 ? total : targetFile.size;
        const clampedLoaded = Math.min(targetFile.size, Math.round((loaded / clampedTotal) * targetFile.size));
        const now = performance.now();
        const dtSec = Math.max(0.05, (now - lastTick) / 1000);
        const instantSpeed = Math.max(0, (clampedLoaded - lastLoaded) / dtSec);
        smoothedSpeed = smoothedSpeed > 0 ? smoothedSpeed * 0.6 + instantSpeed * 0.4 : instantSpeed;
        lastLoaded = clampedLoaded;
        lastTick = now;
        const pct = targetFile.size > 0 ? Math.min(100, Math.round((clampedLoaded / targetFile.size) * 100)) : 0;
        options.onProgress?.(clampedLoaded, targetFile.size, pct, smoothedSpeed);
      },
      onXhrBytesSent: () => {
        options.onProgress?.(targetFile.size, targetFile.size, 100, smoothedSpeed);
        options.onStageChange?.('processing');
      },
    });
  };

  let attempt = 1;
  let token = await getFreshAuthToken(false);

  const candidateHash = await computeFileSha256(uploadCandidate);
  const existingDup = await tryCheckDuplicateMedia(candidateHash, token, options.signal);
  if (existingDup) {
    const resolvedBytes = existingDup.sizeBytes || uploadCandidate.size;
    options.onProgress?.(resolvedBytes, resolvedBytes, 100, 0);
    return existingDup;
  }

  let res = await attemptUpload(token, attempt, uploadCandidate);

  if (res.status === 401) {
    const firstCheck = parseUploadHttpResponse(res.status, res.contentType, res.rawText);
    const code =
      firstCheck.parsed.errorCode ||
      firstCheck.parsed.code ||
      (typeof firstCheck.parsed.error === 'object' ? firstCheck.parsed.error.code : '');
    if (!code || code === 'AUTH_INVALID_OR_EXPIRED' || code === 'AUTH_REQUIRED') {
      attempt += 1;
      token = await getFreshAuthToken(true);
      res = await attemptUpload(token, attempt, uploadCandidate);
    }
  }

  // Automatic fallback if a reverse proxy / serverless gateway rejects an oversized image with HTTP 413
  if (res.status === 413 && kind === 'image' && uploadCandidate.size > SERVERLESS_SAFE_IMAGE_BYTES) {
    const compressed = await optimizeImageUnderBytes(uploadCandidate, SERVERLESS_SAFE_IMAGE_BYTES);
    if (compressed.size < uploadCandidate.size) {
      attempt += 1;
      uploadCandidate = compressed;
      res = await attemptUpload(token, attempt, uploadCandidate);
    }
  }

  const { parsed, parseError } = parseUploadHttpResponse(res.status, res.contentType, res.rawText);
  if (parseError) {
    throw new Error(parseError);
  }
  return validateNormalizedUploadData(parsed, res.status);
}

async function uploadChunkedWithAuthRetry(
  file: File,
  kind: 'image' | 'video',
  options: {
    signal?: AbortSignal;
    onProgress?: (transferred: number, total: number, pct: number, speedBytesPerSec: number) => void;
    onStageChange?: (stage: 'uploading' | 'processing') => void;
  }
): Promise<NormalizedBackendMediaData & { deduplicated: boolean }> {
  const effectiveChunkSize = isVercelHostedOrigin() ? 3 * 1024 * 1024 : CHUNK_SIZE_BYTES;
  const totalChunks = Math.max(1, Math.ceil(file.size / effectiveChunkSize));
  const uploadId = `chk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

  let token = await getFreshAuthToken(false);
  const startedAt = performance.now();
  options.onStageChange?.('uploading');

  const cleanupRemoteChunks = () => {
    void apiFetch(`/api/media/upload-chunk/${encodeURIComponent(uploadId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
      keepalive: true,
    }).catch(() => {});
  };

  try {
    for (let idx = 0; idx < totalChunks; idx++) {
      if (options.signal?.aborted) {
        cleanupRemoteChunks();
        throw new UploadCancelledError('Upload cancelled by user.');
      }

      const start = idx * effectiveChunkSize;
      const end = Math.min(file.size, start + effectiveChunkSize);
      const blob = file.slice(start, end);

      const makeChunkForm = () => {
        const fd = new FormData();
        fd.append('uploadId', uploadId);
        fd.append('chunkIndex', String(idx));
        fd.append('totalChunks', String(totalChunks));
        fd.append('fileName', file.name);
        fd.append('mimeType', file.type || (kind === 'video' ? 'video/mp4' : 'image/jpeg'));
        fd.append('chunk', blob, file.name);
        return fd;
      };

      const sendOneChunk = (authTok: string, attempt = 1) =>
        sendXhrFormData('/api/media/upload-chunk', makeChunkForm(), authTok, {
          timeoutMs: 120 * 1000,
          signal: options.signal,
          attempt,
          payloadSummary: {
            fileName: `${file.name} (chunk ${idx + 1}/${totalChunks})`,
            mimeType: file.type || (kind === 'video' ? 'video/mp4' : 'image/jpeg'),
            sizeBytes: blob.size,
            kind,
          },
          onXhrProgress: (chunkLoaded, chunkTotal) => {
            const fraction = chunkTotal > 0 ? chunkLoaded / chunkTotal : 0;
            const globalLoaded = Math.min(file.size, Math.round(start + blob.size * fraction));
            const elapsedSec = Math.max(0.05, (performance.now() - startedAt) / 1000);
            const speed = globalLoaded / elapsedSec;
            const pct = Math.min(100, Math.round((globalLoaded / file.size) * 100));
            options.onProgress?.(globalLoaded, file.size, pct, speed);
          },
          onXhrBytesSent: () => {
            if (idx === totalChunks - 1) {
              options.onProgress?.(file.size, file.size, 100, file.size / Math.max(0.05, (performance.now() - startedAt) / 1000));
              options.onStageChange?.('processing');
            }
          },
        });

      let res = await sendOneChunk(token, 1);
      if (res.status === 401) {
        token = await getFreshAuthToken(true);
        res = await sendOneChunk(token, 2);
      }

      const { parsed, parseError } = parseUploadHttpResponse(res.status, res.contentType, res.rawText);
      if (parseError) {
        throw new Error(parseError);
      }
      if (res.status < 200 || res.status >= 300 || parsed.success === false || parsed.ok === false) {
        throw new Error(extractBackendErrorMessage(parsed, res.status));
      }

      if (idx === totalChunks - 1) {
        return validateNormalizedUploadData(parsed, res.status);
      }
    }

    throw new Error('Chunked upload finished unexpectedly without server confirmation.');
  } catch (err) {
    if (err instanceof UploadCancelledError) {
      cleanupRemoteChunks();
    }
    throw err;
  }
}

async function uploadMediaAdaptive(
  file: File,
  kind: 'image' | 'video',
  options: {
    role?: ProductImageRole;
    variant?: UploadVariantName;
    skipRecompress?: boolean;
    signal?: AbortSignal;
    onProgress?: (transferred: number, total: number, pct: number, speedBytesPerSec: number) => void;
    onStageChange?: (stage: 'uploading' | 'processing') => void;
  }
): Promise<NormalizedBackendMediaData & { deduplicated: boolean }> {
  const onServerless = isVercelHostedOrigin();
  if (kind === 'video' && onServerless && file.size > VERCEL_SERVERLESS_BODY_CAP_BYTES) {
    throw new Error(
      `Video "${file.name}" (${(file.size / (1024 * 1024)).toFixed(1)} MB) exceeds the 4.2 MB serverless upload limit on Vercel. Compress or trim the video under 4 MB before uploading.`
    );
  }
  if (!onServerless && file.size > CHUNK_THRESHOLD_BYTES) {
    try {
      const token = await getFreshAuthToken(false);
      const sha = await computeFileSha256(file);
      const existingDup = await tryCheckDuplicateMedia(sha, token, options.signal);
      if (existingDup) {
        const resolvedBytes = existingDup.sizeBytes || file.size;
        options.onProgress?.(resolvedBytes, resolvedBytes, 100, 0);
        return existingDup;
      }
    } catch {
      // Proceed with chunked upload if pre-check fails
    }
    return uploadChunkedWithAuthRetry(file, kind, options);
  }
  return uploadSingleRequestWithAuthRetry(file, kind, options);
}

export interface UploadedImageResult {
  originalUrl: string;
  largeUrl: string;
  cardUrl: string;
  thumbUrl: string;
  visionDataUrl: string;
  hash: string;
  deduplicated?: boolean;
  width: number;
  height: number;
  sizeBytes: number;
  largeSizeBytes: number;
  cardSizeBytes: number;
  thumbSizeBytes: number;
  originalSizeBytes: number;
  optimizedSizeBytes: number;
  savedPercent: number;
  uploadMs: number;
  mimeType: string;
  metadata: ProductMediaMetadataItem;
}

export async function processAndUploadProductImage(
  file: File,
  options: {
    id: string;
    role?: ProductImageRole;
    actorUid?: string;
    signal?: AbortSignal;
    onProgress?: (bytesTransferred: number, totalBytes: number, pct: number, speedBytesPerSec: number) => void;
    onCompressionProgress?: (pct: number) => void;
    onStageChange?: (stage: 'compressing' | 'uploading' | 'processing') => void;
    onThumbReady?: (localThumbUrl: string, visionDataUrl: string) => void;
  }
): Promise<UploadedImageResult> {
  const startedAt = performance.now();
  const uploadedSiblingUrls: string[] = [];

  try {
    options.onStageChange?.('compressing');
    const prepared = await prepareCompressedImageVariants(file, (pct) => {
      options.onCompressionProgress?.(pct);
    });

    if (prepared.localThumbUrl) {
      options.onThumbReady?.(prepared.localThumbUrl, prepared.visionDataUrl);
    }

    if (options.signal?.aborted) {
      throw new UploadCancelledError('Upload cancelled by user.');
    }

    options.onStageChange?.('uploading');

    if (prepared.isPassthrough) {
      const uploaded = await uploadMediaAdaptive(prepared.masterFile, 'image', {
        role: options.role,
        variant: 'master',
        skipRecompress: true,
        signal: options.signal,
        onProgress: options.onProgress,
        onStageChange: (st) => options.onStageChange?.(st),
      });
      uploadedSiblingUrls.push(uploaded.originalUrl);

      const uploadMs = Math.round(performance.now() - startedAt);
      const finalBytes = uploaded.sizeBytes || prepared.masterFile.size;
      const savedPercent =
        prepared.originalSizeBytes > 0
          ? Math.max(0, Math.round(((prepared.originalSizeBytes - finalBytes) / prepared.originalSizeBytes) * 100))
          : 0;

      void recordPerformanceMetric({
        metricType: 'image_upload',
        fileType: uploaded.mimeType || file.type || 'image/webp',
        bytesOriginal: prepared.originalSizeBytes,
        bytesOptimized: finalBytes,
        durationMs: uploadMs,
        cacheHit: Boolean(uploaded.deduplicated),
        success: true,
        actorUid: options.actorUid,
      });

      return {
        originalUrl: uploaded.originalUrl,
        largeUrl: uploaded.originalUrl,
        cardUrl: uploaded.originalUrl,
        thumbUrl: uploaded.thumbUrl || uploaded.originalUrl,
        visionDataUrl: prepared.visionDataUrl,
        hash: uploaded.hash,
        deduplicated: Boolean(uploaded.deduplicated),
        width: prepared.width,
        height: prepared.height,
        sizeBytes: finalBytes,
        largeSizeBytes: finalBytes,
        cardSizeBytes: finalBytes,
        thumbSizeBytes: finalBytes,
        originalSizeBytes: prepared.originalSizeBytes,
        optimizedSizeBytes: finalBytes,
        savedPercent,
        uploadMs,
        mimeType: uploaded.mimeType || prepared.masterFile.type || 'image/webp',
        metadata: {
          id: options.id,
          kind: 'image',
          originalUrl: uploaded.originalUrl,
          largeUrl: uploaded.originalUrl,
          cardUrl: uploaded.originalUrl,
          thumbUrl: uploaded.thumbUrl || uploaded.originalUrl,
          hash: uploaded.hash,
          width: prepared.width || undefined,
          height: prepared.height || undefined,
          sizeBytes: finalBytes,
          largeSizeBytes: finalBytes,
          cardSizeBytes: finalBytes,
          thumbSizeBytes: finalBytes,
          originalSizeBytes: prepared.originalSizeBytes,
          optimizedSizeBytes: finalBytes,
          savedPercent,
          uploadMs,
          mimeType: uploaded.mimeType || prepared.masterFile.type,
          role: options.role || 'Other Images',
        },
      };
    }

    // Upload responsive variants; reuse large as master when source max dimension <= 1200px
    const needDistinctMaster = prepared.masterFile !== prepared.largeFile;
    const totalUploadBytes =
      prepared.thumbFile.size +
      prepared.cardFile.size +
      prepared.largeFile.size +
      (needDistinctMaster ? prepared.masterFile.size : 0);

    const variantTransferred: Record<UploadVariantName, number> = {
      thumb: 0,
      card: 0,
      large: 0,
      master: 0,
    };

    const reportCombinedProgress = (
      variant: UploadVariantName,
      loaded: number,
      speedBytesPerSec: number
    ) => {
      variantTransferred[variant] = loaded;
      const sumLoaded = Math.min(
        totalUploadBytes,
        variantTransferred.thumb +
          variantTransferred.card +
          variantTransferred.large +
          variantTransferred.master
      );
      const pct = totalUploadBytes > 0 ? Math.min(100, Math.round((sumLoaded / totalUploadBytes) * 100)) : 0;
      options.onProgress?.(sumLoaded, totalUploadBytes, pct, speedBytesPerSec);
    };

    const uploadVariant = async (variant: UploadVariantName, target: File) => {
      const res = await uploadMediaAdaptive(target, 'image', {
        role: options.role,
        variant,
        skipRecompress: true,
        signal: options.signal,
        onProgress: (loaded, _t, _p, spd) => reportCombinedProgress(variant, loaded, spd),
      });
      uploadedSiblingUrls.push(res.originalUrl);
      return res;
    };

    const [thumbUp, cardUp, largeUp] = await Promise.all([
      uploadVariant('thumb', prepared.thumbFile),
      uploadVariant('card', prepared.cardFile),
      uploadVariant('large', prepared.largeFile),
    ]);

    const masterUp = needDistinctMaster
      ? await uploadVariant('master', prepared.masterFile)
      : largeUp;

    options.onStageChange?.('processing');

    const uploadMs = Math.round(performance.now() - startedAt);
    const optimizedMasterBytes = masterUp.sizeBytes || prepared.masterFile.size;
    const cardBytes = cardUp.sizeBytes || prepared.cardFile.size;
    const largeBytes = largeUp.sizeBytes || prepared.largeFile.size;
    const thumbBytes = thumbUp.sizeBytes || prepared.thumbFile.size;
    const savedPercent =
      prepared.originalSizeBytes > 0
        ? Math.max(
            0,
            Math.round(((prepared.originalSizeBytes - optimizedMasterBytes) / prepared.originalSizeBytes) * 100)
          )
        : 0;

    void recordPerformanceMetric({
      metricType: 'image_upload',
      fileType: masterUp.mimeType || 'image/webp',
      bytesOriginal: prepared.originalSizeBytes,
      bytesOptimized: optimizedMasterBytes,
      durationMs: uploadMs,
      cacheHit: Boolean(masterUp.deduplicated),
      success: true,
      actorUid: options.actorUid,
    });

    return {
      originalUrl: masterUp.originalUrl,
      largeUrl: largeUp.originalUrl,
      cardUrl: cardUp.originalUrl,
      thumbUrl: thumbUp.originalUrl,
      visionDataUrl: prepared.visionDataUrl,
      hash: masterUp.hash,
      deduplicated: Boolean(masterUp.deduplicated),
      width: prepared.width,
      height: prepared.height,
      sizeBytes: optimizedMasterBytes,
      largeSizeBytes: largeBytes,
      cardSizeBytes: cardBytes,
      thumbSizeBytes: thumbBytes,
      originalSizeBytes: prepared.originalSizeBytes,
      optimizedSizeBytes: optimizedMasterBytes,
      savedPercent,
      uploadMs,
      mimeType: masterUp.mimeType || 'image/webp',
      metadata: {
        id: options.id,
        kind: 'image',
        originalUrl: masterUp.originalUrl,
        largeUrl: largeUp.originalUrl,
        cardUrl: cardUp.originalUrl,
        thumbUrl: thumbUp.originalUrl,
        hash: masterUp.hash,
        width: prepared.width || undefined,
        height: prepared.height || undefined,
        sizeBytes: optimizedMasterBytes,
        largeSizeBytes: largeBytes,
        cardSizeBytes: cardBytes,
        thumbSizeBytes: thumbBytes,
        originalSizeBytes: prepared.originalSizeBytes,
        optimizedSizeBytes: optimizedMasterBytes,
        savedPercent,
        uploadMs,
        mimeType: masterUp.mimeType || 'image/webp',
        role: options.role || 'Other Images',
      },
    };
  } catch (err) {
    if (uploadedSiblingUrls.length > 0) {
      void cleanupOrphanedProductMedia(auth.currentUser, uploadedSiblingUrls);
    }
    const uploadMs = Math.round(performance.now() - startedAt);
    const msg = err instanceof Error ? err.message : 'Image upload failed.';
    if (!(err instanceof UploadCancelledError)) {
      void recordPerformanceMetric({
        metricType: 'image_upload',
        fileType: file.type || 'image/unknown',
        bytesOriginal: file.size,
        durationMs: uploadMs,
        success: false,
        errorCode: 'IMAGE_UPLOAD_FAILED',
        errorMessage: msg,
        actorUid: options.actorUid,
      });
    }
    throw err;
  }
}

export interface UploadedVideoResult {
  originalUrl: string;
  thumbUrl: string;
  keyframes: string[];
  videoDataUrl?: string;
  hash: string;
  deduplicated?: boolean;
  sizeBytes: number;
  uploadMs: number;
  mimeType: string;
  metadata: ProductMediaMetadataItem;
}

async function extractVideoKeyframes(file: File): Promise<string[]> {
  const keyframes: string[] = [];
  const objectUrl = URL.createObjectURL(file);

  try {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.src = objectUrl;

    await new Promise<void>((resolve) => {
      const timeout = window.setTimeout(() => resolve(), 3500);
      video.onloadeddata = () => {
        window.clearTimeout(timeout);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timeout);
        resolve();
      };
    });

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
    const sampleRatios = [0.15, 0.5, 0.85];

    for (let idx = 0; idx < sampleRatios.length; idx++) {
      const ratio = sampleRatios[idx];
      const targetTime = Math.min(Math.max(0.05, duration * ratio), Math.max(0.1, duration - 0.1));
      await new Promise<void>((resolve) => {
        const t = window.setTimeout(() => resolve(), 1800);
        video.onseeked = () => {
          window.clearTimeout(t);
          try {
            const scale = Math.min(1, 720 / Math.max(1, video.videoWidth, video.videoHeight));
            const w = Math.max(1, Math.round((video.videoWidth || 480) * scale));
            const h = Math.max(1, Math.round((video.videoHeight || 640) * scale));
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (ctx && video.videoWidth > 0) {
              ctx.drawImage(video, 0, 0, w, h);
              keyframes.push(canvas.toDataURL('image/jpeg', 0.8));
            }
          } catch {
            // Ignore frame decode edge cases
          }
          resolve();
        };
        try {
          video.currentTime = targetTime;
        } catch {
          window.clearTimeout(t);
          resolve();
        }
      });
    }
  } catch {
    // Best-effort keyframe extraction
  } finally {
    URL.revokeObjectURL(objectUrl);
  }

  return keyframes;
}

export async function processAndUploadProductVideo(
  file: File,
  options: {
    id: string;
    actorUid?: string;
    signal?: AbortSignal;
    onProgress?: (bytesTransferred: number, totalBytes: number, pct: number, speedBytesPerSec: number) => void;
    onStageChange?: (stage: 'uploading' | 'processing') => void;
    onKeyframesExtracted?: (keyframes: string[]) => void;
  }
): Promise<UploadedVideoResult> {
  const startedAt = performance.now();

  try {
    const keyframesPromise = extractVideoKeyframes(file)
      .then((frames) => {
        options.onKeyframesExtracted?.(frames);
        return frames;
      })
      .catch(() => [] as string[]);

    const [uploaded, keyframes] = await Promise.all([
      uploadMediaAdaptive(file, 'video', {
        signal: options.signal,
        onProgress: options.onProgress,
        onStageChange: options.onStageChange,
      }),
      keyframesPromise,
    ]);

    let videoDataUrl: string | undefined;
    if (
      !options.signal?.aborted &&
      file.size <= MAX_VISION_VIDEO_INLINE_BYTES &&
      ALLOWED_VIDEO_MIME.has((uploaded.mimeType || file.type || '').toLowerCase())
    ) {
      videoDataUrl = await new Promise<string | undefined>((resolve) => {
        const reader = new FileReader();
        reader.onerror = () => resolve(undefined);
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : undefined);
        reader.readAsDataURL(file);
      });
    }

    const uploadMs = Math.round(performance.now() - startedAt);
    const thumbUrl = uploaded.thumbUrl || '';

    void recordPerformanceMetric({
      metricType: 'video_upload',
      fileType: uploaded.mimeType || file.type || 'video/mp4',
      bytesOriginal: uploaded.sizeBytes || file.size,
      bytesOptimized: uploaded.thumbSizeBytes || 0,
      durationMs: uploadMs,
      cacheHit: Boolean(uploaded.deduplicated),
      success: true,
      actorUid: options.actorUid,
    });

    return {
      originalUrl: uploaded.originalUrl,
      thumbUrl,
      keyframes,
      videoDataUrl,
      hash: uploaded.hash,
      deduplicated: Boolean(uploaded.deduplicated),
      sizeBytes: uploaded.sizeBytes || file.size,
      uploadMs,
      mimeType: uploaded.mimeType || file.type || 'video/mp4',
      metadata: {
        id: options.id,
        kind: 'video',
        originalUrl: uploaded.originalUrl,
        thumbUrl: thumbUrl || undefined,
        hash: uploaded.hash,
        sizeBytes: uploaded.sizeBytes || file.size,
        uploadMs,
        mimeType: uploaded.mimeType || file.type || 'video/mp4',
      },
    };
  } catch (err) {
    const uploadMs = Math.round(performance.now() - startedAt);
    const msg = err instanceof Error ? err.message : 'Video upload failed.';
    if (!(err instanceof UploadCancelledError)) {
      void recordPerformanceMetric({
        metricType: 'video_upload',
        fileType: file.type || 'video/unknown',
        bytesOriginal: file.size,
        durationMs: uploadMs,
        success: false,
        errorCode: 'VIDEO_UPLOAD_FAILED',
        errorMessage: msg,
        actorUid: options.actorUid,
      });
    }
    throw err;
  }
}

export async function cleanupOrphanedProductMedia(
  user: User | null | undefined,
  urls: string[]
): Promise<number> {
  const uniqueUrls = Array.from(new Set((urls || []).filter((u) => typeof u === 'string' && u.trim())));
  if (!user || uniqueUrls.length === 0) return 0;

  const startedAt = performance.now();
  try {
    const token = await user.getIdToken();
    const requestHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    };
    const resp = await apiFetch('/api/media/cleanup', {
      method: 'POST',
      headers: requestHeaders,
      body: JSON.stringify({ urls: uniqueUrls }),
    });
    const rawText = await resp.text();
    const { map, raw } = parseFetchResponseHeaders(resp.headers);
    logUploadDiagnostic({
      transport: 'fetch',
      method: 'POST',
      url: '/api/media/cleanup',
      attempt: 1,
      requestHeaders,
      payloadSummary: { kind: 'cleanup', sizeBytes: uniqueUrls.length },
      durationMs: performance.now() - startedAt,
      httpStatus: resp.status,
      statusText: resp.statusText,
      responseHeaders: map,
      rawResponseHeaders: raw,
      contentType: resp.headers.get('content-type') || '',
      rawResponseSnippet: rawText,
    });
    if (!resp.ok) return 0;
    const parsed = JSON.parse(rawText) as { cleanedCount?: number };
    return Number(parsed.cleanedCount || 0);
  } catch {
    return 0;
  }
}

export async function runConcurrentQueue<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<Array<{ status: 'fulfilled'; value: R } | { status: 'rejected'; reason: unknown }>> {
  const results: Array<{ status: 'fulfilled'; value: R } | { status: 'rejected'; reason: unknown }> = new Array(
    items.length
  );
  let cursor = 0;

  async function next(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor++;
      try {
        const value = await worker(items[idx], idx);
        results[idx] = { status: 'fulfilled', value };
      } catch (reason) {
        results[idx] = { status: 'rejected', reason };
      }
    }
  }

  const poolSize = Math.max(1, Math.min(concurrency, items.length || 1));
  await Promise.all(Array.from({ length: poolSize }, () => next()));
  return results;
}
