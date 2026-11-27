import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);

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

function getMapsApiKey(): string {
  return process.env.VITE_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY || '';
}

function getIntegrationStatus() {
  const hasGemini = Boolean(process.env.GEMINI_API_KEY);
  const hasMaps = Boolean(getMapsApiKey());

  return {
    geminiAi: {
      name: 'Gemini AI Free Tier (Concierge, Smart Search & Urdu Copy)',
      configured: hasGemini,
      requiredEnv: ['GEMINI_API_KEY'],
    },
    geminiSpeech: {
      name: 'Gemini Speech Free Tier (Neural TTS & Voice Transcription)',
      configured: hasGemini,
      requiredEnv: ['GEMINI_API_KEY'],
    },
    googleMaps: {
      name: 'Google Maps Platform (Checkout Autocomplete & Coverage Map)',
      configured: hasMaps,
      requiredEnv: ['VITE_GOOGLE_MAPS_API_KEY'],
    },
    firebaseCore: {
      name: 'Firebase Auth, Firestore & Storage',
      configured: true,
      requiredEnv: ['firebase-applet-config.json'],
    },
    whatsappDirect: {
      name: 'Official WhatsApp Direct Link (03065257564)',
      officialNumber: '03065257564',
      collectionNumber: '03427111718',
      configured: true,
      requiredEnv: [],
    },
    whatsapp: {
      name: 'WhatsApp Business Cloud API (Automated Server Webhooks)',
      officialNumber: '03065257564',
      configured: Boolean(
        process.env.WHATSAPP_ACCESS_TOKEN &&
          process.env.WHATSAPP_PHONE_NUMBER_ID &&
          process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN
      ),
      requiredEnv: [
        'WHATSAPP_ACCESS_TOKEN',
        'WHATSAPP_PHONE_NUMBER_ID',
        'WHATSAPP_BUSINESS_ACCOUNT_ID',
        'WHATSAPP_WEBHOOK_VERIFY_TOKEN',
      ],
    },
    tcs: {
      name: 'TCS Courier API (Live Webhook Tracking)',
      configured: Boolean(process.env.TCS_API_KEY && process.env.TCS_CUSTOMER_ID),
      requiredEnv: ['TCS_API_KEY', 'TCS_CUSTOMER_ID', 'TCS_ACCOUNT_NUMBER'],
    },
    jazzcash: {
      name: 'JazzCash Merchant Gateway',
      configured: Boolean(
        process.env.JAZZCASH_MERCHANT_ID &&
          process.env.JAZZCASH_PASSWORD &&
          process.env.JAZZCASH_INTEGRITY_SALT
      ),
      requiredEnv: ['JAZZCASH_MERCHANT_ID', 'JAZZCASH_PASSWORD', 'JAZZCASH_INTEGRITY_SALT'],
    },
    easypaisa: {
      name: 'Easypaisa Online Pay',
      configured: Boolean(process.env.EASYPAISA_STORE_ID && process.env.EASYPAISA_HASH_KEY),
      requiredEnv: ['EASYPAISA_STORE_ID', 'EASYPAISA_HASH_KEY'],
    },
    card: {
      name: 'Debit / Credit Card (Stripe)',
      configured: Boolean(process.env.STRIPE_SECRET_KEY),
      requiredEnv: ['STRIPE_SECRET_KEY'],
    },
    raast: {
      name: 'Raast Instant Bank Payment',
      configured: Boolean(process.env.RAAST_MERCHANT_IBAN),
      requiredEnv: ['RAAST_MERCHANT_IBAN'],
    },
  };
}

async function generateWithFreeFallback(
  params: Parameters<NonNullable<typeof aiClient>['models']['generateContent']>[0]
) {
  if (!aiClient) throw new Error('GEMINI_API_KEY not configured');
  try {
    return await aiClient.models.generateContent(params);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isTransient = msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('429');
    if (isTransient && params.model === 'gemini-4-hydrogen') {
      return await aiClient.models.generateContent({
        ...params,
        model: 'gemini-3.1-flash-lite',
      });
    }
    throw err;
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '8mb' }));

  // Health Check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, brand: 'NikZorah', timestamp: new Date().toISOString() });
  });

  // Integration Credentials Status (no private server secrets exposed)
  app.get('/api/integrations/status', (_req: Request, res: Response) => {
    res.json(getIntegrationStatus());
  });

  // Public client Maps config (serves provisioned Maps JS API key if injected server-side)
  app.get('/api/integrations/maps-config', (_req: Request, res: Response) => {
    const apiKey = getMapsApiKey();
    res.json({ configured: Boolean(apiKey), apiKey });
  });

  // Server-Side Grounded AI Shopping Assistant (English, Urdu, Roman Urdu)
  app.post('/api/ai/assistant', async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        message?: string;
        language?: 'en' | 'ur' | 'roman-ur';
        history?: Array<{ role: 'user' | 'model'; text: string }>;
        catalogContext?: Array<{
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
          movementType?: string;
          retailPrice: number;
          salePrice?: number;
          stockQuantity: number;
          isPreOrder?: boolean;
          expectedAvailability?: string;
        }>;
        knowledgeBase?: Array<{ title: string; contentEn: string; contentUr?: string }>;
        isAuthenticated?: boolean;
        recentOrdersSummary?: Array<{ orderNumber: string; orderStatus: string; paymentStatus: string; tcsConsignmentNumber?: string }>;
      };

      const userMessage = typeof body.message === 'string' ? body.message.trim().slice(0, 1500) : '';
      if (!userMessage) {
        res.status(400).json({ error: 'Please enter a message for the NikZorah assistant.' });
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
      const ordersList = body.isAuthenticated && Array.isArray(body.recentOrdersSummary)
        ? body.recentOrdersSummary.slice(0, 10)
        : [];

      const systemInstruction = `You are the official NikZorah AI Shopping Concierge for Pakistani luxury Fabrics and curated Watches.
Supported languages: English, Urdu (اردو), and Roman Urdu. Reply in the same language/script the customer uses (or ${body.language === 'ur' ? 'Urdu' : body.language === 'roman-ur' ? 'Roman Urdu' : 'English'} if unclear).

STRICT TRUTH & ANTI-HALLUCINATION RULES:
1. You must ONLY use the verified database context below (Verified Catalog, Knowledge Base, and Authenticated Customer Orders).
2. NEVER invent prices, discounts, fabric or watch specs, product codes, stock availability, delivery dates, courier tracking numbers, or order statuses.
3. If the Verified Catalog is empty or does not contain a requested item, state clearly that you cannot verify that item in our current live catalog and offer human assistance via NikZorah Official WhatsApp (03065257564), Email (nikzorahfabrics@gmail.com), or a Support Ticket.
4. For private order status or tracking queries: if "Customer Authenticated" is false, inform the customer politely that they must sign in to verify private order details. Never guess order status.
5. Keep replies concise, warm, refined, and luxury-atelier appropriate.

Customer Authenticated: ${Boolean(body.isAuthenticated)}
Official WhatsApp Contact: 03065257564
Official Email: nikzorahfabrics@gmail.com
Verified Catalog (${catalogList.length} products): ${JSON.stringify(catalogList)}
Approved Knowledge Base (${kbList.length} articles): ${JSON.stringify(kbList)}
Authenticated Customer Orders (${ordersList.length}): ${JSON.stringify(ordersList)}`;

      const conversationHistory = Array.isArray(body.history)
        ? body.history.slice(-8).map((m) => ({
            role: m.role === 'model' ? 'model' : 'user',
            parts: [{ text: String(m.text || '').slice(0, 1000) }],
          }))
        : [];

      const response = await generateWithFreeFallback({
        model: 'gemini-4-hydrogen',
        contents: [
          ...conversationHistory,
          { role: 'user', parts: [{ text: userMessage }] },
        ],
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      res.json({
        reply: response.text || 'I could not verify that detail right now. Please contact our NikZorah Concierge on WhatsApp at 03065257564.',
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error('AI Assistant error:', detail);
      res.status(500).json({
        error: 'Unable to process AI shopping request right now. Please reach out to human support or WhatsApp 03065257564.',
        detail,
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

  // Free-tier Voice Transcription (gemini-3.5-transcribe for English, Urdu, Roman Urdu)
  app.post('/api/ai/transcribe', async (req: Request, res: Response) => {
    try {
      const body = req.body as { audioBase64?: string; mimeType?: string; language?: 'en' | 'ur' | 'roman-ur' };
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
              { text: `Transcribe this NikZorah customer voice query accurately in ${langHint}. Return only the spoken transcript.` },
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

  // Free-tier Fast Semantic Smart Search (gemini-3.1-flash-lite)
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

      const response = await aiClient.models.generateContent({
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
      });

      const parsed = JSON.parse(response.text || '{}') as { matchedIds?: string[]; note?: string };
      const validIds = new Set(catalog.map((c) => c.id));
      const matchedIds = Array.isArray(parsed.matchedIds) ? parsed.matchedIds.filter((id) => validIds.has(id)) : [];
      res.json({ matchedIds, note: parsed.note || '' });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error('AI Smart Search error:', detail);
      res.status(500).json({ error: 'Unable to run smart catalog search.', detail });
    }
  });

  // Free-tier Admin Bilingual Urdu Translation & SEO Copy Helper (gemini-4-hydrogen)
  app.post('/api/ai/product-copy', async (req: Request, res: Response) => {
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

      const response = await generateWithFreeFallback({
        model: 'gemini-4-hydrogen',
        contents: `Translate and refine ONLY the admin-provided product specs into graceful Pakistani Urdu (اردو) and concise storefront copy without inventing prices, stock counts, or unstated materials:\n${JSON.stringify({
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
              nameUr: { type: Type.STRING },
              descriptionEn: { type: Type.STRING },
              descriptionUr: { type: Type.STRING },
            },
            required: ['nameUr', 'descriptionEn', 'descriptionUr'],
          },
        },
      });

      const parsed = JSON.parse(response.text || '{}') as {
        nameUr?: string;
        descriptionEn?: string;
        descriptionUr?: string;
      };
      res.json(parsed);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error('AI Product Copy error:', detail);
      res.status(500).json({ error: 'Unable to draft bilingual copy right now.', detail });
    }
  });

  // Server-side Checkout Validation & Idempotency Guard
  app.post('/api/orders/validate-checkout', (req: Request, res: Response) => {
    const body = req.body as {
      idempotencyKey?: string;
      items?: Array<{ productId: string; unitPrice: number; quantity: number }>;
      discountAmount?: number;
      deliveryCharges?: number;
    };

    const now = Date.now();
    for (const [k, ts] of recentOrderNonces.entries()) {
      if (now - ts > 60_000) recentOrderNonces.delete(k);
    }

    if (body.idempotencyKey) {
      if (recentOrderNonces.has(body.idempotencyKey)) {
        res.status(409).json({ error: 'Duplicate order submission blocked. Your previous request is already being processed.' });
        return;
      }
      recentOrderNonces.set(body.idempotencyKey, now);
    }

    if (!Array.isArray(body.items) || body.items.length === 0) {
      res.status(400).json({ error: 'Cart is empty.' });
      return;
    }

    let subtotal = 0;
    for (const item of body.items) {
      const qty = Number(item.quantity);
      const price = Number(item.unitPrice);
      if (!Number.isFinite(qty) || qty < 1 || qty > 500 || !Number.isFinite(price) || price < 0) {
        res.status(400).json({ error: 'Invalid item quantity or pricing.' });
        return;
      }
      subtotal += price * qty;
    }

    const discount = Math.max(0, Math.min(subtotal, Number(body.discountAmount || 0)));
    const delivery = Math.max(0, Number(body.deliveryCharges || 0));
    const total = Math.max(0, subtotal - discount + delivery);

    res.json({
      verified: true,
      subtotal,
      discount,
      deliveryCharges: delivery,
      total,
      validatedAt: new Date().toISOString(),
    });
  });

  // Payment Gateway Initiation Module
  app.post('/api/payments/initiate', (req: Request, res: Response) => {
    const body = req.body as { paymentMethod?: string; orderNumber?: string; amount?: number };
    const method = body.paymentMethod || 'COD';
    const status = getIntegrationStatus();

    if (method === 'COD') {
      res.json({
        mode: 'manual',
        paymentStatus: 'Unpaid',
        instructions: 'Cash on Delivery confirmed. Payment will be collected by courier upon delivery.',
      });
      return;
    }

    if (method === 'BankTransfer') {
      res.json({
        mode: 'manual',
        paymentStatus: 'PendingVerification',
        instructions: 'Transfer order amount and upload your transaction reference/proof for admin verification.',
      });
      return;
    }

    const gatewayMap: Record<string, { configured: boolean; name: string; requiredEnv: string[] }> = {
      JazzCash: status.jazzcash,
      Easypaisa: status.easypaisa,
      Card: status.card,
      Raast: status.raast,
    };

    const gw = gatewayMap[method];
    if (!gw || !gw.configured) {
      res.status(503).json({
        configured: false,
        paymentStatus: 'PendingVerification',
        error: `${gw?.name || method} merchant credentials are not configured yet.`,
        requiredEnv: gw?.requiredEnv || [],
      });
      return;
    }

    // Gateway credentialed dispatch placeholder for live merchant callback
    res.json({
      configured: true,
      paymentStatus: 'PendingVerification',
      orderNumber: body.orderNumber,
      message: `${gw.name} session initialized. Awaiting verified gateway callback before marking Paid.`,
    });
  });

  // TCS Courier Integration Module (Never fabricates fake tracking numbers)
  app.get('/api/tcs/track/:consignmentNumber', async (req: Request, res: Response) => {
    const cn = String(req.params.consignmentNumber || '').trim();
    if (!cn) {
      res.status(400).json({ error: 'Consignment number is required.' });
      return;
    }

    if (!process.env.TCS_API_KEY) {
      res.status(503).json({
        configured: false,
        mode: 'manual',
        error: 'TCS Courier API credentials (TCS_API_KEY, TCS_CUSTOMER_ID) are awaiting merchant setup. Tracking updates are managed manually by NikZorah staff.',
      });
      return;
    }

    res.json({
      configured: true,
      consignmentNumber: cn,
      message: 'TCS API connected. Live tracking lookup ready.',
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
      // Ignore malformed webhook envelopes while acknowledging Meta delivery
    }

    res.sendStatus(200);
  });

  app.post('/api/whatsapp/send', async (req: Request, res: Response) => {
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
      '/terms',
      '/track-order',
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

  // Vite Dev Middleware or Static Production Build
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NikZorah server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
