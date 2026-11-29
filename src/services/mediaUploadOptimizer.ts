import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import type { PerformanceMetricDoc, ProductImageRole, ProductMediaMetadataItem } from '../types/nikzorah';

export const MAX_IMAGE_BYTES = 18 * 1024 * 1024; // 18 MB untouched original limit
export const MAX_VIDEO_BYTES = 80 * 1024 * 1024; // 80 MB original video limit
export const MAX_VISION_VIDEO_INLINE_BYTES = 5 * 1024 * 1024; // Send keyframes instead of large videos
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
  // Yield once so queued UI state paints before SubtleCrypto hashes large buffers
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

        // Resized Vision AI Analysis Payload (max 960px JPEG, preserves color/pattern accuracy)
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

        // Compact preview Data URL / object URL for instant queue preview without leaks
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

interface BackendUploadResponse {
  ok: boolean;
  status: 'completed';
  deduplicated?: boolean;
  reused?: boolean;
  hash: string;
  kind: 'image' | 'video';
  mimeType: string;
  fileName: string;
  originalUrl: string;
  thumbUrl: string;
  sizeBytes: number;
  thumbSizeBytes?: number;
  thumbnailStatus?: 'processing' | 'ready' | 'failed';
  uploadedAt?: string;
  error?: string;
  code?: string;
}

async function getFreshAuthToken(forceRefresh = false): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Authentication required. Please sign in as NikZorah Admin.');
  }
  return currentUser.getIdToken(forceRefresh);
}

function sendMultipartXhr(
  file: File,
  kind: 'image' | 'video',
  idToken: string,
  options: {
    role?: ProductImageRole;
    signal?: AbortSignal;
    onProgress?: (transferred: number, total: number, pct: number, speedBytesPerSec: number) => void;
    onStageChange?: (stage: 'uploading' | 'processing') => void;
  }
): Promise<{ response: BackendUploadResponse; status: number }> {
  return new Promise((resolve, reject) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      reject(new Error('You are currently offline. Check your connection and retry.'));
      return;
    }

    if (options.signal?.aborted) {
      reject(new UploadCancelledError());
      return;
    }

    const xhr = new XMLHttpRequest();
    const formData = new FormData();
    formData.append('kind', kind);
    if (options.role) formData.append('role', options.role);
    formData.append('file', file, file.name);

    let lastLoaded = 0;
    let lastTick = performance.now();
    let smoothedSpeed = 0;
    let stallTimer: number | null = null;
    let finished = false;

    const clearStallTimer = () => {
      if (stallTimer !== null) {
        window.clearTimeout(stallTimer);
        stallTimer = null;
      }
    };

    const bumpStallWatchdog = () => {
      clearStallTimer();
      stallTimer = window.setTimeout(() => {
        if (!finished) {
          xhr.abort();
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

    xhr.open('POST', '/api/media/upload', true);
    xhr.setRequestHeader('Authorization', `Bearer ${idToken}`);
    xhr.timeout = kind === 'video' ? 10 * 60 * 1000 : 120 * 1000;

    options.onStageChange?.('uploading');
    bumpStallWatchdog();

    xhr.upload.onprogress = (ev: ProgressEvent) => {
      if (finished) return;
      bumpStallWatchdog();
      const total = ev.lengthComputable && ev.total > 0 ? ev.total : file.size;
      const loaded = Math.min(total, ev.loaded);
      const now = performance.now();
      const dtSec = Math.max(0.05, (now - lastTick) / 1000);
      const instantSpeed = Math.max(0, (loaded - lastLoaded) / dtSec);
      smoothedSpeed = smoothedSpeed > 0 ? smoothedSpeed * 0.6 + instantSpeed * 0.4 : instantSpeed;
      lastLoaded = loaded;
      lastTick = now;

      const pct = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
      options.onProgress?.(loaded, total, pct, smoothedSpeed);
    };

    xhr.upload.onload = () => {
      if (finished) return;
      clearStallTimer();
      options.onProgress?.(file.size, file.size, 100, smoothedSpeed);
      options.onStageChange?.('processing');
    };

    xhr.onerror = () => {
      if (finished) return;
      finished = true;
      clearStallTimer();
      options.signal?.removeEventListener('abort', onAbortSignal);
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

      let parsed: BackendUploadResponse | null = null;
      try {
        parsed = JSON.parse(xhr.responseText || '{}') as BackendUploadResponse;
      } catch {
        reject(
          new Error(
            xhr.status >= 500
              ? `Upload server error (HTTP ${xhr.status}).`
              : 'Server returned an invalid JSON upload response.'
          )
        );
        return;
      }

      resolve({ response: parsed, status: xhr.status });
    };

    xhr.send(formData);
  });
}

async function uploadFileViaXhrWithAuthRetry(
  file: File,
  kind: 'image' | 'video',
  options: {
    role?: ProductImageRole;
    signal?: AbortSignal;
    onProgress?: (transferred: number, total: number, pct: number, speedBytesPerSec: number) => void;
    onStageChange?: (stage: 'uploading' | 'processing') => void;
  }
): Promise<BackendUploadResponse> {
  let token = await getFreshAuthToken(false);
  let attempt = await sendMultipartXhr(file, kind, token, options);

  // Automatically refresh expired Firebase token once on 401
  if (attempt.status === 401) {
    token = await getFreshAuthToken(true);
    attempt = await sendMultipartXhr(file, kind, token, options);
  }

  const { response, status } = attempt;
  if (status < 200 || status >= 300 || !response.ok || !response.originalUrl) {
    throw new Error(
      response.error ||
        (status === 401
          ? 'Session expired. Please sign in again.'
          : status === 403
          ? 'Admin permission required to upload product media.'
          : status === 413
          ? 'File is larger than the allowed upload limit.'
          : status === 415
          ? 'Unsupported or invalid image/video file format.'
          : `Upload failed (HTTP ${status}).`)
    );
  }

  return response;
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
    // Run local Vision/preview generation concurrently so XHR transfer begins at 0ms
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
      uploadFileViaXhrWithAuthRetry(file, 'image', {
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
    // Run XHR video upload independently & concurrently with non-blocking keyframe extraction
    const keyframesPromise = extractVideoKeyframes(file)
      .then((frames) => {
        options.onKeyframesExtracted?.(frames);
        return frames;
      })
      .catch(() => [] as string[]);

    const [uploaded, keyframes] = await Promise.all([
      uploadFileViaXhrWithAuthRetry(file, 'video', {
        signal: options.signal,
        onProgress: options.onProgress,
        onStageChange: options.onStageChange,
      }),
      keyframesPromise,
    ]);

    // Only read inline video dataUrl if small enough (< 5MB) and still not aborted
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
