import type { User } from 'firebase/auth';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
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

const ALLOWED_IMAGE_MIME = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const ALLOWED_VIDEO_MIME = new Set(['video/mp4', 'video/webm']);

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

  const isImg = ALLOWED_IMAGE_MIME.has(mime) || ['jpg', 'jpeg', 'png', 'webp'].includes(ext);
  const isVid = ALLOWED_VIDEO_MIME.has(mime) || ['mp4', 'webm'].includes(ext);

  if (expectedKind === 'image' && !isImg) {
    return { kind: 'image', error: `Unsupported image "${file.name}". Allowed: JPG, JPEG, PNG, WEBP.` };
  }
  if (expectedKind === 'video' && !isVid) {
    return { kind: 'video', error: `Unsupported video "${file.name}". Allowed: MP4, WEBM.` };
  }
  if (!isImg && !isVid) {
    return {
      kind: 'image',
      error: `Unsupported file "${file.name}". Allowed: JPG, JPEG, PNG, WEBP, MP4, WEBM.`,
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

async function generateImageDerivatives(file: File): Promise<ImageDerivatives> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(`Unable to decode image "${file.name}".`));
    };
    img.onload = () => {
      try {
        const naturalWidth = img.naturalWidth || img.width || 800;
        const naturalHeight = img.naturalHeight || img.height || 800;

        const visionScale = Math.min(1, 960 / Math.max(naturalWidth, naturalHeight));
        const vw = Math.max(1, Math.round(naturalWidth * visionScale));
        const vh = Math.max(1, Math.round(naturalHeight * visionScale));
        const visionCanvas = document.createElement('canvas');
        visionCanvas.width = vw;
        visionCanvas.height = vh;
        const vCtx = visionCanvas.getContext('2d');
        let visionDataUrl = '';
        if (vCtx) {
          vCtx.drawImage(img, 0, 0, vw, vh);
          visionDataUrl = visionCanvas.toDataURL('image/jpeg', 0.84);
        }

        const thumbScale = Math.min(1, 320 / Math.max(naturalWidth, naturalHeight));
        const tw = Math.max(1, Math.round(naturalWidth * thumbScale));
        const th = Math.max(1, Math.round(naturalHeight * thumbScale));
        const thumbCanvas = document.createElement('canvas');
        thumbCanvas.width = tw;
        thumbCanvas.height = th;
        const tCtx = thumbCanvas.getContext('2d');
        let localThumbUrl = '';
        if (tCtx) {
          tCtx.drawImage(img, 0, 0, tw, th);
          localThumbUrl = thumbCanvas.toDataURL('image/webp', 0.8);
        }

        resolve({
          width: naturalWidth,
          height: naturalHeight,
          localThumbUrl,
          visionDataUrl,
        });
      } catch (err) {
        reject(err);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.src = objectUrl;
  });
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

    xhr.open('POST', endpoint, true);
    for (const [k, v] of Object.entries(requestHeaders)) {
      xhr.setRequestHeader(k, v);
    }
    xhr.timeout = options.timeoutMs;

    bumpStallWatchdog();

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

    xhr.send(formData);
  });
}

function isVercelHostedOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]') return false;
  return host.endsWith('.vercel.app') || host.endsWith('.vercel.sh') || !host.endsWith('.run.app');
}

async function optimizeImageUnderBytes(
  file: File,
  targetBytes = CLIENT_TARGET_IMAGE_BYTES
): Promise<File> {
  if (file.size <= CLIENT_FAST_IMAGE_THRESHOLD_BYTES && file.type === 'image/webp') {
    return file;
  }
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(file);
    };
    img.onload = async () => {
      try {
        const w0 = img.naturalWidth || img.width || 1200;
        const h0 = img.naturalHeight || img.height || 1200;
        const maxSide = 2048;
        const baseScale = Math.min(1, maxSide / Math.max(w0, h0));
        const qualities = [0.85, 0.78, 0.72, 0.65];

        for (let qIdx = 0; qIdx < qualities.length; qIdx++) {
          const dimFactor = qIdx === 3 ? 0.8 : 1;
          const w = Math.max(1, Math.round(w0 * baseScale * dimFactor));
          const h = Math.max(1, Math.round(h0 * baseScale * dimFactor));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) break;
          ctx.drawImage(img, 0, 0, w, h);

          const blob = await new Promise<Blob | null>((res) =>
            canvas.toBlob((b) => res(b), 'image/webp', qualities[qIdx])
          );
          if (blob && (blob.size <= targetBytes || qIdx === qualities.length - 1)) {
            if (file.size <= SERVERLESS_SAFE_IMAGE_BYTES && blob.size >= file.size) {
              resolve(file);
              return;
            }
            const cleanBase = file.name.replace(/\.[^.]+$/, '') || 'image';
            resolve(new File([blob], `${cleanBase}.webp`, { type: 'image/webp' }));
            return;
          }
        }
        resolve(file);
      } catch {
        resolve(file);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.src = objectUrl;
  });
}

async function tryCheckDuplicateMedia(
  sha256: string,
  token: string,
  signal?: AbortSignal
): Promise<(NormalizedBackendMediaData & { deduplicated: boolean }) | null> {
  if (!/^[a-f0-9]{64}$/i.test(sha256)) return null;
  try {
    const res = await fetch('/api/media/check-duplicate', {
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
    signal?: AbortSignal;
    onProgress?: (transferred: number, total: number, pct: number, speedBytesPerSec: number) => void;
    onStageChange?: (stage: 'uploading' | 'processing') => void;
  }
): Promise<NormalizedBackendMediaData & { deduplicated: boolean }> {
  let uploadCandidate = file;
  if (kind === 'image' && file.size > CLIENT_FAST_IMAGE_THRESHOLD_BYTES) {
    uploadCandidate = await optimizeImageUnderBytes(file, CLIENT_TARGET_IMAGE_BYTES);
    if (uploadCandidate.size > SERVERLESS_SAFE_IMAGE_BYTES) {
      uploadCandidate = await optimizeImageUnderBytes(uploadCandidate, SERVERLESS_SAFE_IMAGE_BYTES);
    }
  }

  const buildForm = (targetFile: File) => {
    const fd = new FormData();
    fd.append('kind', kind);
    if (options.role) fd.append('role', options.role);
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
    void fetch(`/api/media/upload-chunk/${encodeURIComponent(uploadId)}`, {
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
  thumbUrl: string;
  visionDataUrl: string;
  hash: string;
  deduplicated?: boolean;
  width: number;
  height: number;
  sizeBytes: number;
  thumbSizeBytes: number;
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
    onStageChange?: (stage: 'uploading' | 'processing') => void;
    onThumbReady?: (localThumbUrl: string, visionDataUrl: string) => void;
  }
): Promise<UploadedImageResult> {
  const startedAt = performance.now();

  try {
    const derivativesPromise = generateImageDerivatives(file)
      .then((d) => {
        if (d.localThumbUrl) {
          options.onThumbReady?.(d.localThumbUrl, d.visionDataUrl);
        }
        return d;
      })
      .catch(() => ({
        width: 0,
        height: 0,
        localThumbUrl: '',
        visionDataUrl: '',
      }));

    const [uploaded, derivatives] = await Promise.all([
      uploadMediaAdaptive(file, 'image', {
        role: options.role,
        signal: options.signal,
        onProgress: options.onProgress,
        onStageChange: options.onStageChange,
      }),
      derivativesPromise,
    ]);

    const uploadMs = Math.round(performance.now() - startedAt);
    const resolvedThumb = uploaded.thumbUrl || uploaded.originalUrl;
    const thumbBytes = uploaded.thumbSizeBytes || 0;

    void recordPerformanceMetric({
      metricType: 'image_upload',
      fileType: uploaded.mimeType || file.type || 'image/jpeg',
      bytesOriginal: uploaded.sizeBytes || file.size,
      bytesOptimized: thumbBytes,
      durationMs: uploadMs,
      cacheHit: Boolean(uploaded.deduplicated),
      success: true,
      actorUid: options.actorUid,
    });

    return {
      originalUrl: uploaded.originalUrl,
      thumbUrl: resolvedThumb,
      visionDataUrl: derivatives.visionDataUrl,
      hash: uploaded.hash,
      deduplicated: Boolean(uploaded.deduplicated),
      width: derivatives.width,
      height: derivatives.height,
      sizeBytes: uploaded.sizeBytes || file.size,
      thumbSizeBytes: thumbBytes,
      uploadMs,
      mimeType: uploaded.mimeType || file.type || 'image/jpeg',
      metadata: {
        id: options.id,
        kind: 'image',
        originalUrl: uploaded.originalUrl,
        thumbUrl: resolvedThumb,
        hash: uploaded.hash,
        width: derivatives.width || undefined,
        height: derivatives.height || undefined,
        sizeBytes: uploaded.sizeBytes || file.size,
        thumbSizeBytes: thumbBytes || undefined,
        uploadMs,
        mimeType: uploaded.mimeType || file.type || 'image/jpeg',
        role: options.role || 'Other Images',
      },
    };
  } catch (err) {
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
    const resp = await fetch('/api/media/cleanup', {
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
