import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  classifyGeminiApiError,
  generateContentWithVisionFallback,
  generateJsonWithVisionFallback,
} from './services/productVisionService.js';
import {
  authenticateProductAdmin,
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
  verifyProductAdminCaller,
} from './aiProductAssistant.js';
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
  ADMIN_NOTIFICATION_EMAIL,
  calculateCheckoutBreakdown,
  FREE_DELIVERY_MIN_TOTAL_UNITS,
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

export function createApiApp(): Express {
  const app = express();
  app.use(express.json({ limit: '45mb' }));

  app.use(['/api/admin', '/api/ai/admin', '/api/media', '/api/integrations'], (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
  });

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

  // Integration Credentials Status (no private server secrets exposed)
  app.get('/api/integrations/status', (_req: Request, res: Response) => {
    res.json(getIntegrationStatus());
  });

  // Customer AI Assistant Inquiry Image Upload (validated JPG/PNG/WEBP, max 10MB)
  app.options('/api/ai/assistant/upload-image', mediaCorsMiddleware);
  app.post('/api/ai/assistant/upload-image', mediaCorsMiddleware, handleCustomerAssistantImageUpload);

  // Server-Side Grounded AI Shopping Assistant (English, Urdu, Roman Urdu + Multimodal Image Analysis)
  app.post('/api/ai/assistant', async (req: Request, res: Response) => {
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

      const catalogList = Array.isArray(body.catalogContext) ? body.catalogContext.slice(0, 60) : [];
      const kbList = Array.isArray(body.knowledgeBase) ? body.knowledgeBase.slice(0, 30) : [];
      const ordersList =
        body.isAuthenticated && Array.isArray(body.recentOrdersSummary)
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

Customer Authenticated: ${Boolean(body.isAuthenticated)}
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
  app.post('/api/ai/tts', async (req: Request, res: Response) => {
    try {
      const body = req.body as { text?: string; voiceName?: string };
      const text = typeof body.text === 'string' ? body.text.trim().slice(0, 800) : '';
      if (!text) {
        res.status(400).json({ error: 'Text is required for speech synthesis.' });
        return;
      }
      if (!speechAiClient) {
        res.status(503).json({ error: 'GEMINI_API_KEY not configured.' });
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
      res.status(500).json({ error: 'Unable to synthesize speech right now.', detail });
    }
  });

  // Free-tier Voice Transcription
  app.post('/api/ai/transcribe', async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        audioBase64?: string;
        mimeType?: string;
        language?: 'en' | 'ur' | 'roman-ur';
      };
      const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
      const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim() : 'audio/webm';
      if (!audioBase64) {
        res.status(400).json({ error: 'Recorded audio is required.' });
        return;
      }
      if (!speechAiClient) {
        res.status(503).json({ error: 'GEMINI_API_KEY not configured.' });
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
  app.post('/api/ai/smart-search', async (req: Request, res: Response) => {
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

  // Exclusive Super Admin Session Verification
  app.get('/api/admin/auth/verify', async (req: Request, res: Response) => {
    const authResult = await authenticateProductAdmin(req);
    if ('status' in authResult) {
      res.status(authResult.status).json({
        authorized: false,
        error: authResult.details,
        code: authResult.code,
        ...(authResult.diagnostics ? { diagnostics: authResult.diagnostics } : {}),
      });
      return;
    }
    const configStatus = getServerAdminConfigStatus();
    res.json({
      authorized: true,
      role: 'super_admin',
      uid: authResult.caller.uid,
      email: authResult.caller.email,
      emailVerified: authResult.caller.emailVerified,
      signInProvider: authResult.caller.signInProvider,
      diagnostics: authResult.diagnostics,
      adminEmail: PRIMARY_ADMIN_EMAIL,
      notificationEmail: ADMIN_NOTIFICATION_EMAIL,
      supportEmail: configStatus.supportEmail,
      adminEnvMismatch: configStatus.adminEnvMismatch,
    });
  });

  // Server-Side Authenticated Admin Product Management Routes
  app.get('/api/admin/products/diagnostics', handleGetAdminProductDiagnostics);
  app.post('/api/admin/products', handleCreateAdminProduct);
  app.put('/api/admin/products/:id', handleUpdateAdminProduct);
  app.delete('/api/admin/products/:id', handleDeleteAdminProduct);
  app.post('/api/admin/products/:id/approve', handleApproveAdminProduct);
  app.post('/api/admin/products/:id/publish', handlePublishAdminProduct);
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
  app.post('/api/media/upload', mediaCorsMiddleware, handleMediaUpload);
  app.post('/api/media/upload-chunk', mediaCorsMiddleware, handleMediaChunkUpload);
  app.delete('/api/media/upload-chunk/:uploadId', mediaCorsMiddleware, handleCancelChunkUpload);
  app.post('/api/media/check-duplicate', mediaCorsMiddleware, handleCheckDuplicateMedia);
  app.post('/api/media/cleanup', mediaCorsMiddleware, handleMediaCleanup);
  app.get('/api/media/status/:hash', mediaCorsMiddleware, handleGetMediaStatus);
  app.get('/api/media/list', mediaCorsMiddleware, handleListMedia);
  app.use('/media', createMediaServingRouter());

  // Server-side Checkout Validation & Idempotency Guard
  app.post('/api/orders/validate-checkout', (req: Request, res: Response) => {
    const body = req.body as {
      idempotencyKey?: string;
      items?: Array<{ productId: string; unitPrice: number; quantity: number }>;
      discountAmount?: number;
      loyaltyRedeemed?: number;
      deliveryCharges?: number;
    };

    const now = Date.now();
    for (const [k, ts] of recentOrderNonces.entries()) {
      if (now - ts > 60_000) recentOrderNonces.delete(k);
    }

    if (body.idempotencyKey) {
      if (recentOrderNonces.has(body.idempotencyKey)) {
        res
          .status(409)
          .json({ error: 'Duplicate order submission blocked. Your previous request is already being processed.' });
        return;
      }
      recentOrderNonces.set(body.idempotencyKey, now);
    }

    if (!Array.isArray(body.items) || body.items.length === 0) {
      res.status(400).json({ error: 'Cart is empty.' });
      return;
    }

    for (const item of body.items) {
      const qty = Number(item.quantity);
      const price = Number(item.unitPrice);
      if (!Number.isFinite(qty) || qty < 1 || qty > 500 || !Number.isFinite(price) || price < 0) {
        res.status(400).json({ error: 'Invalid item quantity or pricing.' });
        return;
      }
    }

    const breakdown = calculateCheckoutBreakdown(
      body.items,
      Number(body.discountAmount || 0),
      Number(body.loyaltyRedeemed || 0)
    );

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

  // Modular Payment Gateway Initiation Module
  app.post('/api/payments/initiate', (req: Request, res: Response) => {
    const body = req.body as { paymentMethod?: string; orderNumber?: string; amount?: number };
    const method = body.paymentMethod || 'COD';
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
      orderNumber: body.orderNumber,
      message: `${gw.name} session initialized. Awaiting verified gateway callback before marking Paid.`,
    });
  });

  // Official WhatsApp Business Cloud API Webhook Verification & Send Module
  app.get('/api/whatsapp/webhook', (req: Request, res: Response) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (
      mode === 'subscribe' &&
      process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN &&
      token === process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN
    ) {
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

  app.get('/api/whatsapp/collection-updates', (_req: Request, res: Response) => {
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

  // Dynamic SEO Sitemap & Robots.txt
  app.get('/robots.txt', (req: Request, res: Response) => {
    const baseUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
    res.type('text/plain').send(
      `User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /account\nSitemap: ${baseUrl}/sitemap.xml\n`
    );
  });

  app.get('/sitemap.xml', (req: Request, res: Response) => {
    const baseUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
    const routes = [
      '/',
      '/shop',
      '/fabrics',
      '/watches',
      '/collections',
      '/new-arrivals',
      '/best-sellers',
      '/sale',
      '/about',
      '/contact',
      '/faq',
      '/shipping-policy',
      '/return-policy',
      '/privacy-policy',
      '/cancellation-policy',
      '/terms',
    ];
    const urls = routes
      .map(
        (route) =>
          `  <url>\n    <loc>${baseUrl}${route}</loc>\n    <changefreq>daily</changefreq>\n  </url>`
      )
      .join('\n');

    res
      .type('application/xml')
      .send(
        `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>`
      );
  });

  // Strict JSON 404 & Error Boundary for all /api/* routes (prevents SPA HTML leakage)
  app.use('/api', (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.status(404).json({
      success: false,
      ok: false,
      message: `API endpoint not found: ${req.method} ${req.originalUrl}`,
      errorCode: 'API_ROUTE_NOT_FOUND',
      error: {
        code: 'API_ROUTE_NOT_FOUND',
        details: `No API handler registered for ${req.method} ${req.originalUrl}`,
      },
    });
  });

  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const details = err instanceof Error ? err.message : 'Unexpected API error.';
    console.error('[API Error]', details);
    if (res.headersSent) return;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.status(500).json({
      success: false,
      ok: false,
      message: details,
      errorCode: 'INTERNAL_SERVER_ERROR',
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        details,
      },
    });
  });

  return app;
}
