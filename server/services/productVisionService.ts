import crypto from 'crypto';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  AiGeneratedDescriptions,
  AiVisualAnalysisResult,
  ProductImageRole,
  ProductSeoMeta,
} from '../../src/types/nikzorah';

export const IMAGE_ROLES: readonly ProductImageRole[] = [
  'Main Product Image',
  'Front View',
  'Back View',
  'Shirt Details',
  'Embroidery Close-up',
  'Dupatta',
  'Trouser',
  'Model Wearing',
  'Other Images',
] as const;

export interface VisionImageInput {
  index: number;
  dataUrl?: string;
  url?: string;
  name?: string;
  hash?: string;
}

export interface ValidatedVisionImage {
  index: number;
  hash?: string;
  inlineData: {
    mimeType: string;
    data: string;
  };
}

export interface CategoryHint {
  slug: string;
  nameEn: string;
  subcategories?: string[];
}

export interface ImageOnlyVisionAnalysisOutput {
  visualObservations: AiVisualAnalysisResult;
  imageAssignments: Array<{ index: number; role: ProductImageRole; caption: string }>;
  suggestedTitleEn: string;
  suggestedCategorySlug: string;
  suggestedSubcategorySlug: string;
  suggestedSubcategories: string[];
  suggestedTags: string[];
}

export interface StagedFullProductOutput {
  visualObservations?: AiVisualAnalysisResult;
  extractedFields: Record<string, unknown>;
  descriptions?: AiGeneratedDescriptions;
  seo?: ProductSeoMeta;
  imageAssignments: Array<{ index: number; role: ProductImageRole; caption: string }>;
  cacheHit: boolean;
  stageDurationsMs?: {
    visionAndTextMs: number;
    copyAndSeoMs: number;
    totalMs: number;
  };
}

// --- Server LRU Cache & Real Metrics ---
const MAX_CACHE_ENTRIES = 60;
const visionCache = new Map<string, ImageOnlyVisionAnalysisOutput>();
const fullProductCache = new Map<string, StagedFullProductOutput>();

export const aiRuntimeMetrics = {
  cacheHits: 0,
  cacheMisses: 0,
  apiErrors: 0,
  lastError: '',
  lastErrorAt: '',
};

function setLru<T>(map: Map<string, T>, key: string, value: T) {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey) map.delete(oldestKey);
  }
  map.set(key, value);
}

function hashPayload(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function getAiCacheStats() {
  const total = aiRuntimeMetrics.cacheHits + aiRuntimeMetrics.cacheMisses;
  return {
    cacheHits: aiRuntimeMetrics.cacheHits,
    cacheMisses: aiRuntimeMetrics.cacheMisses,
    hitRatePct: total > 0 ? Math.round((aiRuntimeMetrics.cacheHits / total) * 100) : 0,
    visionCacheEntries: visionCache.size,
    fullProductCacheEntries: fullProductCache.size,
    apiErrors: aiRuntimeMetrics.apiErrors,
    lastError: aiRuntimeMetrics.lastError,
    lastErrorAt: aiRuntimeMetrics.lastErrorAt,
  };
}

export function createGeminiVisionClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) return null;
  return new GoogleGenAI({
    apiKey: apiKey.trim(),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export interface ClassifiedGeminiError {
  httpStatus: number;
  errorCode: string;
  userMessage: string;
  retryable: boolean;
  rawMessage: string;
}

export class ProductAiError extends Error {
  httpStatus: number;
  errorCode: string;
  userMessage: string;
  retryable: boolean;

  constructor(classified: ClassifiedGeminiError) {
    super(classified.userMessage);
    this.name = 'ProductAiError';
    this.httpStatus = classified.httpStatus;
    this.errorCode = classified.errorCode;
    this.userMessage = classified.userMessage;
    this.retryable = classified.retryable;
  }
}

export function classifyGeminiApiError(err: unknown): ClassifiedGeminiError {
  if (err instanceof ProductAiError) {
    return {
      httpStatus: err.httpStatus,
      errorCode: err.errorCode,
      userMessage: err.userMessage,
      retryable: err.retryable,
      rawMessage: err.message,
    };
  }

  const anyErr = err as { status?: number; code?: number | string; message?: string } | null;
  const rawMessage = err instanceof Error ? err.message : String(err ?? 'Unknown AI error');
  const lower = rawMessage.toLowerCase();

  let statusCode =
    typeof anyErr?.status === 'number'
      ? anyErr.status
      : typeof anyErr?.code === 'number'
      ? anyErr.code
      : 0;

  if (!statusCode) {
    const match = rawMessage.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
    if (match) statusCode = Number(match[1]);
  }

  if (lower.includes('gemini_api_key') || lower.includes('api_key_missing')) {
    return {
      httpStatus: 503,
      errorCode: 'GEMINI_KEY_MISSING',
      userMessage: 'AI configuration is incomplete. Please contact the administrator.',
      retryable: false,
      rawMessage,
    };
  }

  if (
    statusCode === 401 ||
    statusCode === 403 ||
    lower.includes('unauthenticated') ||
    lower.includes('permission_denied') ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid')
  ) {
    return {
      httpStatus: statusCode === 401 ? 401 : 403,
      errorCode: 'GEMINI_AUTH_ERROR',
      userMessage: 'AI configuration is incomplete. Please contact the administrator.',
      retryable: false,
      rawMessage,
    };
  }

  if (
    statusCode === 429 ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit')
  ) {
    return {
      httpStatus: 429,
      errorCode: 'GEMINI_QUOTA_EXCEEDED',
      userMessage: 'AI request limit reached. Please try again later.',
      retryable: true,
      rawMessage,
    };
  }

  if (
    statusCode === 404 ||
    lower.includes('model_not_found') ||
    (lower.includes('not_found') && lower.includes('model'))
  ) {
    return {
      httpStatus: 502,
      errorCode: 'GEMINI_MODEL_UNAVAILABLE',
      userMessage: 'Selected AI model is temporarily unavailable. Please try again later.',
      retryable: false,
      rawMessage,
    };
  }

  if (
    statusCode === 400 ||
    lower.includes('invalid_argument') ||
    lower.includes('invalid_image')
  ) {
    const isImageIssue =
      lower.includes('image') ||
      lower.includes('mime') ||
      lower.includes('inlinedata') ||
      lower.includes('decode') ||
      lower.includes('pixel') ||
      lower.includes('corrupt');
    return {
      httpStatus: 400,
      errorCode: isImageIssue ? 'AI_INVALID_IMAGE' : 'GEMINI_INVALID_ARGUMENT',
      userMessage: isImageIssue
        ? 'One or more uploaded images could not be processed.'
        : 'Submitted product text or media format could not be processed by AI. Please check and retry.',
      retryable: false,
      rawMessage,
    };
  }

  if (lower.includes('ai_invalid_json_response') || err instanceof SyntaxError) {
    return {
      httpStatus: 502,
      errorCode: 'AI_INVALID_JSON_RESPONSE',
      userMessage: 'AI returned an unexpected response format. Please retry.',
      retryable: true,
      rawMessage,
    };
  }

  if (
    statusCode === 500 ||
    statusCode === 502 ||
    statusCode === 503 ||
    statusCode === 504 ||
    lower.includes('unavailable') ||
    lower.includes('internal') ||
    lower.includes('timed out') ||
    lower.includes('timeout') ||
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('eai_again') ||
    lower.includes('fetch failed') ||
    lower.includes('network')
  ) {
    return {
      httpStatus: 503,
      errorCode: 'GEMINI_SERVICE_UNAVAILABLE',
      userMessage: 'AI service is temporarily unavailable. Your product data is preserved (محفوظ).',
      retryable: true,
      rawMessage,
    };
  }

  return {
    httpStatus: 500,
    errorCode: 'GEMINI_GENERATION_FAILED',
    userMessage: 'AI service is temporarily unavailable. Your product data is preserved (محفوظ).',
    retryable: false,
    rawMessage,
  };
}

function safeParseGeminiJson<T>(rawText: string | undefined, contextLabel: string): T {
  let cleaned = (rawText || '').trim();
  if (!cleaned) {
    throw new ProductAiError({
      httpStatus: 502,
      errorCode: 'AI_INVALID_JSON_RESPONSE',
      userMessage: 'AI returned an empty response. Please retry.',
      retryable: true,
      rawMessage: `AI_INVALID_JSON_RESPONSE: Empty response in ${contextLabel}`,
    });
  }

  // Strip optional markdown ```json fences
  const fenceMatch = cleaned.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as T;
      } catch {
        // Fall through to structured error
      }
    }
    throw new ProductAiError({
      httpStatus: 502,
      errorCode: 'AI_INVALID_JSON_RESPONSE',
      userMessage: 'AI returned an unexpected response format. Please retry.',
      retryable: true,
      rawMessage: `AI_INVALID_JSON_RESPONSE: Malformed JSON in ${contextLabel}: ${cleaned.slice(0, 180)}`,
    });
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s.`)),
          timeoutMs
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function generateContentWithVisionFallback(
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI['models']['generateContent']>[0],
  timeoutMs = 52_000
) {
  // Exponential backoff schedule: immediate, ~1s, ~2.5s
  const baseDelays = [0, 1000, 2500];
  let lastClassified: ClassifiedGeminiError | null = null;

  for (let attempt = 0; attempt < baseDelays.length; attempt++) {
    if (baseDelays[attempt] > 0) {
      const jitter = Math.floor(Math.random() * 250);
      await new Promise((r) => setTimeout(r, baseDelays[attempt] + jitter));
    }

    const switchingToLite = attempt >= 1 && params.model === 'gemini-4-hydrogen';
    const useModel = switchingToLite ? 'gemini-3.1-flash-lite' : params.model;
    const adjustedConfig =
      useModel === 'gemini-3.1-flash-lite' && params.config
        ? {
            ...params.config,
            thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          }
        : params.config;

    try {
      return await withTimeout(
        ai.models.generateContent({
          ...params,
          model: useModel,
          config: adjustedConfig,
        }),
        timeoutMs,
        'Gemini AI call'
      );
    } catch (err) {
      const classified = classifyGeminiApiError(err);
      lastClassified = classified;

      console.error('[GeminiVision] API call failed', {
        attempt: attempt + 1,
        model: useModel,
        httpStatus: classified.httpStatus,
        errorCode: classified.errorCode,
        retryable: classified.retryable,
        detail: classified.rawMessage.slice(0, 320),
      });

      const canFallbackOn404 =
        classified.errorCode === 'GEMINI_MODEL_UNAVAILABLE' &&
        params.model === 'gemini-4-hydrogen' &&
        attempt === 0;

      if ((!classified.retryable && !canFallbackOn404) || attempt === baseDelays.length - 1) {
        aiRuntimeMetrics.apiErrors += 1;
        aiRuntimeMetrics.lastError = `[${classified.errorCode}] ${classified.rawMessage}`.slice(0, 220);
        aiRuntimeMetrics.lastErrorAt = new Date().toISOString();
        throw new ProductAiError(classified);
      }
    }
  }

  throw new ProductAiError(
    lastClassified || {
      httpStatus: 503,
      errorCode: 'GEMINI_SERVICE_UNAVAILABLE',
      userMessage: 'AI service is temporarily unavailable. Your product data is preserved (محفوظ).',
      retryable: true,
      rawMessage: 'Exhausted Gemini retries',
    }
  );
}

function detectMagicImageMimeFromBuffer(buf: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export function parseDataUrlImage(dataUrl: string): { mimeType: string; data: string } | null {
  if (typeof dataUrl !== 'string') return null;
  const match = dataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) return null;
  const base64Data = match[2];
  if (!base64Data || base64Data.length > 5_500_000) return null;
  const headerBytes = Buffer.from(base64Data.slice(0, 48), 'base64');
  const verifiedMime = detectMagicImageMimeFromBuffer(headerBytes);
  if (!verifiedMime) return null;
  return { mimeType: verifiedMime, data: base64Data };
}

function isTrustedMediaUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return (
      host.endsWith('.blob.vercel-storage.com') ||
      host === 'res.cloudinary.com' ||
      host.endsWith('.cloudinary.com')
    );
  } catch {
    return false;
  }
}

export function validateVisionImages(rawImages: VisionImageInput[] = []): ValidatedVisionImage[] {
  const validImageParts: ValidatedVisionImage[] = [];
  const capped = rawImages.slice(0, 8);
  for (let i = 0; i < capped.length; i++) {
    const item = capped[i];
    if (item?.dataUrl) {
      const parsed = parseDataUrlImage(item.dataUrl);
      if (parsed) {
        validImageParts.push({
          index: typeof item.index === 'number' ? item.index : i,
          hash: item.hash || hashPayload(parsed.data.slice(0, 4096)),
          inlineData: parsed,
        });
      }
    }
  }
  return validImageParts;
}

export async function resolveVisionImages(
  rawImages: VisionImageInput[] = []
): Promise<{ images: ValidatedVisionImage[]; invalidCount: number }> {
  const capped = rawImages.slice(0, 8);
  const validImageParts: ValidatedVisionImage[] = [];
  let invalidCount = 0;

  for (let i = 0; i < capped.length; i++) {
    const item = capped[i];
    const idx = typeof item?.index === 'number' ? item.index : i;

    if (item?.dataUrl) {
      const parsed = parseDataUrlImage(item.dataUrl);
      if (parsed) {
        validImageParts.push({
          index: idx,
          hash: item.hash || hashPayload(parsed.data.slice(0, 4096)),
          inlineData: parsed,
        });
        continue;
      }
      invalidCount += 1;
    }

    if (item?.url && isTrustedMediaUrl(item.url)) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        const resp = await fetch(item.url, { signal: controller.signal });
        clearTimeout(timer);
        if (resp.ok) {
          const arrBuf = await resp.arrayBuffer();
          if (arrBuf.byteLength > 0 && arrBuf.byteLength <= 4 * 1024 * 1024) {
            const buf = Buffer.from(arrBuf);
            const verifiedMime = detectMagicImageMimeFromBuffer(buf);
            if (verifiedMime) {
              const base64Data = buf.toString('base64');
              validImageParts.push({
                index: idx,
                hash: item.hash || hashPayload(base64Data.slice(0, 4096)),
                inlineData: { mimeType: verifiedMime, data: base64Data },
              });
              continue;
            }
          }
        }
      } catch {
        // Count as invalid/unreachable below
      }
      invalidCount += 1;
    }
  }

  return { images: validImageParts, invalidCount };
}

function sanitizeImageAssignments(
  raw: Array<{ index: number; role: string; caption?: string }> | undefined
): Array<{ index: number; role: ProductImageRole; caption: string }> {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => ({
    index: Number(item.index),
    role: (IMAGE_ROLES as readonly string[]).includes(item.role)
      ? (item.role as ProductImageRole)
      : 'Other Images',
    caption: typeof item.caption === 'string' ? item.caption.slice(0, 140) : '',
  }));
}

export async function analyzeUploadedImagesWithVision(
  ai: GoogleGenAI,
  images: ValidatedVisionImage[],
  availableCategories: CategoryHint[],
  videoKeyframes: ValidatedVisionImage[] = []
): Promise<ImageOnlyVisionAnalysisOutput & { cacheHit: boolean }> {
  const mediaHashKey = hashPayload(
    JSON.stringify({
      imgs: images.map((im) => im.hash || im.inlineData.data.slice(0, 1024)),
      kf: videoKeyframes.map((k) => k.hash || k.inlineData.data.slice(0, 1024)),
      cats: availableCategories.map((c) => c.slug),
    })
  );

  const cached = visionCache.get(mediaHashKey);
  if (cached) {
    aiRuntimeMetrics.cacheHits += 1;
    return { ...cached, cacheHit: true };
  }
  aiRuntimeMetrics.cacheMisses += 1;

  const promptText = `You are the NikZorah Fabric visual merchandising inspector.
Analyze ONLY the uploaded product photograph(s) / keyframes to identify visible garment or timepiece characteristics.

STRICT VISUAL EVIDENCE & MATERIAL HONESTY RULES (NON-NEGOTIABLE):
1. NEVER claim unconfirmed fabric names or material quality solely from a photo:
   - Do NOT state that a garment is "100% Pure Silk", "Velvet Micro 9000", "Swiss Voile Lawn", "Khaddar", "Cotton", "Chiffon", or "Linen", and do NOT claim GSM, thread count, or "premium/luxury/high-grade material quality" from pixels alone.
   - Instead, in visualObservations.visibleFabricAppearance, describe ONLY visible surface texture, sheen, drape, opacity, or weave appearance cautiously.
   - Always include direct confirmation questions in visualObservations.unconfirmedQuestions asking the administrator to confirm exact fabric composition, piece count, and quality specs.
2. IDENTIFY VISIBLE CHARACTERISTICS ACCURATELY:
   - clothingType, colors, visibleEmbroidery, printedPatterns, designStyle, neckDesign, sleeveDesign, dupattaAppearance, trouserAppearance, presentationStyle ("Model Shoot", "Flat Lay", "Folded Pack", "Close-up").
   - Mark any unseen garment part as "Not visible in uploaded images" or "Unknown".
3. IMAGE ROLE ASSIGNMENT:
   - Assign each uploaded image index (${images.map((p) => p.index).join(', ')}) exactly one role from:
     "Main Product Image", "Front View", "Back View", "Shirt Details", "Embroidery Close-up", "Dupatta", "Trouser", "Model Wearing", "Other Images".
   - Pick the clearest full-product hero photo as "Main Product Image".
4. CATEGORY & TAG SUGGESTIONS:
   - Pick closest categorySlug from availableCategories: ${JSON.stringify(availableCategories)}.
`;

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
    { text: promptText },
  ];
  for (const img of images) {
    parts.push({ text: `Uploaded Image Index ${img.index}:` });
    parts.push({ inlineData: img.inlineData });
  }
  for (let i = 0; i < videoKeyframes.length; i++) {
    parts.push({ text: `Video Preview Frame ${i + 1}:` });
    parts.push({ inlineData: videoKeyframes[i].inlineData });
  }

  const response = await generateContentWithVisionFallback(ai, {
    model: 'gemini-4-hydrogen',
    contents: [{ role: 'user', parts }],
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          visualObservations: {
            type: Type.OBJECT,
            properties: {
              clothingType: { type: Type.STRING },
              visibleFabricAppearance: { type: Type.STRING },
              colors: { type: Type.ARRAY, items: { type: Type.STRING } },
              visibleEmbroidery: { type: Type.STRING },
              printedPatterns: { type: Type.STRING },
              designStyle: { type: Type.STRING },
              neckDesign: { type: Type.STRING },
              sleeveDesign: { type: Type.STRING },
              dupattaAppearance: { type: Type.STRING },
              trouserAppearance: { type: Type.STRING },
              presentationStyle: { type: Type.STRING },
              unconfirmedQuestions: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: [
              'clothingType',
              'visibleFabricAppearance',
              'colors',
              'visibleEmbroidery',
              'printedPatterns',
              'designStyle',
              'neckDesign',
              'sleeveDesign',
              'dupattaAppearance',
              'trouserAppearance',
              'presentationStyle',
              'unconfirmedQuestions',
            ],
          },
          imageAssignments: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                index: { type: Type.INTEGER },
                role: { type: Type.STRING },
                caption: { type: Type.STRING },
              },
              required: ['index', 'role', 'caption'],
            },
          },
          suggestedTitleEn: { type: Type.STRING },
          suggestedCategorySlug: { type: Type.STRING },
          suggestedSubcategorySlug: { type: Type.STRING },
          suggestedSubcategories: { type: Type.ARRAY, items: { type: Type.STRING } },
          suggestedTags: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: [
          'visualObservations',
          'imageAssignments',
          'suggestedTitleEn',
          'suggestedCategorySlug',
          'suggestedSubcategorySlug',
          'suggestedSubcategories',
          'suggestedTags',
        ],
      },
    },
  });

  const parsed = safeParseGeminiJson<ImageOnlyVisionAnalysisOutput>(
    response.text,
    'analyzeUploadedImagesWithVision'
  );
  const normalized: ImageOnlyVisionAnalysisOutput = {
    visualObservations: parsed.visualObservations,
    imageAssignments: sanitizeImageAssignments(parsed.imageAssignments),
    suggestedTitleEn: parsed.suggestedTitleEn || '',
    suggestedCategorySlug: parsed.suggestedCategorySlug || 'fabrics',
    suggestedSubcategorySlug: parsed.suggestedSubcategorySlug || '',
    suggestedSubcategories: Array.isArray(parsed.suggestedSubcategories)
      ? parsed.suggestedSubcategories
      : [],
    suggestedTags: Array.isArray(parsed.suggestedTags) ? parsed.suggestedTags : [],
  };

  setLru(visionCache, mediaHashKey, normalized);
  return { ...normalized, cacheHit: false };
}

export interface VisionMediaInput {
  index: number;
  dataUrl?: string;
  name?: string;
  label?: string;
  hash?: string;
}

export interface ValidatedVisionVideo {
  index: number;
  name: string;
  inlineData: {
    mimeType: string;
    data: string;
  };
}

export function parseDataUrlVideo(dataUrl: string): { mimeType: string; data: string } | null {
  if (typeof dataUrl !== 'string') return null;
  const match = dataUrl.match(/^data:(video\/(?:mp4|webm));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) return null;
  const mimeType = match[1].toLowerCase();
  const base64Data = match[2];
  if (base64Data.length > 8_000_000) return null;
  return { mimeType, data: base64Data };
}

export function validateVisionVideos(rawVideos: VisionMediaInput[] = []): ValidatedVisionVideo[] {
  const valid: ValidatedVisionVideo[] = [];
  const capped = rawVideos.slice(0, 2);
  for (let i = 0; i < capped.length; i++) {
    const item = capped[i];
    if (item?.dataUrl) {
      const parsed = parseDataUrlVideo(item.dataUrl);
      if (parsed) {
        valid.push({
          index: typeof item.index === 'number' ? item.index : i,
          name: item.name || `video_${i + 1}`,
          inlineData: parsed,
        });
      }
    }
  }
  return valid;
}

function ensureUniqueSku(candidate: string | undefined, existingSkus: string[], categorySlug: string): string {
  const normalizedExisting = new Set(
    existingSkus.map((s) => String(s || '').trim().toUpperCase()).filter(Boolean)
  );
  const cleanCandidate = String(candidate || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);

  if (cleanCandidate && cleanCandidate.length >= 4 && !normalizedExisting.has(cleanCandidate)) {
    return cleanCandidate;
  }

  const prefix = categorySlug === 'watches' ? 'NZ-WT' : 'NZ-FB';
  for (let attempt = 0; attempt < 20; attempt++) {
    const num = Math.floor(1000 + Math.random() * 9000);
    const nextSku = `${prefix}-${num}`;
    if (!normalizedExisting.has(nextSku)) return nextSku;
  }
  return `${prefix}-${Date.now().toString().slice(-6)}`;
}

async function parseSupplierDetailsStage(
  ai: GoogleGenAI,
  supplierDetails: string,
  availableCategories: CategoryHint[]
): Promise<Record<string, unknown>> {
  if (!supplierDetails.trim()) {
    return {
      titleEn: '',
      titleUr: '',
      brand: '',
      collectionName: '',
      season: '',
      categorySlug: availableCategories[0]?.slug || 'fabrics',
      subcategorySlug: '',
      subcategorySuggestions: [],
      productType: '',
      pieceType: '',
      sku: '',
      tags: [],
      colors: [],
      shirtFabric: '',
      dupattaFabric: '',
      trouserFabric: '',
      fabric: '',
      fabricQuality: '',
      fabricDetails: '',
      fabricMeasurements: '',
      neckDesign: '',
      embroideryDetails: '',
      sleevesDetails: '',
      frontDesign: '',
      backDesign: '',
      dupattaDesign: '',
      trouserDesign: '',
      components: '',
      careInstructions: '',
      wholesalePrice: null,
      retailPrice: null,
      resellerPrice: null,
      discountPrice: null,
      stockQuantity: null,
    };
  }

  const prompt = `You are the NikZorah Fabric catalog data parser.
Parse ONLY the provided Supplier Details text (which may be English, Urdu اردو, Roman Urdu, or WhatsApp supplier copy-paste) into clean structured JSON.

STRICT ACCURACY RULES:
- NEVER invent prices, stock quantities, fabric compositions, measurements, or brand names if NOT explicitly written in the text.
- Leave missing numeric prices/stock as null, and missing text fields as "".
- Fix minor spelling typos only without changing factual meaning.
- Choose closest categorySlug from: ${JSON.stringify(availableCategories)}.

Supplier Details Text:
${supplierDetails}`;

  const response = await generateContentWithVisionFallback(ai, {
    model: 'gemini-3.1-flash-lite',
    contents: prompt,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          titleEn: { type: Type.STRING },
          titleUr: { type: Type.STRING },
          brand: { type: Type.STRING },
          collectionName: { type: Type.STRING },
          season: { type: Type.STRING },
          categorySlug: { type: Type.STRING },
          subcategorySlug: { type: Type.STRING },
          subcategorySuggestions: { type: Type.ARRAY, items: { type: Type.STRING } },
          productType: { type: Type.STRING },
          pieceType: { type: Type.STRING },
          sku: { type: Type.STRING },
          tags: { type: Type.ARRAY, items: { type: Type.STRING } },
          colors: { type: Type.ARRAY, items: { type: Type.STRING } },
          shirtFabric: { type: Type.STRING },
          dupattaFabric: { type: Type.STRING },
          trouserFabric: { type: Type.STRING },
          fabric: { type: Type.STRING },
          fabricQuality: { type: Type.STRING },
          fabricDetails: { type: Type.STRING },
          fabricMeasurements: { type: Type.STRING },
          neckDesign: { type: Type.STRING },
          embroideryDetails: { type: Type.STRING },
          sleevesDetails: { type: Type.STRING },
          frontDesign: { type: Type.STRING },
          backDesign: { type: Type.STRING },
          dupattaDesign: { type: Type.STRING },
          trouserDesign: { type: Type.STRING },
          components: { type: Type.STRING },
          careInstructions: { type: Type.STRING },
          wholesalePrice: { type: Type.NUMBER, nullable: true },
          retailPrice: { type: Type.NUMBER, nullable: true },
          resellerPrice: { type: Type.NUMBER, nullable: true },
          discountPrice: { type: Type.NUMBER, nullable: true },
          stockQuantity: { type: Type.NUMBER, nullable: true },
        },
        required: ['titleEn', 'titleUr', 'categorySlug'],
      },
    },
  });

  return safeParseGeminiJson<Record<string, unknown>>(response.text, 'parseSupplierDetailsStage');
}

async function generateBilingualCopySeoAndAuditStage(
  ai: GoogleGenAI,
  params: {
    supplierDetails: string;
    extractedFields: Record<string, unknown>;
    visualObservations?: AiVisualAnalysisResult;
  }
): Promise<{
  descriptions: AiGeneratedDescriptions;
  seo: ProductSeoMeta;
  conflicts: string[];
  missingEssentialInfo: string[];
  titleEn?: string;
  titleUr?: string;
}> {
  const prompt = `You are the NikZorah Fabric senior merchandiser & bilingual SEO copywriter (English + Pakistani Urdu اردو).
Given the Vision observations and parsed Supplier Details below:
1. Check for ANY factual conflicts between Supplier Details and visual observations (e.g., supplier claims plain sleeves while visual shows embroidery, or color mismatch). Put discrepancies in conflicts[] (empty [] if none).
2. List genuinely missing essential commercial/material fields (e.g., "Retail Price", "Stock Quantity", "Confirmed Fabric Material", "Brand") in missingEssentialInfo[].
3. Provide polished, non-fabricated titleEn & titleUr if missing from supplier details (never invent fabric names!).
4. Generate luxury bilingual descriptions (EN + اردو using authentic fashion Urdu terms like ان سٹچڈ سوٹ، قمیض، دوپٹہ، ٹراؤزر، نفیس کڑھائی):
   - shortEn & shortUr (<= 520 chars each)
   - fullEn & fullUr (<= 2800 chars each, using only confirmed specs + clearly framed visible details)
   - marketingEn & marketingUr (<= 2000 chars each)
5. Generate bilingual SEO metadata: titleEn, titleUr (<= 65 chars), descriptionEn, descriptionUr (<= 160 chars), keywordsEn (5-8 tags), keywordsUr (5-8 Urdu tags).

Visual Observations:
${JSON.stringify(params.visualObservations || {})}

Parsed Supplier Fields:
${JSON.stringify(params.extractedFields)}

Raw Supplier Text:
${params.supplierDetails.slice(0, 3000)}`;

  const response = await generateContentWithVisionFallback(ai, {
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          titleEn: { type: Type.STRING },
          titleUr: { type: Type.STRING },
          conflicts: { type: Type.ARRAY, items: { type: Type.STRING } },
          missingEssentialInfo: { type: Type.ARRAY, items: { type: Type.STRING } },
          descriptions: {
            type: Type.OBJECT,
            properties: {
              shortEn: { type: Type.STRING },
              shortUr: { type: Type.STRING },
              fullEn: { type: Type.STRING },
              fullUr: { type: Type.STRING },
              marketingEn: { type: Type.STRING },
              marketingUr: { type: Type.STRING },
            },
            required: ['shortEn', 'shortUr', 'fullEn', 'fullUr', 'marketingEn', 'marketingUr'],
          },
          seo: {
            type: Type.OBJECT,
            properties: {
              titleEn: { type: Type.STRING },
              titleUr: { type: Type.STRING },
              descriptionEn: { type: Type.STRING },
              descriptionUr: { type: Type.STRING },
              keywordsEn: { type: Type.ARRAY, items: { type: Type.STRING } },
              keywordsUr: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['titleEn', 'titleUr', 'descriptionEn', 'descriptionUr', 'keywordsEn', 'keywordsUr'],
          },
        },
        required: ['titleEn', 'titleUr', 'conflicts', 'missingEssentialInfo', 'descriptions', 'seo'],
      },
    },
  });

  return safeParseGeminiJson<{
    descriptions: AiGeneratedDescriptions;
    seo: ProductSeoMeta;
    conflicts: string[];
    missingEssentialInfo: string[];
    titleEn?: string;
    titleUr?: string;
  }>(response.text, 'generateBilingualCopySeoAndAuditStage');
}

/**
 * Multi-stage parallel product analyzer with server LRU caching, conflict auditing,
 * and stage progress callbacks for background jobs.
 */
export async function analyzeProductImagesAndSupplierText(
  ai: GoogleGenAI,
  params: {
    supplierDetails: string;
    images: ValidatedVisionImage[];
    videos?: ValidatedVisionVideo[];
    videoKeyframes?: VisionMediaInput[];
    availableCategories: CategoryHint[];
    existingSkus?: string[];
    onStage?: (stageIndex: number, stageLabel: string, partial?: Record<string, unknown>) => void;
  }
): Promise<StagedFullProductOutput> {
  const {
    supplierDetails,
    images,
    videoKeyframes = [],
    availableCategories,
    existingSkus = [],
    onStage,
  } = params;

  const validatedKeyframes = validateVisionImages(videoKeyframes);
  const fullKey = hashPayload(
    JSON.stringify({
      supplierDetails: supplierDetails.trim(),
      images: images.map((i) => i.hash || i.inlineData.data.slice(0, 1024)),
      keyframes: validatedKeyframes.map((k) => k.hash || k.inlineData.data.slice(0, 1024)),
      cats: availableCategories.map((c) => c.slug),
    })
  );

  const cachedFull = fullProductCache.get(fullKey);
  if (cachedFull) {
    aiRuntimeMetrics.cacheHits += 1;
    const clonedExt = {
      ...cachedFull.extractedFields,
      sku: ensureUniqueSku(
        typeof cachedFull.extractedFields.sku === 'string' ? cachedFull.extractedFields.sku : '',
        existingSkus,
        String(cachedFull.extractedFields.categorySlug || 'fabrics')
      ),
    };
    return {
      ...cachedFull,
      extractedFields: clonedExt,
      cacheHit: true,
    };
  }
  aiRuntimeMetrics.cacheMisses += 1;

  const t0 = Date.now();
  onStage?.(2, 'Analyzing Product Images & Reading Supplier Details');

  // Parallel Stage A (Vision Analysis) + Stage B (Supplier Text Extraction)
  const [visionRes, parsedSupplier] = await Promise.all([
    images.length > 0 || validatedKeyframes.length > 0
      ? analyzeUploadedImagesWithVision(ai, images, availableCategories, validatedKeyframes)
      : Promise.resolve(null),
    parseSupplierDetailsStage(ai, supplierDetails, availableCategories),
  ]);

  const visionAndTextMs = Date.now() - t0;
  onStage?.(3, 'Generating Product Information', {
    visionResult: visionRes?.visualObservations,
    parsedResult: parsedSupplier,
  });

  // Merge preliminary category/title/colors from vision when supplier left them blank
  const mergedFields: Record<string, unknown> = { ...parsedSupplier };
  if (!mergedFields.categorySlug && visionRes?.suggestedCategorySlug) {
    mergedFields.categorySlug = visionRes.suggestedCategorySlug;
  }
  if (!mergedFields.subcategorySlug && visionRes?.suggestedSubcategorySlug) {
    mergedFields.subcategorySlug = visionRes.suggestedSubcategorySlug;
  }
  if ((!Array.isArray(mergedFields.colors) || mergedFields.colors.length === 0) && visionRes?.visualObservations?.colors) {
    mergedFields.colors = visionRes.visualObservations.colors;
  }
  if ((!Array.isArray(mergedFields.tags) || mergedFields.tags.length === 0) && visionRes?.suggestedTags) {
    mergedFields.tags = visionRes.suggestedTags;
  }

  const resolvedCat = String(mergedFields.categorySlug || availableCategories[0]?.slug || 'fabrics');
  mergedFields.categorySlug = resolvedCat;
  mergedFields.sku = ensureUniqueSku(
    typeof mergedFields.sku === 'string' ? mergedFields.sku : '',
    existingSkus,
    resolvedCat
  );

  // Stage C: Bilingual Copy (EN + UR), SEO Metadata (EN + UR), Conflict & Missing Audit
  const tCopyStart = Date.now();
  const auditAndCopy = await generateBilingualCopySeoAndAuditStage(ai, {
    supplierDetails,
    extractedFields: mergedFields,
    visualObservations: visionRes?.visualObservations,
  });
  const copyAndSeoMs = Date.now() - tCopyStart;

  if (!mergedFields.titleEn && auditAndCopy.titleEn) mergedFields.titleEn = auditAndCopy.titleEn;
  if (!mergedFields.titleEn && visionRes?.suggestedTitleEn) mergedFields.titleEn = visionRes.suggestedTitleEn;
  if (!mergedFields.titleUr && auditAndCopy.titleUr) mergedFields.titleUr = auditAndCopy.titleUr;

  const visualObservations: AiVisualAnalysisResult = {
    ...(visionRes?.visualObservations || {}),
    conflicts: Array.isArray(auditAndCopy.conflicts) ? auditAndCopy.conflicts : [],
    missingEssentialInfo: Array.isArray(auditAndCopy.missingEssentialInfo)
      ? auditAndCopy.missingEssentialInfo
      : [],
  };

  onStage?.(4, 'Preparing Product Preview', {
    generatedCopy: {
      descriptions: auditAndCopy.descriptions,
      seo: auditAndCopy.seo,
    },
  });

  const result: StagedFullProductOutput = {
    visualObservations,
    extractedFields: mergedFields,
    descriptions: auditAndCopy.descriptions,
    seo: auditAndCopy.seo,
    imageAssignments: visionRes?.imageAssignments || [],
    cacheHit: false,
    stageDurationsMs: {
      visionAndTextMs,
      copyAndSeoMs,
      totalMs: Date.now() - t0,
    },
  };

  setLru(fullProductCache, fullKey, result);
  return result;
}

export async function generateMissingProductTranslations(
  ai: GoogleGenAI,
  params: {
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
  }
): Promise<{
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
}> {
  const prompt = `You are the NikZorah Fabric bilingual translator (English <-> Pakistani Urdu اردو).
Fill ONLY the missing or empty language fields using the already-present counterpart text.
STRICT RULE: Keep every single already-filled field intact if you echo it, OR only return the missing translations faithfully without changing prices, SKUs, stock, or inventing new fabric materials.
Use natural Pakistani fashion Urdu (ان سٹچڈ سوٹ، قمیض، دوپٹہ، ٹراؤزر، نفیس کڑھائی).

Input Bilingual Fields:
${JSON.stringify(params)}`;

  const response = await generateContentWithVisionFallback(ai, {
    model: 'gemini-3.1-flash-lite',
    contents: prompt,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          titleEn: { type: Type.STRING },
          titleUr: { type: Type.STRING },
          shortEn: { type: Type.STRING },
          shortUr: { type: Type.STRING },
          fullEn: { type: Type.STRING },
          fullUr: { type: Type.STRING },
          marketingEn: { type: Type.STRING },
          marketingUr: { type: Type.STRING },
          seoTitleEn: { type: Type.STRING },
          seoTitleUr: { type: Type.STRING },
          seoDescEn: { type: Type.STRING },
          seoDescUr: { type: Type.STRING },
        },
      },
    },
  });

  const translated = safeParseGeminiJson<Record<string, string>>(
    response.text,
    'generateMissingProductTranslations'
  );
  return {
    titleEn: params.titleEn?.trim() || translated.titleEn || '',
    titleUr: params.titleUr?.trim() || translated.titleUr || '',
    shortEn: params.shortEn?.trim() || translated.shortEn || '',
    shortUr: params.shortUr?.trim() || translated.shortUr || '',
    fullEn: params.fullEn?.trim() || translated.fullEn || '',
    fullUr: params.fullUr?.trim() || translated.fullUr || '',
    marketingEn: params.marketingEn?.trim() || translated.marketingEn || '',
    marketingUr: params.marketingUr?.trim() || translated.marketingUr || '',
    seoTitleEn: params.seoTitleEn?.trim() || translated.seoTitleEn || '',
    seoTitleUr: params.seoTitleUr?.trim() || translated.seoTitleUr || '',
    seoDescEn: params.seoDescEn?.trim() || translated.seoDescEn || '',
    seoDescUr: params.seoDescUr?.trim() || translated.seoDescUr || '',
  };
}

export async function editProductWithAiInstruction(
  ai: GoogleGenAI,
  params: {
    command: string;
    productDraft: Record<string, unknown>;
    originalSupplierDetails: string;
  }
) {
  const prompt = `You are the NikZorah Fabric AI Product Editor.
Execute the administrator's editing command on the provided product data.

STRICT RULES:
1. Preserve ALL original factual product specifications, fabrics, prices, and details. Never invent unstated fabrics, material quality, prices, stock, or measurements.
2. Only modify the fields relevant to the requested command; return updated values cleanly and omit or leave unchanged any unrelated fields.
3. Maintain the refined Pakistani luxury retail tone of NikZorah Fabric.

Admin Command: "${params.command}"

Original Supplier Details (for factual verification):
${params.originalSupplierDetails.slice(0, 4000)}

Current Product Record:
${JSON.stringify(params.productDraft || {})}
`;

  const response = await generateContentWithVisionFallback(ai, {
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          summaryNote: { type: Type.STRING },
          nameEn: { type: Type.STRING, nullable: true },
          nameUr: { type: Type.STRING, nullable: true },
          shortDescriptionEn: { type: Type.STRING, nullable: true },
          shortDescriptionUr: { type: Type.STRING, nullable: true },
          descriptionEn: { type: Type.STRING, nullable: true },
          descriptionUr: { type: Type.STRING, nullable: true },
          marketingDescriptionEn: { type: Type.STRING, nullable: true },
          marketingDescriptionUr: { type: Type.STRING, nullable: true },
          shirtFabric: { type: Type.STRING, nullable: true },
          dupattaFabric: { type: Type.STRING, nullable: true },
          trouserFabric: { type: Type.STRING, nullable: true },
          fabric: { type: Type.STRING, nullable: true },
          fabricQuality: { type: Type.STRING, nullable: true },
          fabricDetails: { type: Type.STRING, nullable: true },
          fabricMeasurements: { type: Type.STRING, nullable: true },
          tags: { type: Type.ARRAY, items: { type: Type.STRING }, nullable: true },
        },
        required: ['summaryNote'],
      },
    },
  });

  return safeParseGeminiJson<Record<string, unknown>>(response.text, 'editProductWithAiInstruction');
}

export async function regenerateBilingualDescriptions(
  ai: GoogleGenAI,
  params: {
    productDraft: Record<string, unknown>;
    originalSupplierDetails: string;
  }
) {
  const prompt = `You are the NikZorah Fabric copywriter.
Regenerate three polished, luxury bilingual descriptions (English + Urdu اردو) strictly based on these confirmed product specifications. Never invent prices, stock, measurements, or unconfirmed fabrics/material quality.

Confirmed Product Data:
${JSON.stringify(params.productDraft || {})}

Original Supplier Details:
${params.originalSupplierDetails.slice(0, 3000)}
`;

  const response = await generateContentWithVisionFallback(ai, {
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          shortEn: { type: Type.STRING },
          shortUr: { type: Type.STRING },
          fullEn: { type: Type.STRING },
          fullUr: { type: Type.STRING },
          marketingEn: { type: Type.STRING },
          marketingUr: { type: Type.STRING },
        },
        required: ['shortEn', 'shortUr', 'fullEn', 'fullUr', 'marketingEn', 'marketingUr'],
      },
    },
  });

  return safeParseGeminiJson<AiGeneratedDescriptions>(
    response.text,
    'regenerateBilingualDescriptions'
  );
}
