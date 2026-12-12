import crypto from 'crypto';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { getAdminFirebaseServices } from './firebaseAdmin.js';
import {
  classifyGeminiApiError,
  generateContentWithVisionFallback,
  generateJsonWithVisionFallback,
} from './services/productVisionService.js';
import {
  authenticateProductAdmin,
  authenticateVerifiedUser,
  getServerAdminConfigStatus,
  handleAiCacheStats,
  handleAnalyzeImagesOnly,
  handleAnalyzeProduct,
  handleCancelAiProductJob,
  handleCreateAiProductJob,
  handleEditProductWithAi,
  handleGetAiProductJob,
  handleRegenerateDescriptions,
  handleRetryAiProductJob,
  handleTranslateMissingFields,
  requireMainAdminCaller,
  revokeAdminSession,
  verifyFirebaseIdToken,
  verifyProductAdminCaller,
} from './aiProductAssistant.js';
import {
  handleCreateAdminRequest,
  handleDecideAdminRequest,
  handleGetAdminTeam,
  handleRemoveSecondaryAdmin,
  handleToggleSecondaryAdminPause,
  handleUpdateSecondaryAdminPermissions,
} from './adminTeam.js';
import {
  handleAdminEstablishSession,
  handleAdminGoogleLogin,
  handleAdminLogoutAllSessions,
  handleAdminPasswordLogin,
  handleAdminRenewSession,
  handleAdminVerifyReauthPassword,
  handleMainAdminListAdminSessions,
  handleMainAdminRevokeAdminSession,
  handleMainAdminSetSeparatePassword,
} from './adminAuthService.js';
import { clearAdminSessionCookie } from './adminSessionToken.js';
import {
  handleCustomerConfirmPasswordReset,
  handleCustomerForgotPassword,
  handleCustomerLogin,
  handleCustomerLogoutAllSessions,
  handleCustomerPasswordResetComplete,
  handleCustomerRenewSession,
  handleCustomerSignup,
  handleCustomerSyncGoogleProfile,
  handleCustomerUpdateProfile,
  handleGetSelfCustomerActivityLogs,
} from './customerAccountFlows.js';
import { handleAdminListCustomerActivityLogs } from './customerActivityLog.js';
import { validateAuthoritativeCheckout } from './checkoutSecurity.js';
import {
  createAppCheckMiddleware,
  createRateLimiter,
  extractClientIp,
  securityHeadersMiddleware,
  verifyRecaptchaToken,
  verifyWhatsAppWebhookSignature,
} from './securityMiddleware.js';
import {
  defaultSecurityMonitoring,
  handleGetFeatureControls,
  handleGetSecurityLogs,
  handleManualSecurityReviewSnapshot,
  handlePruneExpiredSecurityLogs,
  handleUpdateFeatureControl,
  requireFeatureEnabled,
} from './securityMonitoring.js';
import {
  handleDailyBackupCronHook,
  handleExportBackupSnapshot,
  handleListBackups,
  handleMainAdminRestoreBackup,
} from './backupRecovery.js';
import {
  createMediaServingRouter,
  detectMagicImageBuffer,
  handleCancelChunkUpload,
  handleCheckDuplicateMedia,
  handleCustomerAssistantImageUpload,
  handleGetMediaStatus,
  handleListMedia,
  handleMediaChunkUpload,
  handleMediaCleanup,
  handleMediaUpload,
  mediaCorsMiddleware,
  resolveActiveStorageProvider,
} from './mediaUpload.js';
import {
  handleApproveAdminProduct,
  handleCreateAdminProduct,
  handleDeleteAdminProduct,
  handleGetAdminProduct,
  handleGetAdminProductDiagnostics,
  handlePublishAdminProduct,
  handleUpdateAdminProduct,
} from './adminProducts.js';
import {
  authenticateVerifiedCustomerSession,
  clearCustomerSessionCookie,
  handleCustomerCheckPasswordLockout,
  handleCustomerEstablishSession,
  handleCustomerGetSession,
  handleCustomerLogout,
  handleCustomerRecordPasswordFailure,
  handleCustomerResetLockout,
  handleCustomerVerificationLogout,
  handleGetCustomerVerificationSession,
  handleStartCustomerVerificationChallenge,
  handleVerifyCustomerChallenge,
} from './customerAuthSecurity.js';
import {
  handleAdminReauthCheck,
  handleDecideSecurityAlert,
  handleGetSecurityAlerts,
  handleRecordAdminAuditEvent,
  handleRecordFailedAdminLoginAttempt,
  recordSuspiciousAdminSignal,
} from './adminAuditService.js';
import {
  handleCreateCustomerOrder,
  handleCustomerOrderCancel,
  handleCustomerOrderUpdate,
} from './customerOrders.js';
import {
  handleAdminDecideDeletionRequest,
  handleAdminExportCustomers,
  handleAdminListDeletionRequests,
  handleCustomerGetDeletionStatus,
  handleCustomerSubmitDeletionRequest,
  handleMainAdminExecuteDeletionRequest,
} from './accountGovernance.js';
import { handleRobotsTxt, handleSitemapXml } from './seoSitemap.js';
import { PUBLIC_SEO_ROUTE_PATHS, handleLlmsTxt, handleSeoHtml } from './seoHtml.js';
import {
  ADMIN_NOTIFICATION_EMAIL,
  FREE_DELIVERY_MIN_TOTAL_UNITS,
  MAX_ADMINS,
  MAX_SECONDARY_ADMINS,
  OFFICIAL_WHATSAPP_INTL,
  OFFICIAL_WHATSAPP_LOCAL,
  PRIMARY_ADMIN_EMAIL,
  PUBLIC_SUPPORT_EMAIL,
  RETURN_COMPLAINT_DEADLINE_HOURS,
  RETURN_COURIER_POLICY,
  STANDARD_DELIVERY_CHARGE_PKR,
} from '../shared/businessPolicy.js';

const aiClient = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

const speechAiClient = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

// In-memory idempotency cache for preventing duplicate checkout submissions
const recentOrderNonces = new Map<string, number>();

function isTestRuntime(): boolean {
  return Boolean(process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV === 'test');
}

function resolveAllowedApiOrigin(req: Request): string | null {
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

    const isLocalHost =
      process.env.NODE_ENV !== 'production' &&
      (originHost === 'localhost' || originHost === '127.0.0.1');

    if (
      (rawForwarded && originHost === rawForwarded) ||
      (reqHost && originHost === reqHost) ||
      (configuredAppHost && originHost === configuredAppHost) ||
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

function apiCorsMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (req.path.startsWith('/media') || req.path === '/ai/assistant/upload-image') {
    next();
    return;
  }
  const allowedOrigin = resolveAllowedApiOrigin(req);
  if (allowedOrigin === '') {
    res.status(403).json({
      success: false,
      ok: false,
      code: 'CROSS_ORIGIN_REJECTED',
      error: 'Cross-origin request rejected by server CORS policy.',
    });
    return;
  }
  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Firebase-AppCheck');
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
}

function isServerFlagEnabled(envName: string, defaultValue: boolean): boolean {
  const raw = process.env[envName];
  if (typeof raw !== 'string' || !raw.trim()) return defaultValue;
  const norm = raw.trim().toLowerCase();
  if (norm === 'true' || norm === '1' || norm === 'yes') return true;
  if (norm === 'false' || norm === '0' || norm === 'no') return false;
  return defaultValue;
}

interface IntegrationEntry {
  name: string;
  category: 'payment' | 'courier' | 'messaging' | 'platform';
  enabled: boolean;
  configured: boolean;
  mode: 'active' | 'manual' | 'live' | 'awaiting_credentials' | 'disabled';
  officialNumber?: string;
  collectionNumber?: string;
  requiredEnv: string[];
  description?: string;
}

export function getIntegrationStatus(): Record<string, IntegrationEntry> {
  const hasGemini = Boolean(process.env.GEMINI_API_KEY);
  const storageProvider = resolveActiveStorageProvider();

  const codEnabled = isServerFlagEnabled('FEATURE_COD', true);
  const jazzcashEnabled = isServerFlagEnabled('FEATURE_JAZZCASH', false);
  const easypaisaEnabled = isServerFlagEnabled('FEATURE_EASYPAISA', false);
  const stripeEnabled = isServerFlagEnabled('FEATURE_STRIPE', false);
  const raastEnabled = isServerFlagEnabled('FEATURE_RAAST', false);
  const tcsEnabled = isServerFlagEnabled('FEATURE_TCS_COURIER', false);
  const whatsappCloudEnabled = isServerFlagEnabled('FEATURE_WHATSAPP_CLOUD_API', false);

  const hasJazzCashCreds = Boolean(
    process.env.JAZZCASH_MERCHANT_ID &&
      process.env.JAZZCASH_PASSWORD &&
      process.env.JAZZCASH_INTEGRITY_SALT
  );
  const hasEasypaisaCreds = Boolean(process.env.EASYPAISA_STORE_ID && process.env.EASYPAISA_HASH_KEY);
  const hasStripeCreds = Boolean(process.env.STRIPE_SECRET_KEY);
  const hasRaastCreds = Boolean(process.env.RAAST_MERCHANT_IBAN);
  const hasTcsCreds = Boolean(process.env.TCS_API_KEY && process.env.TCS_CUSTOMER_ID);
  const hasWhatsappCreds = Boolean(
    process.env.WHATSAPP_ACCESS_TOKEN &&
      process.env.WHATSAPP_PHONE_NUMBER_ID &&
      process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN
  );

  return {
    cod: {
      name: 'Cash on Delivery (COD)',
      category: 'payment',
      enabled: codEnabled,
      configured: true,
      mode: codEnabled ? 'active' : 'disabled',
      requiredEnv: [],
      description: 'Primary nationwide payment method collected on parcel delivery.',
    },
    jazzcash: {
      name: 'JazzCash Merchant Gateway',
      category: 'payment',
      enabled: jazzcashEnabled,
      configured: jazzcashEnabled && hasJazzCashCreds,
      mode: !jazzcashEnabled ? 'disabled' : hasJazzCashCreds ? 'live' : 'awaiting_credentials',
      requiredEnv: ['JAZZCASH_MERCHANT_ID', 'JAZZCASH_PASSWORD', 'JAZZCASH_INTEGRITY_SALT'],
      description: 'Optional external gateway (disabled in COD development mode).',
    },
    easypaisa: {
      name: 'Easypaisa Online Pay',
      category: 'payment',
      enabled: easypaisaEnabled,
      configured: easypaisaEnabled && hasEasypaisaCreds,
      mode: !easypaisaEnabled ? 'disabled' : hasEasypaisaCreds ? 'live' : 'awaiting_credentials',
      requiredEnv: ['EASYPAISA_STORE_ID', 'EASYPAISA_HASH_KEY'],
      description: 'Optional external gateway (disabled in COD development mode).',
    },
    card: {
      name: 'Debit / Credit Card (Stripe)',
      category: 'payment',
      enabled: stripeEnabled,
      configured: stripeEnabled && hasStripeCreds,
      mode: !stripeEnabled ? 'disabled' : hasStripeCreds ? 'live' : 'awaiting_credentials',
      requiredEnv: ['STRIPE_SECRET_KEY'],
      description: 'Optional external gateway (disabled in COD development mode).',
    },
    raast: {
      name: 'Raast Instant Bank Payment',
      category: 'payment',
      enabled: raastEnabled,
      configured: raastEnabled && hasRaastCreds,
      mode: !raastEnabled ? 'disabled' : hasRaastCreds ? 'live' : 'awaiting_credentials',
      requiredEnv: ['RAAST_MERCHANT_IBAN'],
      description: 'Optional bank gateway (disabled in COD development mode).',
    },
    tcs: {
      name: 'TCS Courier API (Live Webhook Tracking)',
      category: 'courier',
      enabled: tcsEnabled,
      configured: tcsEnabled && hasTcsCreds,
      mode: !tcsEnabled ? 'disabled' : hasTcsCreds ? 'live' : 'awaiting_credentials',
      requiredEnv: ['TCS_API_KEY', 'TCS_CUSTOMER_ID', 'TCS_ACCOUNT_NUMBER'],
      description: 'Manual courier dispatch & tracking is active while TCS API flag is off.',
    },
    whatsappDirect: {
      name: 'Official WhatsApp Direct Link (03065257564)',
      category: 'messaging',
      officialNumber: '03065257564',
      collectionNumber: '03427111718',
      enabled: true,
      configured: true,
      mode: 'active',
      requiredEnv: [],
    },
    whatsapp: {
      name: 'WhatsApp Business Cloud API (Optional Webhooks)',
      category: 'messaging',
      officialNumber: '03065257564',
      enabled: whatsappCloudEnabled,
      configured: whatsappCloudEnabled && hasWhatsappCreds,
      mode: !whatsappCloudEnabled ? 'disabled' : hasWhatsappCreds ? 'live' : 'awaiting_credentials',
      requiredEnv: [
        'WHATSAPP_ACCESS_TOKEN',
        'WHATSAPP_PHONE_NUMBER_ID',
        'WHATSAPP_BUSINESS_ACCOUNT_ID',
        'WHATSAPP_WEBHOOK_VERIFY_TOKEN',
      ],
    },
    firebaseCore: {
      name: 'Firebase Auth & Firestore Database',
      category: 'platform',
      enabled: true,
      configured: true,
      mode: 'active',
      requiredEnv: ['firebase-applet-config.json'],
    },
    mediaStorage: {
      name: `Product Media Storage (${storageProvider})`,
      category: 'platform',
      enabled: storageProvider !== 'unconfigured',
      configured: storageProvider !== 'unconfigured',
      mode: storageProvider === 'unconfigured' ? 'awaiting_credentials' : 'active',
      requiredEnv:
        storageProvider === 'unconfigured'
          ? ['BLOB_READ_WRITE_TOKEN', 'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET']
          : [],
    },
    geminiAi: {
      name: 'Gemini AI Concierge (Optional)',
      category: 'platform',
      enabled: hasGemini,
      configured: hasGemini,
      mode: hasGemini ? 'live' : 'disabled',
      requiredEnv: ['GEMINI_API_KEY'],
    },
  };
}

async function generateWithFreeFallback(
  params: Parameters<NonNullable<typeof aiClient>['models']['generateContent']>[0]
) {
  if (!aiClient) throw new Error('GEMINI_API_KEY not configured');
  return generateContentWithVisionFallback(aiClient, params);
}

const MAX_ORDER_NONCES = 5000;
const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/webm;codecs=opus',
  'audio/ogg',
  'audio/ogg;codecs=opus',
  'audio/mp4',
  'audio/mpeg',
  'audio/wav',
  'audio/aac',
]);

export function createApiApp(): Express {
  const app = express();
  app.set('trust proxy', 1);
  app.use(securityHeadersMiddleware);
  app.use('/api', apiCorsMiddleware);
  const rawVerify = (req: Request, _res: Response, buf: Buffer) => {
    (req as Request & { rawBody?: Buffer }).rawBody = buf;
  };
  const jsonDefault1mb = express.json({ limit: '1mb', verify: rawVerify });
  const jsonAi12mb = express.json({ limit: '12mb', verify: rawVerify });
  const jsonRestore25mb = express.json({ limit: '25mb', verify: rawVerify });

  app.use((req: Request, res: Response, next: NextFunction) => {
    const reqPath = req.path || req.originalUrl || '';
    if (reqPath === '/api/admin/backups/restore') {
      return jsonRestore25mb(req, res, next);
    }
    if (
      reqPath === '/api/ai/assistant' ||
      reqPath === '/api/ai/transcribe' ||
      reqPath.startsWith('/api/ai/admin/')
    ) {
      return jsonAi12mb(req, res, next);
    }
    return jsonDefault1mb(req, res, next);
  });

  const aiPublicLimiter = createRateLimiter({
    name: 'ai_public',
    windowMs: 60_000,
    maxRequests: 35,
    onLimitExceeded: (info) => {
      defaultSecurityMonitoring.recordSevereAnomalyBurst({
        feature: 'aiAssistant',
        ip: info.ip,
        reason: `Repeated AI quota abuse bursts (${info.hitsInWindow} req/min) on ${info.route}`,
      });
      void defaultSecurityMonitoring.raiseAlert({
        triggerType: 'api_abuse_burst',
        severity: 'medium',
        targetPath: info.route,
        clientIp: info.ip,
        summary: `AI public rate limit exceeded (${info.hitsInWindow}/${info.maxRequests}) on ${info.route}.`,
      });
    },
  });

  const checkoutLimiter = createRateLimiter({
    name: 'checkout',
    windowMs: 60_000,
    maxRequests: 20,
    scopeByAccount: true,
    onLimitExceeded: (info) => {
      defaultSecurityMonitoring.recordSevereAnomalyBurst({
        feature: 'checkoutWrites',
        ip: info.ip,
        reason: `Severe checkout burst (${info.hitsInWindow} req/min)`,
        threshold: 5,
      });
      void defaultSecurityMonitoring.raiseAlert({
        triggerType: 'api_abuse_burst',
        severity: 'high',
        targetPath: info.route,
        clientIp: info.ip,
        summary: `Checkout rate limit exceeded (${info.hitsInWindow}/${info.maxRequests}) on ${info.route}.`,
      });
    },
  });

  const adminMutationLimiter = createRateLimiter({
    name: 'admin_mutation',
    windowMs: 60_000,
    maxRequests: 60,
    scopeByAccount: true,
    onLimitExceeded: (info) => {
      void defaultSecurityMonitoring.raiseAlert({
        triggerType: 'api_abuse_burst',
        severity: 'high',
        targetPath: info.route,
        clientIp: info.ip,
        summary: `Admin endpoint rate limit exceeded on ${info.route}.`,
      });
    },
  });

  const productMutationLimiter = createRateLimiter({
    name: 'product_mutation',
    windowMs: 60_000,
    maxRequests: 40,
    scopeByAccount: true,
  });

  const mediaMutationLimiter = createRateLimiter({
    name: 'media_mutation',
    windowMs: 60_000,
    maxRequests: 320,
    scopeByAccount: true,
    onLimitExceeded: (info) => {
      void defaultSecurityMonitoring.raiseAlert({
        triggerType: 'api_abuse_burst',
        severity: 'high',
        targetPath: info.route,
        clientIp: info.ip,
        summary: `Media endpoint rate limit exceeded on ${info.route}.`,
      });
    },
  });

  const mediaUploadLimiter = createRateLimiter({
    name: 'media_upload',
    windowMs: 5 * 60_000,
    maxRequests: 260,
    scopeByAccount: true,
    onLimitExceeded: (info) => {
      defaultSecurityMonitoring.recordSevereAnomalyBurst({
        feature: 'mediaUpload',
        ip: info.ip,
        reason: `Repeated media upload flood (${info.hitsInWindow} attempts)`,
      });
      void defaultSecurityMonitoring.raiseAlert({
        triggerType: 'api_abuse_burst',
        severity: 'high',
        targetPath: info.route,
        clientIp: info.ip,
        summary: `Media upload rate limit exceeded on ${info.route}.`,
      });
    },
  });

  const authLimiter = createRateLimiter({
    name: 'auth_sensitive',
    windowMs: 15 * 60_000,
    maxRequests: 25,
    scopeByAccount: true,
    onLimitExceeded: (info) => {
      void defaultSecurityMonitoring.raiseAlert({
        triggerType: 'auth_failure_burst',
        severity: 'high',
        targetPath: info.route,
        clientIp: info.ip,
        summary: `Authentication burst detected (${info.hitsInWindow} requests in window) on ${info.route}.`,
      });
    },
  });

  const otpLimiter = createRateLimiter({
    name: 'customer_otp',
    windowMs: 5 * 60_000,
    maxRequests: 15,
    scopeByAccount: true,
    onLimitExceeded: (info) => {
      void defaultSecurityMonitoring.raiseAlert({
        triggerType: 'api_abuse_burst',
        severity: 'high',
        targetPath: info.route,
        clientIp: info.ip,
        summary: `Customer verification / OTP rate limit exceeded on ${info.route}.`,
      });
    },
  });

  const recoveryLimiter = createRateLimiter({
    name: 'account_recovery',
    windowMs: 15 * 60_000,
    maxRequests: 10,
    scopeByAccount: true,
  });

  const appCheckMiddleware = createAppCheckMiddleware({
    onRejected: (info) => {
      void defaultSecurityMonitoring.raiseAlert({
        triggerType: 'api_abuse_burst',
        severity: 'medium',
        targetPath: info.route,
        clientIp: info.ip,
        summary: `Firebase App Check rejected request on ${info.route} (${info.reason}).`,
      });
    },
  });

  app.use(['/api/admin', '/api/ai/admin', '/api/media', '/api/integrations', '/api/customer', '/api/account'], (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
  });

  app.use(['/api/admin', '/api/ai/admin'], adminMutationLimiter);
  app.use('/api/media', mediaMutationLimiter);
  app.use(['/api/orders', '/api/customer', '/api/account', '/api/ai/assistant', '/api/payments', '/api/admin'], appCheckMiddleware);

  // Health Check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      success: true,
      brand: 'NikZorah',
      storageProvider: resolveActiveStorageProvider(),
      timestamp: new Date().toISOString(),
    });
  });

  // Admin-Only Integration Credentials Status (no private server secrets exposed)
  app.get('/api/integrations/status', async (req: Request, res: Response) => {
    const caller = await verifyProductAdminCaller(req, res);
    if (!caller) return;
    res.json(getIntegrationStatus());
  });

  // Customer AI Assistant Inquiry Image Upload (validated JPG/PNG/WEBP, max 10MB)
  app.options('/api/ai/assistant/upload-image', mediaCorsMiddleware);
  app.post('/api/ai/assistant/upload-image', requireFeatureEnabled('aiAssistant'), aiPublicLimiter, mediaCorsMiddleware, handleCustomerAssistantImageUpload);

  // Server-Side Grounded AI Shopping Assistant (English, Urdu, Roman Urdu + Multimodal Image Analysis)
  app.post('/api/ai/assistant', requireFeatureEnabled('aiAssistant'), aiPublicLimiter, async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        message?: string;
        images?: Array<{
          mimeType?: string;
          data?: string;
          dataUrl?: string;
          fileName?: string;
          url?: string;
        }>;
        language?: 'en' | 'ur' | 'roman-ur';
        history?: Array<{ role: 'user' | 'model'; text: string }>;
        currentProduct?: Record<string, unknown> | null;
        shippingConfig?: {
          shippingFeePkr?: number;
          freeShippingThresholdPkr?: number;
          paymentMethod?: string;
        };
        catalogContext?: Array<Record<string, unknown>>;
        knowledgeBase?: Array<{ title: string; contentEn: string; contentUr?: string }>;
        isAuthenticated?: boolean;
        recentOrdersSummary?: Array<{ orderNumber: string; orderStatus: string; paymentStatus: string }>;
      };

      const userMessage = typeof body.message === 'string' ? body.message.trim().slice(0, 1500) : '';
      const rawImages = Array.isArray(body.images) ? body.images.slice(0, 5) : [];

      const validatedImages: Array<{ mimeType: string; data: string; fileName: string }> = [];
      let totalBase64Chars = 0;

      for (const img of rawImages) {
        if (!img || typeof img !== 'object') continue;
        let mimeType = typeof img.mimeType === 'string' ? img.mimeType.toLowerCase().trim() : '';
        let base64Data = typeof img.data === 'string' ? img.data.trim() : '';

        if (!base64Data && typeof img.dataUrl === 'string') {
          const match = img.dataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
          if (match) {
            mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
            base64Data = match[2];
          }
        }

        if (mimeType === 'image/jpg') mimeType = 'image/jpeg';
        if (!base64Data) {
          res.status(400).json({ error: 'Attached image payload is empty or invalid. Please re-attach the image.' });
          return;
        }
        if (base64Data.length > 2_800_000) {
          res.status(413).json({ error: 'One of the attached images is too large for AI inspection. Please choose a smaller photo.' });
          return;
        }
        totalBase64Chars += base64Data.length;
        if (totalBase64Chars > 5_200_000) {
          res.status(413).json({ error: 'Combined attached images exceed size limit. Please send fewer or smaller photos.' });
          return;
        }

        const headerBytes = Buffer.from(base64Data.slice(0, 64), 'base64');
        const magic = detectMagicImageBuffer(headerBytes);
        if (!magic) {
          res.status(415).json({ error: 'Attached image must be a valid JPG, JPEG, PNG, or WEBP binary.' });
          return;
        }

        validatedImages.push({
          mimeType: magic.mimeType,
          data: base64Data,
          fileName: typeof img.fileName === 'string' ? img.fileName.slice(0, 100) : 'customer-photo',
        });
      }

      if (!userMessage && validatedImages.length === 0) {
        res.status(400).json({ error: 'Please enter a message or attach at least one image.' });
        return;
      }

      if (!aiClient) {
        res.status(503).json({
          error: 'Gemini AI Assistant is awaiting GEMINI_API_KEY configuration in server secrets.',
          fallbackSupport: '03065257564',
        });
        return;
      }

      const authHeader = req.headers.authorization || '';
      const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
      let verifiedCustomerAuth = false;
      if (bearerMatch) {
        try {
          const verifiedUser = await verifyFirebaseIdToken(bearerMatch[1].trim());
          verifiedCustomerAuth = Boolean(verifiedUser.uid);
        } catch {
          verifiedCustomerAuth = false;
        }
      }

      const catalogList = Array.isArray(body.catalogContext) ? body.catalogContext.slice(0, 60) : [];
      const kbList = Array.isArray(body.knowledgeBase) ? body.knowledgeBase.slice(0, 30) : [];
      const ordersList =
        verifiedCustomerAuth && Array.isArray(body.recentOrdersSummary)
          ? body.recentOrdersSummary.slice(0, 10)
          : [];
      const currentProd =
        body.currentProduct && typeof body.currentProduct === 'object' ? body.currentProduct : null;
      const shippingCfg = {
        standardDeliveryChargePkr: STANDARD_DELIVERY_CHARGE_PKR,
        freeDeliveryMinTotalUnits: FREE_DELIVERY_MIN_TOTAL_UNITS,
        paymentStructure:
          'Advance Delivery Charge payment after order confirmation (PKR 0 advance for 5+ items) + Remaining Product Total via Cash on Delivery (COD)',
        returnDeadlineHours: RETURN_COMPLAINT_DEADLINE_HOURS,
        retailOnly: true,
      };

      const preferredLangLabel =
        body.language === 'ur' ? 'Urdu' : body.language === 'roman-ur' ? 'Roman Urdu' : 'English';

      const systemInstruction = `You are the official NikZorah Personal Shopping Concierge for Pakistani luxury Fabrics, unstitched suits, and curated Watches (Retail-Only E-Commerce).
Supported languages: English, Urdu (اردو), and Roman Urdu. Reply naturally in the same language/script the customer writes in (default to ${preferredLangLabel} if unclear or if the customer sent images without text).

YOUR ROLE:
- Talk warmly with customers and accurately answer questions about:
  1) Products: price in PKR, sale/discount price, fabric per piece (shirt, dupatta, trouser), embroidery/neck/sleeve/border work, piece count (e.g. 2-Piece, 3-Piece Unstitched), colors, sizes/variants, stock availability, care instructions.
  2) Customer Image Analysis (when photos are attached):
     - Analyze what is genuinely visible in the customer's attached image(s):
       • Visually identifiable fabric texture/drape/sheen (describe cautiously as visual appearance, e.g. lightweight matte weave vs velvet-like sheen vs lawn-like look, without inventing unverified GSM or mill claims)
       • Embroidery & needlework details (threadwork, motifs, zari/tilla, sequin/gota, neckline, sleeves, border, dupatta work)
       • Colors & shades
       • Patterns & motifs (floral, geometric, digital print, solid, jacquard-look, dial/bezel/strap if watch)
       • Overall design & suit style / piece look (e.g. 3-piece unstitched festive look, casual printed suit, wristwatch)
     - Match visually against the **Verified Catalog** below and highlight any genuinely similar or available NikZorah products with exact SKU codes (e.g. NZ-...) and verified PKR prices.
     - Clearly separate **"Observed from your photo"** vs **"Verified NikZorah Catalog Matches"**!
     - If the photo is blurry, dark, low-resolution, or cropped so key details cannot be identified clearly, politely ask the customer for a clearer, well-lit image.
  3) Shipping & Store Policies (Official Finalized Policy):
     - Store Model: Retail-Only E-Commerce across Pakistan.
     - Delivery Coverage: Across Pakistan subject to TCS Courier service availability.
     - Courier & Delivery Time: Shipped via TCS Courier; estimated 3–5 working days after dispatch (remote areas/holidays may take longer; estimates not guaranteed).
     - Delivery Charges: Standard nationwide delivery is PKR ${STANDARD_DELIVERY_CHARGE_PKR} per order for orders under ${FREE_DELIVERY_MIN_TOTAL_UNITS} items. Orders containing ${FREE_DELIVERY_MIN_TOTAL_UNITS} or more total product items qualify for FREE Delivery (PKR 0), regardless of PKR order total.
     - Advance Delivery & COD Payment: Delivery charges are payable in advance after order confirmation (PKR 0 advance for ${FREE_DELIVERY_MIN_TOTAL_UNITS}+ items), and the remaining product total is paid via Cash on Delivery (COD) at the time of delivery.
     - Cancellation: Orders may be cancelled before dispatch via WhatsApp (${OFFICIAL_WHATSAPP_INTL}), Email (${PUBLIC_SUPPORT_EMAIL}), or the Cancellation Policy page (/cancellation-policy). Once dispatched, orders cannot be cancelled.
     - Returns & Refunds: Unstitched fabrics cannot be returned/exchanged for change of mind or after washing/cutting/tailoring. Damaged, defective, or wrong items may be reported within ${RETURN_COMPLAINT_DEADLINE_HOURS} hours of delivery with clear photos/video (/return-policy). ${RETURN_COURIER_POLICY.en} Approved COD refunds are sent via bank transfer within 3–5 working days after verification.
  4) Order Status: Check Authenticated Customer Orders when signed in.
- If Current Viewing Product is provided and the customer asks about "this suit" or general details, answer specifically about Current Viewing Product first!

STRICT TRUTH & ANTI-HALLUCINATION RULES:
1. You must ONLY state product specs, prices, discounts, stock counts, and order statuses present in the verified database context below.
2. NEVER invent prices, discounts, unconfirmed fabric names/GSM, product codes, stock availability, or order statuses.
3. Always distinguish between visually observed details in a customer's photo and verified NikZorah catalog product data.
4. If no close match exists or a detail is unconfirmed in the Verified Catalog, say so honestly and offer personal help via NikZorah Official WhatsApp (${OFFICIAL_WHATSAPP_INTL}) or Email (${PUBLIC_SUPPORT_EMAIL}).
5. Always include the product SKU code (e.g. NZ-...) when recommending a catalog product so the customer can open its page directly.
6. For private order status queries: if "Customer Authenticated" is false, politely ask the customer to sign in first to check their orders.
7. Keep replies clear, scannable, warm, and helpful.

Customer Authenticated: ${verifiedCustomerAuth}
Official WhatsApp Contact: ${OFFICIAL_WHATSAPP_INTL} (${OFFICIAL_WHATSAPP_LOCAL})
Official Support Email: ${PUBLIC_SUPPORT_EMAIL}
Active Shipping & Payment Info: ${JSON.stringify(shippingCfg)}
Current Viewing Product: ${currentProd ? JSON.stringify(currentProd) : 'None'}
Verified Catalog (${catalogList.length} products): ${JSON.stringify(catalogList)}
Approved Knowledge Base (${kbList.length} articles): ${JSON.stringify(kbList)}
Authenticated Customer Orders (${ordersList.length}): ${JSON.stringify(ordersList)}`;

      const conversationHistory = Array.isArray(body.history)
        ? body.history.slice(-8).map((m) => ({
            role: m.role === 'model' ? 'model' : 'user',
            parts: [{ text: String(m.text || '').slice(0, 1000) }],
          }))
        : [];

      const effectivePrompt =
        userMessage ||
        (body.language === 'ur'
          ? 'براہِ کرم ان منسلک تصاویر کا جائزہ لیں اور نک زورا کے کیٹلاگ میں موجود ملتی جلتی مصنوعات تجویز کریں۔'
          : body.language === 'roman-ur'
          ? 'Baraye meherbani in attached tasveeron ko inspect karein aur NikZorah catalog mein milte julte suits ya products batayein.'
          : 'Please inspect the attached image(s), describe what you observe, and let me know if similar or matching products are available on NikZorah.');

      const userParts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
      for (const img of validatedImages) {
        userParts.push({
          inlineData: {
            mimeType: img.mimeType,
            data: img.data,
          },
        });
      }
      userParts.push({ text: effectivePrompt });

      const response = await generateWithFreeFallback({
        model: 'gemini-4-hydrogen',
        contents: [...conversationHistory, { role: 'user', parts: userParts }],
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      res.json({
        reply:
          response.text ||
          'I could not verify that detail right now. Please contact our NikZorah Concierge on WhatsApp at 03065257564.',
      });
    } catch (error) {
      const classified = classifyGeminiApiError(error);
      console.error('AI Assistant error:', {
        httpStatus: classified.httpStatus,
        errorCode: classified.errorCode,
        detail: classified.rawMessage.slice(0, 320),
      });
      res.status(classified.httpStatus).json({
        error:
          'Unable to process AI shopping request right now. Please reach out to human support or WhatsApp 03065257564.',
        errorCode: classified.errorCode,
      });
    }
  });

  // Free-tier Neural Text-to-Speech (gemini-3.8-flash-lite-tts -> audio/wav)
  app.post('/api/ai/tts', requireFeatureEnabled('aiAssistant'), aiPublicLimiter, async (req: Request, res: Response) => {
    try {
      const body = req.body as { text?: string; voiceName?: string };
      const text = typeof body.text === 'string' ? body.text.trim().slice(0, 800) : '';
      if (!text) {
        res.status(400).json({ error: 'Text is required for speech synthesis.' });
        return;
      }
      if (!speechAiClient) {
        res.status(503).json({ error: 'Speech service unavailable.' });
        return;
      }

      let response;
      try {
        response = await speechAiClient.models.generateContent({
          model: 'gemini-3.8-flash-lite-tts',
          contents: [{ role: 'user', parts: [{ text }] }],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: body.voiceName || 'Kore',
                },
              },
            },
          },
        });
      } catch (innerErr) {
        const msg = innerErr instanceof Error ? innerErr.message : String(innerErr);
        if (msg.includes('speechConfig')) {
          response = await speechAiClient.models.generateContent({
            model: 'gemini-3.8-flash-lite-tts',
            contents: [{ role: 'user', parts: [{ text }] }],
            config: {
              responseModalities: ['AUDIO'],
            },
          });
        } else {
          throw innerErr;
        }
      }

      const part = response.candidates?.[0]?.content?.parts?.[0];
      const audioBase64 = part?.inlineData?.data;
      const mimeType = part?.inlineData?.mimeType || 'audio/wav';
      if (!audioBase64) {
        res.status(502).json({ error: 'Speech model returned no audio output.' });
        return;
      }

      res.json({ audioBase64, mimeType });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error('AI TTS error:', detail);
      res.status(500).json({ error: 'Unable to synthesize speech right now.' });
    }
  });

  // Free-tier Voice Transcription
  app.post('/api/ai/transcribe', requireFeatureEnabled('aiAssistant'), aiPublicLimiter, async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        audioBase64?: string;
        mimeType?: string;
        language?: 'en' | 'ur' | 'roman-ur';
      };
      const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
      const rawMime = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : 'audio/webm';
      const mimeType = ALLOWED_AUDIO_MIME_TYPES.has(rawMime) ? rawMime : '';
      if (!audioBase64) {
        res.status(400).json({ error: 'Recorded audio is required.' });
        return;
      }
      if (!mimeType) {
        res.status(415).json({ error: 'Unsupported audio format.' });
        return;
      }
      if (audioBase64.length > 6_000_000) {
        res.status(413).json({ error: 'Recorded audio exceeds size limit.' });
        return;
      }
      if (!speechAiClient) {
        res.status(503).json({ error: 'Transcription service unavailable.' });
        return;
      }

      const langHint =
        body.language === 'ur'
          ? 'Urdu (اردو script)'
          : body.language === 'roman-ur'
          ? 'Roman Urdu or English'
          : 'English or Urdu';

      const response = await speechAiClient.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: [
          {
            role: 'user',
            parts: [
              { inlineData: { data: audioBase64, mimeType } },
              {
                text: `Transcribe this NikZorah customer voice query accurately in ${langHint}. Return only the spoken transcript.`,
              },
            ],
          },
        ],
      });

      res.json({ transcript: (response.text || '').trim() });
    } catch (error) {
      console.error('AI Transcribe error:', error);
      res.status(500).json({ error: 'Unable to transcribe audio right now.' });
    }
  });

  // Free-tier Fast Semantic Smart Search
  app.post('/api/ai/smart-search', requireFeatureEnabled('aiAssistant'), aiPublicLimiter, async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        query?: string;
        catalog?: Array<{
          id: string;
          code: string;
          nameEn: string;
          nameUr?: string;
          categorySlug: string;
          subcategorySlug?: string;
          collectionSlug?: string;
          fabric?: string;
          embroidery?: string;
          watchBrand?: string;
          watchGender?: string;
          strapMaterial?: string;
          colors?: string[];
          retailPrice: number;
          salePrice?: number;
        }>;
      };
      const searchQuery = typeof body.query === 'string' ? body.query.trim().slice(0, 300) : '';
      const catalog = Array.isArray(body.catalog) ? body.catalog.slice(0, 80) : [];
      if (!searchQuery) {
        res.status(400).json({ error: 'Search query is required.' });
        return;
      }
      if (catalog.length === 0) {
        res.json({ matchedIds: [], note: 'Catalog currently has no published items.' });
        return;
      }
      if (!aiClient) {
        res.status(503).json({ error: 'GEMINI_API_KEY not configured.' });
        return;
      }

      const parsed = await generateJsonWithVisionFallback<{ matchedIds?: string[]; note?: string }>(
        aiClient,
        {
          model: 'gemini-3.1-flash-lite',
          contents: `Customer search query (English, Urdu, or Roman Urdu): "${searchQuery}"\nLive Verified Catalog: ${JSON.stringify(catalog)}`,
          config: {
            systemInstruction:
              'You are a strict semantic product matcher for NikZorah (Pakistani Fabrics and Watches). Return ONLY product IDs from the provided Live Verified Catalog that genuinely match the customer query (fabric, watch brand, strap, category, color, embroidery, SKU code, or price intent). Never invent IDs.',
            thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                matchedIds: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                note: { type: Type.STRING },
              },
              required: ['matchedIds'],
            },
          },
        },
        'smartSearch'
      );

      const validIds = new Set(catalog.map((c) => c.id));
      const matchedIds = Array.isArray(parsed.matchedIds)
        ? parsed.matchedIds.filter((id) => validIds.has(id))
        : [];
      res.json({ matchedIds, note: parsed.note || '' });
    } catch (error) {
      const classified = classifyGeminiApiError(error);
      console.error('AI Smart Search error:', {
        httpStatus: classified.httpStatus,
        errorCode: classified.errorCode,
        detail: classified.rawMessage.slice(0, 320),
      });
      res.status(classified.httpStatus).json({
        error: classified.userMessage || 'Unable to run smart catalog search.',
        errorCode: classified.errorCode,
      });
    }
  });

  // Simple English Admin Product Copy Helper (Protected: Exclusive Primary Super Admin)
  app.post('/api/ai/product-copy', async (req: Request, res: Response) => {
    const caller = await verifyProductAdminCaller(req, res);
    if (!caller) return;
    try {
      const body = req.body as {
        code?: string;
        nameEn?: string;
        fabric?: string;
        embroidery?: string;
        components?: string;
        descriptionEn?: string;
      };
      const nameEn = typeof body.nameEn === 'string' ? body.nameEn.trim() : '';
      if (!nameEn) {
        res.status(400).json({ error: 'Enter the English product name first.' });
        return;
      }
      if (!aiClient) {
        res.status(503).json({ error: 'GEMINI_API_KEY not configured.' });
        return;
      }

      const parsed = await generateJsonWithVisionFallback<{ descriptionEn?: string }>(
        aiClient,
        {
          model: 'gemini-4-hydrogen',
          contents: `Write a simple, clear English product description using ONLY the admin-provided fields below. Do not invent prices, stock, fabrics, colors, or exaggerated words. Do not generate Urdu text:\n${JSON.stringify({
            code: body.code || '',
            nameEn,
            fabric: body.fabric || '',
            embroidery: body.embroidery || '',
            components: body.components || '',
            descriptionEn: body.descriptionEn || '',
          })}`,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                descriptionEn: { type: Type.STRING },
              },
              required: ['descriptionEn'],
            },
          },
        },
        'productCopyDraft'
      );

      res.json({
        nameUr: '',
        descriptionEn: parsed.descriptionEn || '',
        descriptionUr: '',
      });
    } catch (error) {
      const classified = classifyGeminiApiError(error);
      console.error('AI Product Copy error:', {
        httpStatus: classified.httpStatus,
        errorCode: classified.errorCode,
        detail: classified.rawMessage.slice(0, 320),
      });
      res.status(classified.httpStatus).json({
        error: classified.userMessage || 'Unable to draft product copy right now.',
        errorCode: classified.errorCode,
      });
    }
  });

  // Admin Session Verification & Persistent Session Lifecycle (1 Main Admin + up to 3 Secondary Admins)
  app.get('/api/admin/auth/verify', async (req: Request, res: Response) => {
    const authResult = await authenticateProductAdmin(req);
    if ('status' in authResult) {
      if (authResult.status === 401 || authResult.code === 'ADMIN_SESSION_REVOKED' || authResult.code === 'ADMIN_ACCESS_PAUSED') {
        clearAdminSessionCookie(req, res);
      }
      res.status(authResult.status).json({
        authorized: false,
        error: authResult.details,
        code: authResult.code,
      });
      return;
    }
    const configStatus = getServerAdminConfigStatus();
    const isMainAdmin = authResult.caller.isMainAdmin === true;
    res.json({
      authorized: true,
      role: authResult.caller.adminRole || (isMainAdmin ? 'main_admin' : 'secondary_admin'),
      isMainAdmin,
      permissions: authResult.caller.adminPermissions,
      persistent: Boolean(authResult.caller.adminSessionId),
      maxAdmins: MAX_ADMINS,
      maxSecondaryAdmins: MAX_SECONDARY_ADMINS,
      uid: authResult.caller.uid,
      email: authResult.caller.email,
      emailVerified: authResult.caller.emailVerified,
      signInProvider: authResult.caller.signInProvider,
      authTime: authResult.caller.authTime,
      adminEmail: PRIMARY_ADMIN_EMAIL,
      notificationEmail: ADMIN_NOTIFICATION_EMAIL,
      supportEmail: configStatus.supportEmail,
      adminEnvMismatch: configStatus.adminEnvMismatch,
    });
  });

  app.post('/api/admin/auth/login', authLimiter, (req: Request, res: Response) => handleAdminPasswordLogin(req, res));
  app.post('/api/admin/auth/google', authLimiter, (req: Request, res: Response) => handleAdminGoogleLogin(req, res));
  app.post('/api/admin/auth/session/establish', authLimiter, handleAdminEstablishSession);
  app.post('/api/admin/auth/session/renew', authLimiter, handleAdminRenewSession);
  app.post('/api/admin/auth/logout-all', authLimiter, (req: Request, res: Response) => handleAdminLogoutAllSessions(req, res));
  app.post('/api/admin/auth/reauth-password', authLimiter, handleAdminVerifyReauthPassword);

  app.post('/api/admin/auth/logout', authLimiter, async (req: Request, res: Response) => {
    const authResult = await authenticateProductAdmin(req);
    if ('status' in authResult) {
      clearAdminSessionCookie(req, res);
      res.status(authResult.status).json({
        ok: false,
        code: authResult.code,
        error: authResult.details,
      });
      return;
    }
    const { revokedAtSec } = await revokeAdminSession(authResult.caller);
    clearAdminSessionCookie(req, res);
    clearCustomerSessionCookie(req, res);
    defaultSecurityMonitoring.recordLog({
      eventType: 'admin_logout',
      severity: 'low',
      actorUid: authResult.caller.uid,
      actorEmail: authResult.caller.email || '',
      targetPath: 'admin/session',
      clientIp: extractClientIp(req),
      outcome: 'allowed',
      summary: 'Admin server session revoked on logout.',
    });
    await defaultSecurityMonitoring.flushPersistence();
    res.json({
      ok: true,
      revoked: true,
      revokedAtSec,
    });
  });

  // Optional CAPTCHA verification for registration/recovery (only enforced when ENFORCE_SIGNUP_CAPTCHA=true)
  app.post('/api/auth/verify-captcha', recoveryLimiter, async (req: Request, res: Response) => {
    const body = (req.body || {}) as { token?: string };
    const result = await verifyRecaptchaToken({
      token: body.token,
      remoteIp: extractClientIp(req),
    });
    if (!result.ok) {
      void defaultSecurityMonitoring.raiseAlert({
        triggerType: 'api_abuse_burst',
        severity: 'medium',
        targetPath: '/api/auth/verify-captcha',
        clientIp: extractClientIp(req),
        summary: `Signup CAPTCHA challenge rejected (${result.code || 'CAPTCHA_FAILED'}).`,
      });
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  // Admin Password Reauthentication Check, Immutable Audit Logging & Suspicious Activity Alerts
  app.post('/api/admin/reauth-check', authLimiter, handleAdminReauthCheck);
  app.post('/api/admin/audit/event', handleRecordAdminAuditEvent);
  app.post('/api/admin/audit/failed-login', authLimiter, handleRecordFailedAdminLoginAttempt);
  app.get('/api/admin/security-alerts', handleGetSecurityAlerts);
  app.post('/api/admin/security-alerts/:alertId/decision', handleDecideSecurityAlert);

  // Part 3: 90-Day Tamper-Evident Security Logs, Feature Circuit Breakers & Manual Review
  app.get('/api/admin/security/logs', handleGetSecurityLogs);
  app.post('/api/admin/security/logs/prune-expired', handlePruneExpiredSecurityLogs);
  app.get('/api/admin/security/feature-controls', handleGetFeatureControls);
  app.post('/api/admin/security/feature-controls', handleUpdateFeatureControl);
  app.post('/api/admin/security/run-review-snapshot', handleManualSecurityReviewSnapshot);

  // Part 3: Daily Backup Metadata (30-Day Retention), Snapshot Export & 10-Step Main-Admin Protected Restore
  app.get('/api/admin/backups', handleListBackups);
  app.post('/api/admin/backups/export', handleExportBackupSnapshot);
  app.post('/api/admin/backups/restore', handleMainAdminRestoreBackup);
  app.get('/api/admin/backups/cron', recoveryLimiter, handleDailyBackupCronHook);
  app.post('/api/admin/backups/cron', recoveryLimiter, handleDailyBackupCronHook);
  app.post('/api/cron/daily-backup', recoveryLimiter, handleDailyBackupCronHook);

  // Admin Account Deletion Governance & Customer Data Export Logging
  app.get('/api/admin/deletion-requests', handleAdminListDeletionRequests);
  app.post('/api/admin/deletion-requests/:requestId/decision', handleAdminDecideDeletionRequest);
  app.post('/api/admin/deletion-requests/:requestId/execute', handleMainAdminExecuteDeletionRequest);
  app.post('/api/admin/customers/export', handleAdminExportCustomers);

  // Customer Signup, Unified Email/Phone Login, Email Recovery, Persistent Session & Activity Logs
  app.post('/api/customer/auth/signup', authLimiter, (req: Request, res: Response) => handleCustomerSignup(req, res));
  app.post('/api/customer/auth/login', authLimiter, (req: Request, res: Response) => handleCustomerLogin(req, res));
  app.post('/api/customer/auth/forgot-password', recoveryLimiter, (req: Request, res: Response) => handleCustomerForgotPassword(req, res));
  app.post('/api/customer/auth/reset-password/confirm', recoveryLimiter, (req: Request, res: Response) => handleCustomerConfirmPasswordReset(req, res));
  app.post('/api/customer/auth/password-reset-complete', recoveryLimiter, (req: Request, res: Response) => handleCustomerPasswordResetComplete(req, res));
  app.post('/api/customer/auth/password/check-lockout', authLimiter, handleCustomerCheckPasswordLockout);
  app.post('/api/customer/auth/password/record-failure', authLimiter, handleCustomerRecordPasswordFailure);
  app.post('/api/customer/auth/password/reset-lockout', authLimiter, handleCustomerResetLockout);
  app.post('/api/customer/auth/session/establish', authLimiter, handleCustomerEstablishSession);
  app.post('/api/customer/auth/session/renew', authLimiter, (req: Request, res: Response) => handleCustomerRenewSession(req, res));
  app.get('/api/customer/auth/session', authLimiter, (req: Request, res: Response) => handleCustomerGetSession(req, res));
  app.post('/api/customer/auth/logout', handleCustomerLogout);
  app.post('/api/customer/auth/session/logout', handleCustomerLogout);
  app.post('/api/customer/auth/logout-all', authLimiter, (req: Request, res: Response) => handleCustomerLogoutAllSessions(req, res));
  app.post('/api/customer/profile', authLimiter, (req: Request, res: Response) => handleCustomerUpdateProfile(req, res));
  app.post('/api/customer/profile/sync-google', authLimiter, (req: Request, res: Response) => handleCustomerSyncGoogleProfile(req, res));
  app.get('/api/customer/activity', authLimiter, (req: Request, res: Response) => handleGetSelfCustomerActivityLogs(req, res));

  // Retired OTP HTTP endpoints (passwordless / wrong-password lockout & Firebase verification only)
  app.post('/api/customer/auth/challenge/start', otpLimiter, (_req: Request, res: Response) => {
    res.status(410).json({
      ok: false,
      code: 'OTP_FLOW_RETIRED',
      error: 'OTP challenge endpoints have been retired. Sign in with Email+Password, Phone+Password, or Google.',
    });
  });
  app.post('/api/customer/auth/challenge/verify', otpLimiter, (_req: Request, res: Response) => {
    res.status(410).json({
      ok: false,
      code: 'OTP_FLOW_RETIRED',
      error: 'OTP challenge endpoints have been retired. Sign in with Email+Password, Phone+Password, or Google.',
    });
  });

  // Customer Account Deletion Request Routes
  app.post('/api/account/deletion-request', recoveryLimiter, handleCustomerSubmitDeletionRequest);
  app.get('/api/account/deletion-request', authLimiter, handleCustomerGetDeletionStatus);

  // Customer Pre-Processing Order Modification & Cancellation Routes
  app.post('/api/orders/:orderId/customer-update', requireFeatureEnabled('orderCustomerMutations'), checkoutLimiter, handleCustomerOrderUpdate);
  app.post('/api/orders/:orderId/customer-cancel', requireFeatureEnabled('orderCustomerMutations'), checkoutLimiter, handleCustomerOrderCancel);

  // Four-Admin Team Governance, Separate Passwords, Permissions & Session Control Routes
  app.get('/api/admin/team', handleGetAdminTeam);
  app.post('/api/admin/team/requests', handleCreateAdminRequest);
  app.post('/api/admin/team/requests/:requestId/decision', handleDecideAdminRequest);
  app.post('/api/admin/team/members/remove', handleRemoveSecondaryAdmin);
  app.post('/api/admin/team/permissions', handleUpdateSecondaryAdminPermissions);
  app.post('/api/admin/team/pause', handleToggleSecondaryAdminPause);
  app.post('/api/admin/team/admin-password', authLimiter, (req: Request, res: Response) => handleMainAdminSetSeparatePassword(req, res));
  app.get('/api/admin/team/sessions', handleMainAdminListAdminSessions);
  app.post('/api/admin/team/sessions/revoke', (req: Request, res: Response) => handleMainAdminRevokeAdminSession(req, res));
  app.get('/api/admin/customer-activity', async (req: Request, res: Response) => {
    const caller = await requireMainAdminCaller(req, res);
    if (!caller) return;
    await handleAdminListCustomerActivityLogs(req, res);
  });

  // Server-Side Authenticated Admin Product Management Routes
  app.get('/api/admin/products/diagnostics', handleGetAdminProductDiagnostics);
  app.post('/api/admin/products', productMutationLimiter, handleCreateAdminProduct);
  app.put('/api/admin/products/:id', productMutationLimiter, handleUpdateAdminProduct);
  app.delete('/api/admin/products/:id', productMutationLimiter, handleDeleteAdminProduct);
  app.post('/api/admin/products/:id/approve', productMutationLimiter, handleApproveAdminProduct);
  app.post('/api/admin/products/:id/publish', productMutationLimiter, handlePublishAdminProduct);
  app.get('/api/admin/products/:id', handleGetAdminProduct);

  // Server-Side Authenticated Admin AI Product Assistant Routes
  app.post('/api/ai/admin/analyze-images', handleAnalyzeImagesOnly);
  app.post('/api/ai/admin/analyze-product', handleAnalyzeProduct);
  app.post('/api/ai/admin/edit-product', handleEditProductWithAi);
  app.post('/api/ai/admin/regenerate-descriptions', handleRegenerateDescriptions);
  app.post('/api/ai/admin/translate-missing', handleTranslateMissingFields);
  app.get('/api/ai/admin/cache-stats', handleAiCacheStats);
  app.post('/api/ai/admin/jobs', handleCreateAiProductJob);
  app.get('/api/ai/admin/jobs/:jobId', handleGetAiProductJob);
  app.post('/api/ai/admin/jobs/:jobId/cancel', handleCancelAiProductJob);
  app.post('/api/ai/admin/jobs/:jobId/retry', handleRetryAiProductJob);

  // Server-Side Authenticated Streaming Media Upload, Cleanup & Serving Routes
  app.options('/api/media/*', mediaCorsMiddleware);
  app.post('/api/media/upload', requireFeatureEnabled('mediaUpload'), mediaUploadLimiter, mediaCorsMiddleware, handleMediaUpload);
  app.post('/api/media/upload-chunk', requireFeatureEnabled('mediaUpload'), mediaUploadLimiter, mediaCorsMiddleware, handleMediaChunkUpload);
  app.delete('/api/media/upload-chunk/:uploadId', mediaCorsMiddleware, handleCancelChunkUpload);
  app.post('/api/media/check-duplicate', mediaCorsMiddleware, handleCheckDuplicateMedia);
  app.post('/api/media/cleanup', mediaCorsMiddleware, handleMediaCleanup);
  app.get('/api/media/status/:hash', mediaCorsMiddleware, handleGetMediaStatus);
  app.get('/api/media/list', mediaCorsMiddleware, handleListMedia);
  app.use('/media', createMediaServingRouter());

  // Server-side Transactional Order Creation (Atomic Stock Decrement & Authoritative Pricing)
  app.post('/api/orders/create', requireFeatureEnabled('checkoutWrites'), checkoutLimiter, handleCreateCustomerOrder);

  // Server-side Authoritative Checkout Validation & Idempotency Guard (Verified Customer Sessions Only - Guest Checkout Disabled)
  app.post('/api/orders/validate-checkout', requireFeatureEnabled('checkoutWrites'), checkoutLimiter, async (req: Request, res: Response) => {
    const auth = await authenticateVerifiedCustomerSession(req);
    if ('status' in auth) {
      res.status(auth.status).json({
        verified: false,
        code: auth.code,
        error: auth.details,
      });
      return;
    }

    const body = (req.body || {}) as {
      idempotencyKey?: string;
      items?: Array<{ productId: string; unitPrice?: number; quantity: number }>;
      couponCode?: string;
      discountAmount?: number;
      loyaltyRedeemed?: number;
      deliveryCharges?: number;
    };

    const now = Date.now();
    for (const [k, ts] of recentOrderNonces.entries()) {
      if (now - ts > 60_000) recentOrderNonces.delete(k);
    }

    if (typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()) {
      const scopedNonce = `${auth.caller.uid}:${body.idempotencyKey.trim().slice(0, 128)}`;
      if (recentOrderNonces.has(scopedNonce)) {
        res
          .status(409)
          .json({ error: 'Duplicate order submission blocked. Your previous request is already being processed.' });
        return;
      }
      if (!isTestRuntime()) {
        const services = getAdminFirebaseServices();
        if (services.ok) {
          const nonceDocId = crypto.createHash('sha256').update(scopedNonce).digest('hex');
          const nonceRef = services.firestore.collection('checkoutNonces').doc(nonceDocId);
          try {
            const isDuplicate = await services.firestore.runTransaction(async (tx) => {
              const snap = await tx.get(nonceRef);
              if (snap.exists && Number(snap.data()?.expiresAtMs || 0) > now) {
                return true;
              }
              tx.set(nonceRef, {
                uid: auth.caller.uid,
                createdAtMs: now,
                expiresAtMs: now + 60_000,
              });
              return false;
            });
            if (isDuplicate) {
              res
                .status(409)
                .json({ error: 'Duplicate order submission blocked. Your previous request is already being processed.' });
              return;
            }
          } catch {
            // Fall through to in-memory nonce tracking if Firestore is unavailable
          }
        }
      }
      if (recentOrderNonces.size >= MAX_ORDER_NONCES) {
        const oldestKey = recentOrderNonces.keys().next().value;
        if (oldestKey) recentOrderNonces.delete(oldestKey);
      }
      recentOrderNonces.set(scopedNonce, now);
    }

    if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 100) {
      res.status(400).json({ error: 'Cart is empty or exceeds maximum item count.' });
      return;
    }

    for (const item of body.items) {
      const qty = Number(item?.quantity);
      if (!item?.productId || !Number.isFinite(qty) || qty < 1 || qty > 500) {
        res.status(400).json({ error: 'Invalid item quantity or product reference.' });
        return;
      }
    }

    const authoritative = await validateAuthoritativeCheckout({
      items: body.items,
      couponCode: typeof body.couponCode === 'string' ? body.couponCode : '',
      clientDiscountAmount: Number(body.discountAmount || 0),
      clientLoyaltyRedeemed: Number(body.loyaltyRedeemed || 0),
      idToken: auth.caller.idToken,
    });

    if (!authoritative.ok) {
      res.status(authoritative.status).json({
        verified: false,
        code: authoritative.code,
        error: authoritative.error,
      });
      return;
    }

    const breakdown = authoritative.breakdown;
    res.json({
      verified: true,
      totalUnits: breakdown.totalUnits,
      subtotal: breakdown.productTotal,
      discount: breakdown.discountAmount,
      loyaltyRedeemed: breakdown.loyaltyRedeemed,
      netProductTotal: breakdown.netProductTotal,
      deliveryCharges: breakdown.deliveryCharges,
      advanceDeliveryPayment: breakdown.advanceDeliveryPayment,
      remainingCodAmount: breakdown.remainingCodAmount,
      qualifiesForFreeDelivery: breakdown.qualifiesForFreeDelivery,
      total: breakdown.grandTotal,
      validatedAt: new Date().toISOString(),
    });
  });

  // Feature-flagged Active Payment Methods Discovery
  app.get('/api/payments/methods', (_req: Request, res: Response) => {
    const status = getIntegrationStatus();
    res.json({
      developmentMode: 'cod_manual',
      activeMethods: [
        status.cod.enabled ? 'COD' : null,
        status.jazzcash.enabled && status.jazzcash.configured ? 'JazzCash' : null,
        status.easypaisa.enabled && status.easypaisa.configured ? 'Easypaisa' : null,
        status.card.enabled && status.card.configured ? 'Card' : null,
        status.raast.enabled && status.raast.configured ? 'Raast' : null,
      ].filter(Boolean),
      flags: {
        cod: status.cod.enabled,
        jazzcash: status.jazzcash.enabled,
        easypaisa: status.easypaisa.enabled,
        stripe: status.card.enabled,
        raast: status.raast.enabled,
        tcsCourier: status.tcs.enabled,
      },
    });
  });

  // Modular Payment Gateway Initiation Module (Verified Customer Sessions Only)
  app.post('/api/payments/initiate', requireFeatureEnabled('checkoutWrites'), checkoutLimiter, async (req: Request, res: Response) => {
    const auth = await authenticateVerifiedCustomerSession(req);
    if ('status' in auth) {
      res.status(auth.status).json({
        enabled: false,
        code: auth.code,
        error: auth.details,
      });
      return;
    }

    const body = (req.body || {}) as { paymentMethod?: string; orderNumber?: string; amount?: number };
    const method = typeof body.paymentMethod === 'string' && body.paymentMethod.trim() ? body.paymentMethod.trim() : 'COD';
    const orderNumber = typeof body.orderNumber === 'string' ? body.orderNumber.trim().slice(0, 64) : undefined;
    const status = getIntegrationStatus();

    if (method === 'COD') {
      res.json({
        enabled: status.cod.enabled,
        configured: true,
        mode: 'manual',
        paymentMethod: 'COD',
        paymentStatus: 'Unpaid',
        instructions:
          'Cash on Delivery confirmed. Payment will be collected in cash upon parcel delivery, and verified manually by NikZorah staff.',
      });
      return;
    }

    if (method === 'BankTransfer') {
      res.json({
        enabled: true,
        configured: true,
        mode: 'manual',
        paymentMethod: 'BankTransfer',
        paymentStatus: 'PendingVerification',
        instructions: 'Record your manual transfer reference for verification by the NikZorah order desk.',
      });
      return;
    }

    const gatewayMap: Record<string, IntegrationEntry> = {
      JazzCash: status.jazzcash,
      Easypaisa: status.easypaisa,
      Card: status.card,
      Raast: status.raast,
    };

    const gw = gatewayMap[method];
    if (!gw || !gw.enabled) {
      res.json({
        enabled: false,
        configured: false,
        mode: 'disabled',
        codFallback: true,
        paymentMethod: 'COD',
        paymentStatus: 'Unpaid',
        message: `${gw?.name || method} is currently disabled via feature flags. Cash on Delivery (COD) is active for all orders.`,
      });
      return;
    }

    if (!gw.configured) {
      res.json({
        enabled: true,
        configured: false,
        mode: 'manual',
        codFallback: true,
        paymentStatus: 'PendingVerification',
        message: `${gw.name} feature flag is enabled without merchant API keys. Order defaults to manual verification / COD.`,
      });
      return;
    }

    res.json({
      enabled: true,
      configured: true,
      mode: 'live',
      paymentStatus: 'PendingVerification',
      orderNumber,
      message: `${gw.name} session initialized. Awaiting verified gateway callback before marking Paid.`,
    });
  });

  // Official WhatsApp Business Cloud API Webhook Verification & Send Module
  app.get('/api/whatsapp/webhook', (req: Request, res: Response) => {
    const mode = req.query['hub.mode'];
    const token = typeof req.query['hub.verify_token'] === 'string' ? req.query['hub.verify_token'] : '';
    const challenge = req.query['hub.challenge'];
    const expected = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '';

    const tokenBuf = Buffer.from(token, 'utf8');
    const expectedBuf = Buffer.from(expected, 'utf8');
    const tokenMatches =
      Boolean(expected) &&
      tokenBuf.length === expectedBuf.length &&
      crypto.timingSafeEqual(tokenBuf, expectedBuf);

    if (mode === 'subscribe' && tokenMatches) {
      res.status(200).send(challenge);
      return;
    }
    res.sendStatus(403);
  });

  const whatsappWebhookFeed: Array<{
    id: string;
    text: string;
    imageUrl?: string;
    receivedAt: string;
  }> = [];

  app.get('/api/whatsapp/collection-updates', async (req: Request, res: Response) => {
    const caller = await verifyProductAdminCaller(req, res);
    if (!caller) return;
    const configured = Boolean(
      process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID
    );
    res.json({
      configured,
      sourceNumber: '03427111718',
      updates: whatsappWebhookFeed.slice(0, 12),
    });
  });

  app.post('/api/whatsapp/webhook', (req: Request, res: Response) => {
    if (!process.env.WHATSAPP_ACCESS_TOKEN || !process.env.WHATSAPP_PHONE_NUMBER_ID) {
      res.status(503).json({ configured: false, error: 'WhatsApp Cloud API credentials not configured.' });
      return;
    }

    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
    const sigHeader =
      typeof req.headers['x-hub-signature-256'] === 'string'
        ? req.headers['x-hub-signature-256']
        : undefined;
    const sigCheck = verifyWhatsAppWebhookSignature(
      rawBody,
      sigHeader,
      process.env.WHATSAPP_APP_SECRET
    );
    if (!sigCheck.valid) {
      const status = process.env.WHATSAPP_APP_SECRET ? 401 : 503;
      res.status(status).json({
        success: false,
        code: status === 503 ? 'WEBHOOK_SECRET_NOT_CONFIGURED' : 'INVALID_WEBHOOK_SIGNATURE',
        error: 'Webhook signature verification failed.',
      });
      return;
    }

    try {
      const payload = req.body as {
        entry?: Array<{
          changes?: Array<{
            value?: {
              messages?: Array<{
                id?: string;
                text?: { body?: string };
                image?: { caption?: string };
              }>;
            };
          }>;
        }>;
      };
      for (const entry of payload.entry || []) {
        for (const change of entry.changes || []) {
          for (const msg of change.value?.messages || []) {
            const text = msg.text?.body || msg.image?.caption || '';
            if (text.trim()) {
              whatsappWebhookFeed.unshift({
                id: msg.id || `msg_${Date.now()}`,
                text: text.trim().slice(0, 1500),
                receivedAt: new Date().toISOString(),
              });
              if (whatsappWebhookFeed.length > 24) {
                whatsappWebhookFeed.pop();
              }
            }
          }
        }
      }
    } catch {
      // Ignore malformed webhook envelopes
    }

    res.sendStatus(200);
  });

  app.post('/api/whatsapp/send', async (req: Request, res: Response) => {
    const caller = await verifyProductAdminCaller(req, res);
    if (!caller) return;
    const { to, message } = req.body as { to?: string; message?: string };
    if (!process.env.WHATSAPP_ACCESS_TOKEN || !process.env.WHATSAPP_PHONE_NUMBER_ID) {
      res.status(503).json({
        configured: false,
        error: 'WhatsApp Cloud API is awaiting WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID.',
      });
      return;
    }

    try {
      const apiRes = await fetch(
        `https://graph.facebook.com/v20.0/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            to,
            type: 'text',
            text: { body: String(message || '').slice(0, 1000) },
          }),
        }
      );
      const data = await apiRes.json();
      res.status(apiRes.status).json(data);
    } catch (err) {
      console.error('WhatsApp API error:', err);
      res.status(500).json({ error: 'Failed to contact WhatsApp Cloud API.' });
    }
  });

  // Dynamic SEO Sitemap & Robots.txt (canonical HTTPS URLs)
  app.get('/robots.txt', handleRobotsTxt);
  app.get('/sitemap.xml', handleSitemapXml);
  app.get('/llms.txt', handleLlmsTxt);

  // Server-side SEO HTML for public routes: unique title/meta/canonical,
  // JSON-LD and semantic fallback content in raw HTML (see server/seoHtml.ts).
  // On Vercel these paths are rewritten to this function; unknown paths are
  // not rewritten and return a real 404 instead of the SPA shell.
  app.get(PUBLIC_SEO_ROUTE_PATHS, handleSeoHtml);

  // Strict JSON 404 & Sanitized Error Boundary for all /api/* routes (prevents SPA HTML & stack/path leakage)
  app.use('/api', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.status(404).json({
      success: false,
      ok: false,
      message: 'Requested API endpoint not found.',
      errorCode: 'API_ROUTE_NOT_FOUND',
      error: {
        code: 'API_ROUTE_NOT_FOUND',
        details: 'Requested API endpoint not found.',
      },
    });
  });

  app.use('/api', (err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const errObj = (err && typeof err === 'object' ? err : {}) as {
      type?: string;
      status?: number;
      statusCode?: number;
      message?: string;
    };
    const isPayloadTooLarge =
      errObj.type === 'entity.too.large' || errObj.status === 413 || errObj.statusCode === 413;
    if (isPayloadTooLarge) {
      if (res.headersSent) return;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.status(413).json({
        success: false,
        ok: false,
        message: 'Request payload exceeds the allowed size limit for this endpoint.',
        errorCode: 'PAYLOAD_TOO_LARGE',
        error: {
          code: 'PAYLOAD_TOO_LARGE',
          details: 'Request payload exceeds the allowed size limit for this endpoint.',
        },
      });
      return;
    }

    const details = err instanceof Error ? err.message : 'Unexpected API error.';
    console.error('[API Error]', details);
    void defaultSecurityMonitoring.raiseAlert({
      triggerType: 'critical_system_error',
      severity: 'high',
      targetPath: req.path || '/api',
      clientIp: extractClientIp(req),
      summary: `API internal error boundary triggered on ${req.path || '/api'}: ${details}`,
    });
    if (res.headersSent) return;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.status(500).json({
      success: false,
      ok: false,
      message: 'An unexpected server error occurred. Please try again.',
      errorCode: 'INTERNAL_SERVER_ERROR',
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        details: 'An unexpected server error occurred. Please try again.',
      },
    });
  });

  return app;
}
