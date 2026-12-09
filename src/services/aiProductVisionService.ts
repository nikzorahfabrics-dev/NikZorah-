import type { User } from 'firebase/auth';
import type {
  AiGeneratedDescriptions,
  AiProductJobMediaInput,
  AiProductJobStatus,
  AiVisualAnalysisResult,
  CategoryDoc,
  ProductImageRole,
  ProductSeoMeta,
} from '../types/nikzorah';
import type { AiProductEditUpdates } from '../components/admin/AiProductEditorPanel';
import { logUploadDiagnostic, parseFetchResponseHeaders } from './uploadDiagnostics';
import { apiFetch } from '../lib/apiClient';

export interface VisionImageAssignment {
  index: number;
  role: ProductImageRole;
  caption?: string;
}

export interface VisionOnlyAnalysisResponse {
  configured: boolean;
  cacheHit?: boolean;
  visualObservations?: AiVisualAnalysisResult;
  imageAssignments?: VisionImageAssignment[];
  suggestedTitleEn?: string;
  suggestedCategorySlug?: string;
  suggestedSubcategorySlug?: string;
  suggestedSubcategories?: string[];
  suggestedTags?: string[];
}

export interface FullProductAnalysisResponse {
  configured: boolean;
  cacheHit?: boolean;
  visualObservations?: AiVisualAnalysisResult;
  extractedFields?: Record<string, any>;
  descriptions?: AiGeneratedDescriptions;
  seo?: ProductSeoMeta;
  imageAssignments?: VisionImageAssignment[];
  stageDurationsMs?: {
    visionAndTextMs: number;
    copyAndSeoMs: number;
    totalMs: number;
  };
}

export interface BackgroundJobStartResponse {
  deduplicated: boolean;
  jobId: string;
  inputHash: string;
  status: AiProductJobStatus;
  stageIndex: number;
  stageLabel: string;
  cacheHit?: boolean;
  durationMs?: number;
  errorCode?: string;
  errorMessage?: string;
  result?: FullProductAnalysisResponse;
  partial?: {
    visionResult?: AiVisualAnalysisResult;
    parsedResult?: Record<string, any>;
    generatedCopy?: {
      descriptions?: AiGeneratedDescriptions;
      seo?: ProductSeoMeta;
      imageAssignments?: VisionImageAssignment[];
    };
  };
}

export interface BackgroundJobStatusResponse {
  jobId: string;
  inputHash: string;
  status: AiProductJobStatus;
  stageIndex: number;
  stageLabel: string;
  cacheHit?: boolean;
  durationMs?: number;
  errorCode?: string;
  errorMessage?: string;
  partial?: BackgroundJobStartResponse['partial'];
  result?: FullProductAnalysisResponse;
}

export interface AiCacheStatsResponse {
  cacheHits: number;
  cacheMisses: number;
  hitRatePct: number;
  visionCacheEntries: number;
  fullProductCacheEntries: number;
  apiErrors: number;
  lastError: string;
  lastErrorAt: string;
  activeJobsInMemory: number;
}

export async function prepareImageForVision(file: File, maxDim = 960): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image format'));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.84));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function serializeCategoryHints(categories: CategoryDoc[]) {
  return categories.map((c) => ({
    slug: c.slug,
    nameEn: c.nameEn,
    subcategories: (c.subcategories || []).map((s) => s.slug),
  }));
}

async function fetchAuthenticatedAi<T>(
  user: User,
  method: 'GET' | 'POST',
  endpoint: string,
  payload?: Record<string, unknown>
): Promise<T> {
  const token = await user.getIdToken();
  const startedAt = performance.now();
  const requestHeaders: Record<string, string> = {
    ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
    Accept: 'application/json',
    Authorization: `Bearer ${token}`,
  };

  const resp = await apiFetch(endpoint, {
    method,
    headers: requestHeaders,
    ...(method === 'POST' && payload ? { body: JSON.stringify(payload) } : {}),
  });

  const rawText = await resp.text();
  const { map, raw } = parseFetchResponseHeaders(resp.headers);
  const contentType = resp.headers.get('content-type') || '';

  const entry = logUploadDiagnostic({
    transport: 'fetch',
    method,
    url: endpoint,
    attempt: 1,
    requestHeaders,
    payloadSummary: { kind: 'ai-json' },
    durationMs: performance.now() - startedAt,
    httpStatus: resp.status,
    statusText: resp.statusText,
    responseHeaders: map,
    rawResponseHeaders: raw,
    contentType,
    rawResponseSnippet: rawText,
  });

  let parsed: { error?: string | { details?: string; code?: string }; errorCode?: string; code?: string; message?: string } = {};
  try {
    parsed = rawText ? (JSON.parse(rawText) as typeof parsed) : {};
  } catch {
    const err = new Error(
      !resp.ok
        ? entry.diagnosis || `AI endpoint returned invalid JSON (HTTP ${resp.status}).`
        : 'AI server returned an invalid JSON response.'
    ) as Error & { status?: number };
    err.status = resp.status;
    throw err;
  }

  if (!resp.ok) {
    const errMsg =
      (typeof parsed.error === 'string' && parsed.error) ||
      (typeof parsed.error === 'object' && parsed.error?.details) ||
      parsed.message ||
      `AI request failed (${resp.status}).`;
    const err = new Error(errMsg) as Error & { status?: number; errorCode?: string };
    err.status = resp.status;
    err.errorCode =
      parsed.errorCode ||
      parsed.code ||
      (typeof parsed.error === 'object' ? parsed.error?.code : undefined);
    throw err;
  }
  return parsed as T;
}

export async function analyzeUploadedProductImages(params: {
  user: User;
  images: Array<{ index: number; dataUrl?: string; url?: string; hash?: string }>;
  availableCategories: CategoryDoc[];
}): Promise<VisionOnlyAnalysisResponse> {
  return fetchAuthenticatedAi<VisionOnlyAnalysisResponse>(
    params.user,
    'POST',
    '/api/ai/admin/analyze-images',
    {
      images: params.images.slice(0, 8),
      availableCategories: serializeCategoryHints(params.availableCategories),
    }
  );
}

export async function analyzeFullProductListing(params: {
  user: User;
  productTitle?: string;
  productDescription?: string;
  supplierDetails?: string;
  images: Array<{ index: number; dataUrl?: string; url?: string; hash?: string }>;
  videos?: Array<{ index: number; dataUrl: string; name?: string; hash?: string }>;
  videoKeyframes?: Array<{ index: number; dataUrl: string }>;
  availableCategories: CategoryDoc[];
  existingSkus: string[];
}): Promise<FullProductAnalysisResponse> {
  const cleanTitle = (params.productTitle || '').trim();
  const cleanDesc = (params.productDescription || '').trim();
  const combinedSupplier = (
    params.supplierDetails ||
    [cleanTitle ? `Product Title: ${cleanTitle}` : '', cleanDesc]
      .filter(Boolean)
      .join('\n\n')
  ).trim();
  return fetchAuthenticatedAi<FullProductAnalysisResponse>(
    params.user,
    'POST',
    '/api/ai/admin/analyze-product',
    {
      productTitle: cleanTitle,
      productDescription: cleanDesc,
      supplierDetails: combinedSupplier,
      images: params.images.slice(0, 8),
      videos: (params.videos || []).slice(0, 2),
      videoKeyframes: (params.videoKeyframes || []).slice(0, 6),
      availableCategories: serializeCategoryHints(params.availableCategories),
      existingSkus: params.existingSkus,
    }
  );
}

export async function startAiProductBackgroundJob(params: {
  user: User;
  inputHash?: string;
  forceRerun?: boolean;
  productTitle?: string;
  productDescription?: string;
  supplierDetails?: string;
  images: Array<{ index: number; dataUrl?: string; url?: string; hash?: string }>;
  videos?: Array<{ index: number; dataUrl: string; name?: string; hash?: string }>;
  videoKeyframes?: Array<{ index: number; dataUrl: string }>;
  availableCategories: CategoryDoc[];
  existingSkus: string[];
  mediaItemsSummary: AiProductJobMediaInput[];
}): Promise<BackgroundJobStartResponse> {
  const cleanTitle = (params.productTitle || '').trim();
  const cleanDesc = (params.productDescription || '').trim();
  const combinedSupplier = (
    params.supplierDetails ||
    [cleanTitle ? `Product Title: ${cleanTitle}` : '', cleanDesc]
      .filter(Boolean)
      .join('\n\n')
  ).trim();
  return fetchAuthenticatedAi<BackgroundJobStartResponse>(
    params.user,
    'POST',
    '/api/ai/admin/jobs',
    {
      inputHash: params.inputHash,
      forceRerun: params.forceRerun,
      productTitle: cleanTitle,
      productDescription: cleanDesc,
      supplierDetails: combinedSupplier,
      images: params.images.slice(0, 8),
      videos: (params.videos || []).slice(0, 2),
      videoKeyframes: (params.videoKeyframes || []).slice(0, 6),
      availableCategories: serializeCategoryHints(params.availableCategories),
      existingSkus: params.existingSkus,
      mediaItemsSummary: params.mediaItemsSummary,
    }
  );
}

export async function getAiProductJobStatus(
  user: User,
  jobId: string
): Promise<BackgroundJobStatusResponse> {
  return fetchAuthenticatedAi<BackgroundJobStatusResponse>(
    user,
    'GET',
    `/api/ai/admin/jobs/${encodeURIComponent(jobId)}`
  );
}

export async function cancelAiProductJob(
  user: User,
  jobId: string
): Promise<{ jobId: string; status: AiProductJobStatus; stageLabel: string }> {
  return fetchAuthenticatedAi(user, 'POST', `/api/ai/admin/jobs/${encodeURIComponent(jobId)}/cancel`, {});
}

export async function retryAiProductJob(
  user: User,
  jobId: string
): Promise<BackgroundJobStartResponse> {
  return fetchAuthenticatedAi(user, 'POST', `/api/ai/admin/jobs/${encodeURIComponent(jobId)}/retry`, {});
}

export async function getAiCacheStatsService(user: User): Promise<AiCacheStatsResponse> {
  return fetchAuthenticatedAi<AiCacheStatsResponse>(user, 'GET', '/api/ai/admin/cache-stats');
}

export async function translateMissingProductFieldsService(params: {
  user: User;
  fields: {
    titleEn?: string;
    titleUr?: string;
    shortEn?: string;
    shortUr?: string;
    fullEn?: string;
    fullUr?: string;
    marketingEn?: string;
    marketingUr?: string;
    seoTitleEn?: string;
    seoTitleUr?: string;
    seoDescEn?: string;
    seoDescUr?: string;
  };
}): Promise<{
  configured: boolean;
  translations: Record<string, string>;
}> {
  return fetchAuthenticatedAi(
    params.user,
    'POST',
    '/api/ai/admin/translate-missing',
    params.fields as Record<string, unknown>
  );
}

export async function regenerateProductCopyWithAi(params: {
  user: User;
  productDraft: Record<string, unknown>;
  originalSupplierDetails: string;
}): Promise<{ configured: boolean; descriptions?: AiGeneratedDescriptions }> {
  return fetchAuthenticatedAi(
    params.user,
    'POST',
    '/api/ai/admin/regenerate-descriptions',
    {
      productDraft: params.productDraft,
      originalSupplierDetails: params.originalSupplierDetails,
    }
  );
}

export async function editProductWithAiService(params: {
  user: User;
  command: string;
  productDraft: Record<string, unknown>;
  originalSupplierDetails: string;
}): Promise<{ configured: boolean; updates?: AiProductEditUpdates }> {
  return fetchAuthenticatedAi(
    params.user,
    'POST',
    '/api/ai/admin/edit-product',
    {
      command: params.command,
      productDraft: params.productDraft,
      originalSupplierDetails: params.originalSupplierDetails,
    }
  );
}
