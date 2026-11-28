import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import { db, storage } from '../lib/firebase';
import type { PerformanceMetricDoc, ProductImageRole, ProductMediaMetadataItem } from '../types/nikzorah';

export const MAX_IMAGE_BYTES = 18 * 1024 * 1024; // 18 MB untouched original limit
export const MAX_VIDEO_BYTES = 80 * 1024 * 1024; // 80 MB original video limit
export const MAX_VISION_VIDEO_INLINE_BYTES = 5 * 1024 * 1024; // Send keyframes instead of large videos

const ALLOWED_IMAGE_MIME = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const ALLOWED_VIDEO_MIME = new Set(['video/mp4', 'video/webm']);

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
        error: `Video "${file.name}" exceeds 80 MB limit (${Math.round(file.size / (1024 * 1024))} MB).`,
      };
    }
    return { kind: 'video' };
  }

  if (file.size > MAX_IMAGE_BYTES) {
    return {
      kind: 'image',
      error: `Image "${file.name}" exceeds 18 MB limit (${Math.round(file.size / (1024 * 1024))} MB).`,
    };
  }
  return { kind: 'image' };
}

interface ImageDerivatives {
  width: number;
  height: number;
  thumbBlob: Blob;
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
    img.onload = async () => {
      try {
        const naturalWidth = img.naturalWidth || img.width || 800;
        const naturalHeight = img.naturalHeight || img.height || 800;

        // 1. Lightweight WebP Thumbnail (max 480px)
        const thumbScale = Math.min(1, 480 / Math.max(naturalWidth, naturalHeight));
        const tw = Math.max(1, Math.round(naturalWidth * thumbScale));
        const th = Math.max(1, Math.round(naturalHeight * thumbScale));
        const thumbCanvas = document.createElement('canvas');
        thumbCanvas.width = tw;
        thumbCanvas.height = th;
        const tCtx = thumbCanvas.getContext('2d');
        if (tCtx) {
          tCtx.drawImage(img, 0, 0, tw, th);
        }

        const thumbBlob = await new Promise<Blob>((resBlob) => {
          thumbCanvas.toBlob(
            (b) => {
              if (b) resBlob(b);
              else {
                thumbCanvas.toBlob((jb) => resBlob(jb || file), 'image/jpeg', 0.8);
              }
            },
            'image/webp',
            0.82
          );
        });

        // 2. Resized Vision AI Analysis Payload (max 960px JPEG, preserves color/pattern accuracy)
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

        resolve({
          width: naturalWidth,
          height: naturalHeight,
          thumbBlob,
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

function uploadBlobResumableWithProgress(
  storagePath: string,
  blob: Blob,
  contentType: string | undefined,
  onByteProgress?: (transferred: number, total: number) => void
): Promise<string> {
  return new Promise((resolve, reject) => {
    const storageRef = ref(storage, storagePath);
    const task = uploadBytesResumable(
      storageRef,
      blob,
      contentType ? { contentType, cacheControl: 'public,max-age=31536000' } : { cacheControl: 'public,max-age=31536000' }
    );
    task.on(
      'state_changed',
      (snap) => {
        if (onByteProgress && snap.totalBytes > 0) {
          onByteProgress(snap.bytesTransferred, snap.totalBytes);
        }
      },
      (err) => reject(err),
      async () => {
        try {
          const url = await getDownloadURL(task.snapshot.ref);
          resolve(url);
        } catch (err) {
          reject(err);
        }
      }
    );
  });
}

export interface UploadedImageResult {
  originalUrl: string;
  thumbUrl: string;
  visionDataUrl: string;
  hash: string;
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
    onProgress?: (bytesTransferred: number, totalBytes: number, pct: number) => void;
    onThumbReady?: (localThumbUrl: string, visionDataUrl: string, hash: string) => void;
  }
): Promise<UploadedImageResult> {
  const startedAt = performance.now();
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  try {
    const [hash, derivatives] = await Promise.all([
      computeFileSha256(file),
      generateImageDerivatives(file),
    ]);

    const localThumbUrl = URL.createObjectURL(derivatives.thumbBlob);
    options.onThumbReady?.(localThumbUrl, derivatives.visionDataUrl, hash);

    const originalPath = `products/media/${stamp}_${safeName}`;
    const thumbPath = `products/thumbs/${stamp}_${safeName.replace(/\.[^.]+$/, '')}.webp`;

    // Upload untouched high-res original AND lightweight WebP thumbnail in parallel
    const [originalUrl, thumbUrl] = await Promise.all([
      uploadBlobResumableWithProgress(originalPath, file, file.type || 'image/jpeg', (transferred, total) => {
        const pct = total > 0 ? Math.min(99, Math.round((transferred / total) * 100)) : 0;
        options.onProgress?.(transferred, total, pct);
      }),
      uploadBlobResumableWithProgress(thumbPath, derivatives.thumbBlob, derivatives.thumbBlob.type || 'image/webp').catch(
        () => ''
      ),
    ]);

    options.onProgress?.(file.size, file.size, 100);
    const uploadMs = Math.round(performance.now() - startedAt);
    const resolvedThumb = thumbUrl || originalUrl;

    void recordPerformanceMetric({
      metricType: 'image_upload',
      fileType: file.type || 'image/jpeg',
      bytesOriginal: file.size,
      bytesOptimized: derivatives.thumbBlob.size,
      durationMs: uploadMs,
      success: true,
      actorUid: options.actorUid,
    });

    return {
      originalUrl,
      thumbUrl: resolvedThumb,
      visionDataUrl: derivatives.visionDataUrl,
      hash,
      width: derivatives.width,
      height: derivatives.height,
      sizeBytes: file.size,
      thumbSizeBytes: derivatives.thumbBlob.size,
      uploadMs,
      mimeType: file.type || 'image/jpeg',
      metadata: {
        id: options.id,
        kind: 'image',
        originalUrl,
        thumbUrl: resolvedThumb,
        hash,
        width: derivatives.width,
        height: derivatives.height,
        sizeBytes: file.size,
        thumbSizeBytes: derivatives.thumbBlob.size,
        uploadMs,
        mimeType: file.type || 'image/jpeg',
        role: options.role || 'Other Images',
      },
    };
  } catch (err) {
    const uploadMs = Math.round(performance.now() - startedAt);
    const msg = err instanceof Error ? err.message : 'Image upload failed.';
    void recordPerformanceMetric({
      metricType: 'image_upload',
      fileType: file.type || 'image/unknown',
      bytesOriginal: file.size,
      durationMs: uploadMs,
      success: false,
      errorCode: 'STORAGE_UPLOAD_FAILED',
      errorMessage: msg,
      actorUid: options.actorUid,
    });
    throw err;
  }
}

export interface UploadedVideoResult {
  originalUrl: string;
  thumbUrl: string;
  keyframes: string[];
  videoDataUrl?: string;
  hash: string;
  sizeBytes: number;
  uploadMs: number;
  mimeType: string;
  metadata: ProductMediaMetadataItem;
}

async function extractVideoKeyframesAndPoster(
  file: File
): Promise<{ keyframes: string[]; posterBlob: Blob | null }> {
  const keyframes: string[] = [];
  let posterBlob: Blob | null = null;
  const objectUrl = URL.createObjectURL(file);

  try {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.src = objectUrl;

    await new Promise<void>((resolve) => {
      const timeout = window.setTimeout(() => resolve(), 4000);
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
        const t = window.setTimeout(() => resolve(), 2200);
        video.onseeked = async () => {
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
              if (idx === 0 && !posterBlob) {
                posterBlob = await new Promise<Blob | null>((resPoster) => {
                  canvas.toBlob((b) => resPoster(b), 'image/webp', 0.8);
                });
              }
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

  return { keyframes, posterBlob };
}

export async function processAndUploadProductVideo(
  file: File,
  options: {
    id: string;
    actorUid?: string;
    onProgress?: (bytesTransferred: number, totalBytes: number, pct: number) => void;
    onKeyframesExtracted?: (keyframes: string[]) => void;
  }
): Promise<UploadedVideoResult> {
  const startedAt = performance.now();
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  try {
    const videoStoragePath = `products/videos/${stamp}_${safeName}`;
    const posterPath = `products/thumbs/vid_${stamp}.webp`;

    // Upload original video concurrently with keyframe extraction & SHA-256 hash
    const [hash, extracted, originalUrl] = await Promise.all([
      computeFileSha256(file),
      extractVideoKeyframesAndPoster(file).then((res) => {
        options.onKeyframesExtracted?.(res.keyframes);
        return res;
      }),
      uploadBlobResumableWithProgress(videoStoragePath, file, file.type || 'video/mp4', (transferred, total) => {
        const pct = total > 0 ? Math.min(99, Math.round((transferred / total) * 100)) : 0;
        options.onProgress?.(transferred, total, pct);
      }),
    ]);

    let thumbUrl = '';
    if (extracted.posterBlob) {
      thumbUrl = await uploadBlobResumableWithProgress(posterPath, extracted.posterBlob, 'image/webp').catch(() => '');
    }

    // Only include inline video if small enough (< 5MB); otherwise keyframes power Vision AI fast
    let videoDataUrl: string | undefined;
    if (file.size <= MAX_VISION_VIDEO_INLINE_BYTES && ALLOWED_VIDEO_MIME.has((file.type || '').toLowerCase())) {
      videoDataUrl = await new Promise<string | undefined>((resolve) => {
        const reader = new FileReader();
        reader.onerror = () => resolve(undefined);
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : undefined);
        reader.readAsDataURL(file);
      });
    }

    options.onProgress?.(file.size, file.size, 100);
    const uploadMs = Math.round(performance.now() - startedAt);

    void recordPerformanceMetric({
      metricType: 'video_upload',
      fileType: file.type || 'video/mp4',
      bytesOriginal: file.size,
      bytesOptimized: extracted.posterBlob?.size || 0,
      durationMs: uploadMs,
      success: true,
      actorUid: options.actorUid,
    });

    return {
      originalUrl,
      thumbUrl,
      keyframes: extracted.keyframes,
      videoDataUrl,
      hash,
      sizeBytes: file.size,
      uploadMs,
      mimeType: file.type || 'video/mp4',
      metadata: {
        id: options.id,
        kind: 'video',
        originalUrl,
        thumbUrl: thumbUrl || undefined,
        hash,
        sizeBytes: file.size,
        uploadMs,
        mimeType: file.type || 'video/mp4',
      },
    };
  } catch (err) {
    const uploadMs = Math.round(performance.now() - startedAt);
    const msg = err instanceof Error ? err.message : 'Video upload failed.';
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
