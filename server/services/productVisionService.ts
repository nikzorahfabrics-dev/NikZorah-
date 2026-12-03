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

interface GeminiResponseDiagnostics {
  finishReason?: string;
  blockReason?: string;
  partCount?: number;
}

function inspectGeminiResponse(response: unknown): {
  text: string;
  diagnostics: GeminiResponseDiagnostics;
} {
  const resp = response as {
    text?: string;
    promptFeedback?: { blockReason?: string };
    candidates?: Array<{
      finishReason?: string;
      content?: {
        parts?: Array<{ text?: string; thought?: boolean }>;
      };
    }>;
  } | null;

  const firstCandidate = resp?.candidates?.[0];
  const parts = Array.isArray(firstCandidate?.content?.parts) ? firstCandidate.content.parts : [];
  const diagnostics: GeminiResponseDiagnostics = {
    finishReason: firstCandidate?.finishReason ? String(firstCandidate.finishReason) : undefined,
    blockReason: resp?.promptFeedback?.blockReason ? String(resp.promptFeedback.blockReason) : undefined,
    partCount: parts.length,
  };

  let text = typeof resp?.text === 'string' ? resp.text : '';
  if (!text.trim() && parts.length > 0) {
    text = parts
      .filter((p) => !p?.thought && typeof p?.text === 'string')
      .map((p) => p.text as string)
      .join('');
  }

  return { text, diagnostics };
}

function repairJsonStringControlCharsAndCommas(input: string): string {
  let out = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = false;
        out += ch;
        continue;
      }
      if (ch === '\n') {
        out += '\\n';
        continue;
      }
      if (ch === '\r') {
        out += '\\r';
        continue;
      }
      if (ch === '\t') {
        out += '\\t';
        continue;
      }
      const code = ch.charCodeAt(0);
      if (code < 0x20) {
        out += ' ';
        continue;
      }
      out += ch;
    } else {
      if (ch === '"') {
        inString = true;
        out += ch;
        continue;
      }
      if (ch === ',') {
        let j = i + 1;
        while (j < input.length && /\s/.test(input[j])) j++;
        if (j < input.length && (input[j] === '}' || input[j] === ']')) {
          continue;
        }
      }
      out += ch;
    }
  }

  return out;
}

function tryParseJsonCandidate<T>(candidate: string): T | null {
  if (!candidate) return null;
  try {
    return JSON.parse(candidate) as T;
  } catch {
    const repaired = repairJsonStringControlCharsAndCommas(candidate);
    if (repaired !== candidate) {
      try {
        return JSON.parse(repaired) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export function safeParseGeminiJson<T>(
  rawText: string | undefined,
  contextLabel: string,
  diagnostics?: GeminiResponseDiagnostics
): T {
  let cleaned = (rawText || '').replace(/^\uFEFF/, '').trim();
  const diagSuffix = diagnostics
    ? ` [finishReason=${diagnostics.finishReason || 'unknown'}${
        diagnostics.blockReason ? `, blockReason=${diagnostics.blockReason}` : ''
      }]`
    : '';

  if (!cleaned) {
    throw new ProductAiError({
      httpStatus: 502,
      errorCode: 'AI_INVALID_JSON_RESPONSE',
      userMessage: 'AI returned an empty response. Please retry.',
      retryable: true,
      rawMessage: `AI_INVALID_JSON_RESPONSE: Empty response in ${contextLabel}${diagSuffix}`,
    });
  }

  // Extract content inside markdown ```json ... ``` fences even when wrapped with prose
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenceMatch && fenceMatch[1]?.trim()) {
    const insideFence = fenceMatch[1].trim();
    const fromFence = tryParseJsonCandidate<T>(insideFence);
    if (fromFence !== null) return fromFence;
    cleaned = insideFence;
  }

  const direct = tryParseJsonCandidate<T>(cleaned);
  if (direct !== null) return direct;

  const firstObj = cleaned.indexOf('{');
  const lastObj = cleaned.lastIndexOf('}');
  if (firstObj >= 0 && lastObj > firstObj) {
    const objSlice = tryParseJsonCandidate<T>(cleaned.slice(firstObj, lastObj + 1));
    if (objSlice !== null) return objSlice;
  }

  const firstArr = cleaned.indexOf('[');
  const lastArr = cleaned.lastIndexOf(']');
  if (firstArr >= 0 && lastArr > firstArr) {
    const arrSlice = tryParseJsonCandidate<T>(cleaned.slice(firstArr, lastArr + 1));
    if (arrSlice !== null) return arrSlice;
  }

  throw new ProductAiError({
    httpStatus: 502,
    errorCode: 'AI_INVALID_JSON_RESPONSE',
    userMessage: 'AI returned an unexpected response format. Please retry.',
    retryable: true,
    rawMessage: `AI_INVALID_JSON_RESPONSE: Malformed JSON in ${contextLabel}${diagSuffix}: ${cleaned.slice(
      0,
      200
    )}`,
  });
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

function getDefaultGeminiTimeoutMs(): number {
  return process.env.VERCEL ? 22_000 : 32_000;
}

function getAlternateGeminiModel(model: string): string {
  return model === 'gemini-3.1-flash-lite' ? 'gemini-4-hydrogen' : 'gemini-3.1-flash-lite';
}

function resolveAttemptConfig(
  baseConfig: Parameters<GoogleGenAI['models']['generateContent']>[0]['config'],
  useModel: string
) {
  if (!baseConfig) return baseConfig;
  if (useModel === 'gemini-3.1-flash-lite') {
    return {
      ...baseConfig,
      thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
    };
  }
  if (useModel.startsWith('gemini-4-')) {
    const level = baseConfig.thinkingConfig?.thinkingLevel;
    const safeLevel = level === ThinkingLevel.MINIMAL || !level ? ThinkingLevel.LOW : level;
    return {
      ...baseConfig,
      thinkingConfig: { thinkingLevel: safeLevel },
    };
  }
  return baseConfig;
}

export async function generateContentWithVisionFallback(
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI['models']['generateContent']>[0],
  timeoutMs = getDefaultGeminiTimeoutMs()
) {
  const baseDelays = [0, 600, 1400];
  let lastClassified: ClassifiedGeminiError | null = null;
  let primaryNotFound = false;

  for (let attempt = 0; attempt < baseDelays.length; attempt++) {
    if (baseDelays[attempt] > 0) {
      const jitter = Math.floor(Math.random() * 200);
      await new Promise((r) => setTimeout(r, baseDelays[attempt] + jitter));
    }

    const alternateModel = getAlternateGeminiModel(params.model);
    const useModel = primaryNotFound
      ? alternateModel
      : attempt % 2 === 1
      ? alternateModel
      : params.model;
    const adjustedConfig = resolveAttemptConfig(params.config, useModel);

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

      const canFallbackOnModelError =
        classified.errorCode === 'GEMINI_MODEL_UNAVAILABLE' &&
        (params.model === 'gemini-4-hydrogen' || params.model === 'gemini-3.1-flash-lite') &&
        attempt === 0;

      if (attempt === 0 && classified.errorCode === 'GEMINI_MODEL_UNAVAILABLE') {
        primaryNotFound = true;
      }

      const willRetry = (classified.retryable || canFallbackOnModelError) && attempt < baseDelays.length - 1;
      if (willRetry) {
        const nextModel = primaryNotFound
          ? alternateModel
          : (attempt + 1) % 2 === 1
          ? alternateModel
          : params.model;
        console.warn('[GeminiVision] Attempt failed, retrying with fallback', {
          attempt: attempt + 1,
          model: useModel,
          nextModel,
          httpStatus: classified.httpStatus,
          errorCode: classified.errorCode,
          detail: classified.rawMessage.slice(0, 240),
        });
        continue;
      }

      console.error('[GeminiVision] API call failed', {
        attempt: attempt + 1,
        model: useModel,
        httpStatus: classified.httpStatus,
        errorCode: classified.errorCode,
        retryable: classified.retryable,
        detail: classified.rawMessage.slice(0, 320),
      });

      aiRuntimeMetrics.apiErrors += 1;
      aiRuntimeMetrics.lastError = `[${classified.errorCode}] ${classified.rawMessage}`.slice(0, 220);
      aiRuntimeMetrics.lastErrorAt = new Date().toISOString();
      throw new ProductAiError(classified);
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

export async function generateJsonWithVisionFallback<T>(
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI['models']['generateContent']>[0],
  contextLabel: string,
  options?: {
    timeoutMs?: number;
    validate?: (parsed: T) => void;
  }
): Promise<T> {
  const timeoutMs = options?.timeoutMs ?? getDefaultGeminiTimeoutMs();
  const baseDelays = [0, 600, 1400];
  let lastClassified: ClassifiedGeminiError | null = null;
  let primaryNotFound = false;

  for (let attempt = 0; attempt < baseDelays.length; attempt++) {
    if (baseDelays[attempt] > 0) {
      const jitter = Math.floor(Math.random() * 200);
      await new Promise((r) => setTimeout(r, baseDelays[attempt] + jitter));
    }

    const alternateModel = getAlternateGeminiModel(params.model);
    const useModel = primaryNotFound
      ? alternateModel
      : attempt % 2 === 1
      ? alternateModel
      : params.model;
    const adjustedConfig = resolveAttemptConfig(params.config, useModel);

    try {
      const response = await withTimeout(
        ai.models.generateContent({
          ...params,
          model: useModel,
          config: adjustedConfig,
        }),
        timeoutMs,
        `Gemini AI call (${contextLabel})`
      );
      const { text, diagnostics } = inspectGeminiResponse(response);
      const parsed = safeParseGeminiJson<T>(text, contextLabel, diagnostics);
      options?.validate?.(parsed);
      return parsed;
    } catch (err) {
      const classified = classifyGeminiApiError(err);
      lastClassified = classified;

      const canFallbackOnModelError =
        classified.errorCode === 'GEMINI_MODEL_UNAVAILABLE' &&
        (params.model === 'gemini-4-hydrogen' || params.model === 'gemini-3.1-flash-lite') &&
        attempt === 0;

      if (attempt === 0 && classified.errorCode === 'GEMINI_MODEL_UNAVAILABLE') {
        primaryNotFound = true;
      }

      const willRetry = (classified.retryable || canFallbackOnModelError) && attempt < baseDelays.length - 1;
      if (willRetry) {
        const nextModel = primaryNotFound
          ? alternateModel
          : (attempt + 1) % 2 === 1
          ? alternateModel
          : params.model;
        console.warn('[GeminiVision] Attempt failed, retrying with fallback', {
          contextLabel,
          attempt: attempt + 1,
          model: useModel,
          nextModel,
          httpStatus: classified.httpStatus,
          errorCode: classified.errorCode,
          detail: classified.rawMessage.slice(0, 240),
        });
        continue;
      }

      console.error('[GeminiVision] API call failed', {
        contextLabel,
        attempt: attempt + 1,
        model: useModel,
        httpStatus: classified.httpStatus,
        errorCode: classified.errorCode,
        retryable: classified.retryable,
        detail: classified.rawMessage.slice(0, 320),
      });

      aiRuntimeMetrics.apiErrors += 1;
      aiRuntimeMetrics.lastError = `[${classified.errorCode}] ${classified.rawMessage}`.slice(0, 220);
      aiRuntimeMetrics.lastErrorAt = new Date().toISOString();
      throw new ProductAiError(classified);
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

  const promptText = `You are the NikZorah product media organizer.
Inspect ONLY the uploaded product photograph(s) / keyframes to assign gallery roles and summarize strictly visible photo framing.

STRICT RULES (NON-NEGOTIABLE):
1. NEVER guess, assume, or invent fabric names, material quality, brand names, collection names, measurements, prices, stock, or product specs from images.
2. NEVER generate follow-up questions, prompts, or missing-info questionnaires.
3. Describe ONLY strictly visual photo traits cautiously in visualObservations (e.g. presentationStyle like "Model Shoot", "Flat Lay", "Close-up", visible pattern or garment layout). Use "" for anything unclear.
4. IMAGE ROLE ASSIGNMENT ONLY:
   - Assign each uploaded image index (${images.map((p) => p.index).join(', ')}) one role from:
     "Main Product Image", "Front View", "Back View", "Shirt Details", "Embroidery Close-up", "Dupatta", "Trouser", "Model Wearing", "Other Images".
   - Pick the clearest full-product photo as "Main Product Image".
   - Keep caption as a short plain-English photo label (e.g. "Front view photo").`;

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
    { text: promptText },
  ];
  for (const img of images) {
    parts.push({ text: `Uploaded Image Index ${img.index}:` });
    parts.push({ inlineData: img.inlineData });
  }
  const maxKeyframes = Math.max(0, 8 - images.length);
  const cappedKeyframes = videoKeyframes.slice(0, maxKeyframes);
  for (let i = 0; i < cappedKeyframes.length; i++) {
    parts.push({ text: `Video Preview Frame ${i + 1}:` });
    parts.push({ inlineData: cappedKeyframes[i].inlineData });
  }

  const parsed = await generateJsonWithVisionFallback<Partial<ImageOnlyVisionAnalysisOutput>>(
    ai,
    {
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
          },
          required: ['visualObservations', 'imageAssignments'],
        },
      },
    },
    'analyzeUploadedImagesWithVision'
  );
  const rawObs = (parsed.visualObservations || {}) as AiVisualAnalysisResult;
  const cleanObs: AiVisualAnalysisResult = {
    clothingType: typeof rawObs.clothingType === 'string' ? rawObs.clothingType : '',
    visibleFabricAppearance: typeof rawObs.visibleFabricAppearance === 'string' ? rawObs.visibleFabricAppearance : '',
    colors: Array.isArray(rawObs.colors) ? rawObs.colors.map(String).filter(Boolean) : [],
    visibleEmbroidery: typeof rawObs.visibleEmbroidery === 'string' ? rawObs.visibleEmbroidery : '',
    printedPatterns: typeof rawObs.printedPatterns === 'string' ? rawObs.printedPatterns : '',
    designStyle: typeof rawObs.designStyle === 'string' ? rawObs.designStyle : '',
    neckDesign: typeof rawObs.neckDesign === 'string' ? rawObs.neckDesign : '',
    sleeveDesign: typeof rawObs.sleeveDesign === 'string' ? rawObs.sleeveDesign : '',
    dupattaAppearance: typeof rawObs.dupattaAppearance === 'string' ? rawObs.dupattaAppearance : '',
    trouserAppearance: typeof rawObs.trouserAppearance === 'string' ? rawObs.trouserAppearance : '',
    presentationStyle: typeof rawObs.presentationStyle === 'string' ? rawObs.presentationStyle : '',
  };
  const normalized: ImageOnlyVisionAnalysisOutput = {
    visualObservations: cleanObs,
    imageAssignments: sanitizeImageAssignments(parsed.imageAssignments),
    suggestedTitleEn: '',
    suggestedCategorySlug: '',
    suggestedSubcategorySlug: '',
    suggestedSubcategories: [],
    suggestedTags: [],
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

function buildCombinedAdminInput(params: {
  productTitle?: string;
  productDescription?: string;
  supplierDetails?: string;
}): string {
  const title = typeof params.productTitle === 'string' ? params.productTitle.trim() : '';
  const desc = typeof params.productDescription === 'string' ? params.productDescription.trim() : '';
  const legacy = typeof params.supplierDetails === 'string' ? params.supplierDetails.trim() : '';
  if (title || desc) {
    const parts: string[] = [];
    if (title) parts.push(`Product Title: ${title}`);
    if (desc) parts.push(`Product Description:\n${desc}`);
    return parts.join('\n\n').trim();
  }
  return legacy;
}

async function parseSupplierDetailsStage(
  ai: GoogleGenAI,
  params: {
    productTitle?: string;
    productDescription?: string;
    supplierDetails?: string;
    availableCategories: CategoryHint[];
  }
): Promise<Record<string, unknown>> {
  const { productTitle = '', availableCategories } = params;
  const combinedInput = buildCombinedAdminInput(params);
  const cleanTitle = productTitle.trim();

  if (!combinedInput) {
    return {
      titleEn: '',
      titleUr: '',
      brand: '',
      collectionName: '',
      season: '',
      categorySlug: '',
      subcategorySlug: '',
      subcategorySuggestions: [],
      productType: '',
      pieceType: '',
      sku: '',
      tags: [],
      colors: [],
      features: [],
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
      retailPrice: null,
      discountPrice: null,
      stockQuantity: null,
    };
  }

  const prompt = `You are a strict factual bilingual product parser for NikZorah E-Commerce (English + Urdu).
Read ONLY the admin's Product Title and Product Description below.

STRICT NON-FABRICATION RULES (NON-NEGOTIABLE):
- Preserve the admin's Product Title meaning faithfully.
  * titleEn: Clean, natural English title (translate if admin wrote in Urdu/Roman Urdu).
  * titleUr: Clean, natural Pakistani Urdu (اردو) title (preserve if written in Urdu, or translate faithfully from the title).
- NEVER invent, guess, or assume ANY missing detail: no invented brand, collection, season, SKU, color, fabric composition, silk purity, yardage/measurements, components, tags, prices, or stock quantity.
- Extract optional fields ONLY when explicitly stated in the admin's input. Leave missing text fields as "", missing arrays as [], and OMIT retailPrice, discountPrice, and stockQuantity completely unless a specific numeric value is explicitly written in the admin's input.
- Only set categorySlug from availableCategories if the admin's text clearly specifies that category; otherwise leave categorySlug as "".
- Extract concise bullet-style facts into features[] strictly from what the admin wrote.
- Return valid JSON matching the schema only.

Available Categories: ${JSON.stringify(availableCategories)}
${cleanTitle ? `Admin Product Title: ${cleanTitle}\n` : ''}
Admin Input:
${combinedInput}`;

  const parsed = await generateJsonWithVisionFallback<Record<string, unknown>>(
    ai,
    {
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
            features: { type: Type.ARRAY, items: { type: Type.STRING } },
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
            retailPrice: { type: Type.NUMBER },
            discountPrice: { type: Type.NUMBER },
            stockQuantity: { type: Type.NUMBER },
          },
          required: ['titleEn', 'titleUr'],
        },
      },
    },
    'parseSupplierDetailsStage'
  );

  return {
    ...parsed,
    retailPrice: typeof parsed.retailPrice === 'number' && Number.isFinite(parsed.retailPrice) ? parsed.retailPrice : null,
    discountPrice:
      typeof parsed.discountPrice === 'number' && Number.isFinite(parsed.discountPrice) ? parsed.discountPrice : null,
    stockQuantity:
      typeof parsed.stockQuantity === 'number' && Number.isFinite(parsed.stockQuantity) ? parsed.stockQuantity : null,
  };
}

async function generateStrictBilingualCopyAndSeoStage(
  ai: GoogleGenAI,
  params: {
    productTitle?: string;
    productDescription?: string;
    combinedInput: string;
    extractedFields: Record<string, unknown>;
    visualObservations?: AiVisualAnalysisResult;
  }
): Promise<{
  descriptions: AiGeneratedDescriptions;
  seo: ProductSeoMeta;
  features: string[];
  conflicts: string[];
  missingEssentialInfo: string[];
  titleEn?: string;
  titleUr?: string;
}> {
  const hasVisual = Boolean(
    params.visualObservations &&
      (params.visualObservations.clothingType ||
        params.visualObservations.visibleEmbroidery ||
        params.visualObservations.printedPatterns ||
        params.visualObservations.designStyle ||
        (params.visualObservations.colors && params.visualObservations.colors.length > 0))
  );

  if (!params.combinedInput.trim() && !hasVisual) {
    return {
      titleEn: '',
      titleUr: '',
      features: [],
      conflicts: [],
      missingEssentialInfo: [],
      descriptions: {
        shortEn: '',
        shortUr: '',
        fullEn: '',
        fullUr: '',
        marketingEn: '',
        marketingUr: '',
      },
      seo: {
        titleEn: '',
        titleUr: '',
        descriptionEn: '',
        descriptionUr: '',
        keywordsEn: [],
        keywordsUr: [],
      },
    };
  }

  const prompt = `You are a bilingual product catalog writer for NikZorah E-Commerce (English + Pakistani Urdu اردو).
Organize and structure the product title, description, highlights, and SEO in BOTH English and Urdu strictly from:
(1) The admin's Product Title and Product Description below (primary factual source), and
(2) Clearly visible styling/appearance observations from uploaded product images/videos (only if clearly visible).

STRICT RULES (NON-NEGOTIABLE):
1. USE ONLY CONFIRMED INFO: Do NOT invent, guess, or assume unstated fabric composition, silk purity, GSM, yardage/measurements, prices, stock quantities, brands, collection names, or extra variants.
2. PRESERVE PRODUCT TITLE:
   - Keep the factual meaning of the admin's Product Title intact while polishing capitalization/clarity if needed.
   - Generate titleEn (clean English) and titleUr (natural Pakistani Urdu اردو).
3. ORGANIZED BILINGUAL DESCRIPTIONS (English & Urdu):
   - descriptions.shortEn & descriptions.shortUr: 1-2 short, clear sentences summarizing the product (<= 300 chars each).
   - descriptions.fullEn & descriptions.fullUr: Well-organized, clean, easy-to-read description presenting the admin's supplied details cleanly in both languages (<= 1500 chars each).
   - descriptions.marketingEn & descriptions.marketingUr: Clean, authentic social caption in English and Urdu grounded only in real details (<= 600 chars each).
   - features: 3 to 8 crisp factual bullet points in English from the provided details / clearly visible media traits.
4. BILINGUAL SEO:
   - seo.titleEn (<= 65 chars) & seo.titleUr (<= 70 chars)
   - seo.descriptionEn (<= 160 chars) & seo.descriptionUr (<= 180 chars)
   - seo.keywordsEn (3-8 English tags) & seo.keywordsUr (3-8 Urdu tags)
5. ZERO FOLLOW-UP QUESTIONS:
   - Never ask questions, request missing specs, or emit confirmation warnings.

Admin Product Title: ${params.productTitle || '(not separately supplied)'}
Admin Product Description:
${(params.productDescription || params.combinedInput).slice(0, 3500)}

Extracted Confirmed Fields:
${JSON.stringify(params.extractedFields)}

Clearly Visible Media Observations:
${JSON.stringify(params.visualObservations || {})}

Return strictly valid JSON only.`;

  const parsed = await generateJsonWithVisionFallback<{
    titleEn?: string;
    titleUr?: string;
    features?: string[];
    descriptions?: {
      shortEn?: string;
      shortUr?: string;
      fullEn?: string;
      fullUr?: string;
      marketingEn?: string;
      marketingUr?: string;
    };
    seo?: {
      titleEn?: string;
      titleUr?: string;
      descriptionEn?: string;
      descriptionUr?: string;
      keywordsEn?: string[];
      keywordsUr?: string[];
    };
  }>(
    ai,
    {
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
            features: { type: Type.ARRAY, items: { type: Type.STRING } },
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
          required: ['titleEn', 'titleUr', 'features', 'descriptions', 'seo'],
        },
      },
    },
    'generateStrictBilingualCopyAndSeoStage'
  );

  return {
    titleEn: typeof parsed.titleEn === 'string' ? parsed.titleEn.trim() : '',
    titleUr: typeof parsed.titleUr === 'string' ? parsed.titleUr.trim() : '',
    features: Array.isArray(parsed.features)
      ? parsed.features.map((f) => String(f || '').trim()).filter(Boolean).slice(0, 12)
      : [],
    conflicts: [],
    missingEssentialInfo: [],
    descriptions: {
      shortEn: typeof parsed.descriptions?.shortEn === 'string' ? parsed.descriptions.shortEn.trim() : '',
      shortUr: typeof parsed.descriptions?.shortUr === 'string' ? parsed.descriptions.shortUr.trim() : '',
      fullEn: typeof parsed.descriptions?.fullEn === 'string' ? parsed.descriptions.fullEn.trim() : '',
      fullUr: typeof parsed.descriptions?.fullUr === 'string' ? parsed.descriptions.fullUr.trim() : '',
      marketingEn:
        typeof parsed.descriptions?.marketingEn === 'string' ? parsed.descriptions.marketingEn.trim() : '',
      marketingUr:
        typeof parsed.descriptions?.marketingUr === 'string' ? parsed.descriptions.marketingUr.trim() : '',
    },
    seo: {
      titleEn: typeof parsed.seo?.titleEn === 'string' ? parsed.seo.titleEn.trim() : '',
      titleUr: typeof parsed.seo?.titleUr === 'string' ? parsed.seo.titleUr.trim() : '',
      descriptionEn: typeof parsed.seo?.descriptionEn === 'string' ? parsed.seo.descriptionEn.trim() : '',
      descriptionUr: typeof parsed.seo?.descriptionUr === 'string' ? parsed.seo.descriptionUr.trim() : '',
      keywordsEn: Array.isArray(parsed.seo?.keywordsEn)
        ? parsed.seo.keywordsEn.map((k) => String(k || '').trim()).filter(Boolean).slice(0, 16)
        : [],
      keywordsUr: Array.isArray(parsed.seo?.keywordsUr)
        ? parsed.seo.keywordsUr.map((k) => String(k || '').trim()).filter(Boolean).slice(0, 16)
        : [],
    },
  };
}

/**
 * Multi-stage parallel product analyzer with server LRU caching and stage progress callbacks.
 * Accepts admin's simplified 2 fields (productTitle + productDescription) + uploaded media,
 * outputting clean bilingual (English + Urdu) title, organized description, and SEO without fabricating specs.
 */
export async function analyzeProductImagesAndSupplierText(
  ai: GoogleGenAI,
  params: {
    productTitle?: string;
    productDescription?: string;
    supplierDetails?: string;
    images: ValidatedVisionImage[];
    videos?: ValidatedVisionVideo[];
    videoKeyframes?: VisionMediaInput[];
    availableCategories: CategoryHint[];
    existingSkus?: string[];
    onStage?: (stageIndex: number, stageLabel: string, partial?: Record<string, unknown>) => void;
  }
): Promise<StagedFullProductOutput> {
  const {
    productTitle = '',
    productDescription = '',
    supplierDetails = '',
    images,
    videoKeyframes = [],
    availableCategories,
    onStage,
  } = params;

  const combinedInput = buildCombinedAdminInput({ productTitle, productDescription, supplierDetails });
  const maxKeyframes = Math.max(0, 8 - images.length);
  const validatedKeyframes = validateVisionImages(videoKeyframes).slice(0, maxKeyframes);
  const fullKey = hashPayload(
    JSON.stringify({
      version: 'bilingual-2field-v3',
      productTitle: productTitle.trim(),
      productDescription: productDescription.trim(),
      combinedInput,
      images: images.map((i) => i.hash || i.inlineData.data.slice(0, 1024)),
      keyframes: validatedKeyframes.map((k) => k.hash || k.inlineData.data.slice(0, 1024)),
      cats: availableCategories.map((c) => c.slug),
    })
  );

  const cachedFull = fullProductCache.get(fullKey);
  if (cachedFull) {
    aiRuntimeMetrics.cacheHits += 1;
    return {
      ...cachedFull,
      cacheHit: true,
    };
  }
  aiRuntimeMetrics.cacheMisses += 1;

  const t0 = Date.now();
  onStage?.(2, 'Analyzing Media & Organizing Product Details');

  // Parallel Stage A (Image/Keyframe role organization) + Stage B (Admin Title & Description Extraction)
  const [visionRes, parsedSupplier] = await Promise.all([
    images.length > 0 || validatedKeyframes.length > 0
      ? analyzeUploadedImagesWithVision(ai, images, availableCategories, validatedKeyframes)
      : Promise.resolve(null),
    parseSupplierDetailsStage(ai, {
      productTitle,
      productDescription,
      supplierDetails,
      availableCategories,
    }),
  ]);

  const visionAndTextMs = Date.now() - t0;
  onStage?.(3, 'Generating Bilingual Product Information (English + Urdu)', {
    visionResult: visionRes?.visualObservations,
    parsedResult: parsedSupplier,
  });

  // Strict grounding: keep ONLY admin-extracted specs; never fabricate missing SKUs, prices, or stock.
  const mergedFields: Record<string, unknown> = { ...parsedSupplier };
  const validCatSlugs = new Set(availableCategories.map((c) => c.slug));
  const resolvedCat =
    typeof mergedFields.categorySlug === 'string' && validCatSlugs.has(mergedFields.categorySlug)
      ? mergedFields.categorySlug
      : '';
  mergedFields.categorySlug = resolvedCat;
  mergedFields.sku = typeof mergedFields.sku === 'string' ? mergedFields.sku.trim() : '';

  // Stage C: Bilingual English + Urdu Copy & SEO strictly grounded in admin input + visible media
  const tCopyStart = Date.now();
  const auditAndCopy = await generateStrictBilingualCopyAndSeoStage(ai, {
    productTitle,
    productDescription,
    combinedInput,
    extractedFields: mergedFields,
    visualObservations: visionRes?.visualObservations,
  });
  const copyAndSeoMs = Date.now() - tCopyStart;

  if (!mergedFields.titleEn && (auditAndCopy.titleEn || productTitle.trim())) {
    mergedFields.titleEn = auditAndCopy.titleEn || productTitle.trim();
  }
  if (!mergedFields.titleUr && auditAndCopy.titleUr) {
    mergedFields.titleUr = auditAndCopy.titleUr;
  }
  if ((!Array.isArray(mergedFields.features) || mergedFields.features.length === 0) && auditAndCopy.features.length > 0) {
    mergedFields.features = auditAndCopy.features;
  }
  if (
    (!Array.isArray(mergedFields.tags) || mergedFields.tags.length === 0) &&
    Array.isArray(auditAndCopy.seo.keywordsEn) &&
    auditAndCopy.seo.keywordsEn.length > 0
  ) {
    mergedFields.tags = auditAndCopy.seo.keywordsEn;
  }

  const visualObservations: AiVisualAnalysisResult = {
    ...(visionRes?.visualObservations || {}),
    conflicts: [],
    missingEssentialInfo: [],
  };

  onStage?.(4, 'Preparing Product Preview', {
    generatedCopy: {
      descriptions: auditAndCopy.descriptions,
      seo: auditAndCopy.seo,
      imageAssignments: visionRes?.imageAssignments || [],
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
  const prompt = `You are the NikZorah Group of Companies bilingual translator (English <-> Pakistani Urdu اردو).
Fill ONLY the missing or empty language fields using the already-present counterpart text.
STRICT RULE: Keep every single already-filled field intact if you echo it, OR only return the missing translations faithfully without changing prices, SKUs, stock, or inventing new fabric materials.
Use natural Pakistani fashion Urdu (ان سٹچڈ سوٹ، قمیض، دوپٹہ، ٹراؤزر، نفیس کڑھائی).

Input Bilingual Fields:
${JSON.stringify(params)}`;

  const translated = await generateJsonWithVisionFallback<Record<string, string>>(
    ai,
    {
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
    },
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
  const prompt = `You are a bilingual product catalog editor for NikZorah (English + Urdu).
Execute the administrator's editing command on the provided product data.

STRICT RULES (NON-NEGOTIABLE):
1. Update both English and natural Pakistani Urdu (اردو) fields where relevant to the command.
2. Preserve ALL original factual product details. Never invent unstated fabrics, colors, brands, collection names, prices, stock, or measurements.
3. Only include fields in your JSON response that are relevant to the requested command; omit unrelated fields completely.
4. Never ask follow-up questions.

Admin Command: "${params.command}"

Admin Original Input (for factual verification):
${params.originalSupplierDetails.slice(0, 4000)}

Current Product Record:
${JSON.stringify(params.productDraft || {})}
`;

  return generateJsonWithVisionFallback<Record<string, unknown>>(
    ai,
    {
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summaryNote: { type: Type.STRING },
            nameEn: { type: Type.STRING },
            nameUr: { type: Type.STRING },
            shortDescriptionEn: { type: Type.STRING },
            shortDescriptionUr: { type: Type.STRING },
            descriptionEn: { type: Type.STRING },
            descriptionUr: { type: Type.STRING },
            marketingDescriptionEn: { type: Type.STRING },
            marketingDescriptionUr: { type: Type.STRING },
            features: { type: Type.ARRAY, items: { type: Type.STRING } },
            shirtFabric: { type: Type.STRING },
            dupattaFabric: { type: Type.STRING },
            trouserFabric: { type: Type.STRING },
            fabric: { type: Type.STRING },
            fabricQuality: { type: Type.STRING },
            fabricDetails: { type: Type.STRING },
            fabricMeasurements: { type: Type.STRING },
            tags: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['summaryNote'],
        },
      },
    },
    'editProductWithAiInstruction'
  );
}

export async function regenerateBilingualDescriptions(
  ai: GoogleGenAI,
  params: {
    productDraft: Record<string, unknown>;
    originalSupplierDetails: string;
  }
) {
  const prompt = `You are a bilingual product catalog writer (English + Pakistani Urdu اردو).
Organize clean, concise descriptions in BOTH English and natural Pakistani Urdu strictly from the confirmed product data and admin description below.

STRICT RULES:
- Use clear everyday English and natural Pakistani Urdu. No repeated sentences and no follow-up questions.
- NEVER invent prices, stock, colors, embroidery, measurements, or fabrics not present in the provided data.
- Return shortEn, shortUr, fullEn, fullUr, marketingEn, marketingUr.

Confirmed Product Data:
${JSON.stringify(params.productDraft || {})}

Admin Original Input:
${params.originalSupplierDetails.slice(0, 3000)}
`;

  const parsed = await generateJsonWithVisionFallback<{
    shortEn?: string;
    shortUr?: string;
    fullEn?: string;
    fullUr?: string;
    marketingEn?: string;
    marketingUr?: string;
  }>(
    ai,
    {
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
    },
    'regenerateBilingualDescriptions'
  );
  return {
    shortEn: typeof parsed.shortEn === 'string' ? parsed.shortEn.trim() : '',
    shortUr: typeof parsed.shortUr === 'string' ? parsed.shortUr.trim() : '',
    fullEn: typeof parsed.fullEn === 'string' ? parsed.fullEn.trim() : '',
    fullUr: typeof parsed.fullUr === 'string' ? parsed.fullUr.trim() : '',
    marketingEn: typeof parsed.marketingEn === 'string' ? parsed.marketingEn.trim() : '',
    marketingUr: typeof parsed.marketingUr === 'string' ? parsed.marketingUr.trim() : '',
  } satisfies AiGeneratedDescriptions;
}
