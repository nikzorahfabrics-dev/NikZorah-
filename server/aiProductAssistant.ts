import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { Request, Response } from 'express';
import {
  analyzeProductImagesAndSupplierText,
  analyzeUploadedImagesWithVision,
  createGeminiVisionClient,
  editProductWithAiInstruction,
  regenerateBilingualDescriptions,
  validateVisionImages,
  type CategoryHint,
  type VisionImageInput,
} from './services/productVisionService';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface FirebaseClientConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseConfig(): FirebaseClientConfig {
  try {
    const cfgPath = path.resolve(__dirname, '..', 'firebase-applet-config.json');
    const raw = fs.readFileSync(cfgPath, 'utf-8');
    return JSON.parse(raw) as FirebaseClientConfig;
  } catch {
    return {
      projectId: process.env.FIREBASE_PROJECT_ID || '',
      firestoreDatabaseId: process.env.FIRESTORE_DATABASE_ID || '(default)',
    };
  }
}

const firebaseConfig = loadFirebaseConfig();

// Cache Google x509 public certs for Firebase ID token cryptographic verification
let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (now < certsExpiresAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error('Unable to fetch Firebase public signing certificates.');
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = (await resp.json()) as Record<string, string>;
  certsExpiresAt = now + maxAgeSec * 1000;
  return cachedCerts;
}

function base64UrlDecode(segment: string): Buffer {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed Firebase ID token.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
  };

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported token signing algorithm.');
  }

  const certs = await getFirebasePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error('Signing certificate not found for token.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const sigBuf = base64UrlDecode(sigB64);
  if (!verifier.verify(certPem, sigBuf)) {
    throw new Error('Invalid Firebase ID token signature.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const projectId = firebaseConfig.projectId;
  if (!projectId || payload.aud !== projectId) {
    throw new Error('Token audience mismatch.');
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Token issuer mismatch.');
  }
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) {
    throw new Error('Invalid token subject.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Firebase session expired. Please sign in again.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Token issued-at claim invalid.');
  }

  return {
    uid: payload.sub,
    email: (payload.email || '').toLowerCase(),
    emailVerified: Boolean(payload.email_verified),
  };
}

const BOOTSTRAPPED_ADMIN_EMAIL = 'nikzorahfabrics@gmail.com';
const PRODUCT_STAFF_ROLES = new Set(['super_admin', 'product_manager']);

async function verifyProductAdminCaller(
  req: Request,
  res: Response
): Promise<VerifiedFirebaseUser | null> {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    res.status(401).json({ error: 'Authentication required. Please sign in as NikZorah Admin.' });
    return null;
  }

  const idToken = match[1].trim();
  let caller: VerifiedFirebaseUser;
  try {
    caller = await verifyFirebaseIdToken(idToken);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Invalid session token.';
    res.status(401).json({ error: msg });
    return null;
  }

  if (!caller.emailVerified) {
    res.status(403).json({ error: 'Verified email required for Admin AI actions.' });
    return null;
  }

  if (caller.email === BOOTSTRAPPED_ADMIN_EMAIL) {
    return caller;
  }

  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const staffUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(dbId)}/documents/staffRoles/${encodeURIComponent(caller.uid)}`;

  try {
    const roleResp = await fetch(staffUrl, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!roleResp.ok) {
      res.status(403).json({ error: 'Only authorized NikZorah product administrators can use AI listing tools.' });
      return null;
    }
    const roleDoc = (await roleResp.json()) as {
      fields?: {
        active?: { booleanValue?: boolean };
        role?: { stringValue?: string };
      };
    };
    const isActive = Boolean(roleDoc.fields?.active?.booleanValue);
    const roleName = roleDoc.fields?.role?.stringValue || '';
    if (!isActive || !PRODUCT_STAFF_ROLES.has(roleName)) {
      res.status(403).json({ error: 'Insufficient admin permissions (super_admin or product_manager required).' });
      return null;
    }
    return caller;
  } catch {
    res.status(403).json({ error: 'Unable to verify staff permissions.' });
    return null;
  }
}

export async function handleAnalyzeImagesOnly(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  const ai = createGeminiVisionClient();
  if (!ai) {
    res.status(503).json({
      configured: false,
      error: 'GEMINI_API_KEY is not configured in Settings > Secrets. Add your Gemini API key to enable Vision AI.',
    });
    return;
  }

  try {
    const body = req.body as {
      images?: VisionImageInput[];
      availableCategories?: CategoryHint[];
    };
    const validImageParts = validateVisionImages(Array.isArray(body.images) ? body.images : []);
    if (validImageParts.length === 0) {
      res.status(400).json({
        error: 'Upload at least one JPEG, PNG, or WebP product image to run Vision AI analysis.',
      });
      return;
    }

    const availableCats = Array.isArray(body.availableCategories) ? body.availableCategories : [];
    const result = await analyzeUploadedImagesWithVision(ai, validImageParts, availableCats);

    res.json({
      configured: true,
      ...result,
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error('Vision AI Image Analyze error:', detail);
    res.status(500).json({ error: 'Failed to inspect product images with Vision AI.', detail });
  }
}

export async function handleAnalyzeProduct(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  const ai = createGeminiVisionClient();
  if (!ai) {
    res.status(503).json({
      configured: false,
      error: 'GEMINI_API_KEY is not configured in Settings > Secrets. Add your Gemini API key to enable AI analysis.',
    });
    return;
  }

  try {
    const body = req.body as {
      supplierDetails?: string;
      images?: VisionImageInput[];
      availableCategories?: CategoryHint[];
      existingSkus?: string[];
    };

    const supplierDetails =
      typeof body.supplierDetails === 'string' ? body.supplierDetails.trim().slice(0, 5000) : '';
    const availableCats = Array.isArray(body.availableCategories) ? body.availableCategories : [];
    const validImageParts = validateVisionImages(Array.isArray(body.images) ? body.images : []);

    if (!supplierDetails && validImageParts.length === 0) {
      res.status(400).json({
        error: 'Please paste supplier product details or upload at least one product image for AI analysis.',
      });
      return;
    }

    const result = await analyzeProductImagesAndSupplierText(ai, {
      supplierDetails,
      images: validImageParts,
      availableCategories: availableCats,
    });

    res.json({
      configured: true,
      ...result,
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error('AI Product Analyze error:', detail);
    res.status(500).json({ error: 'Failed to analyze product with AI.', detail });
  }
}

export async function handleEditProductWithAi(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  const ai = createGeminiVisionClient();
  if (!ai) {
    res.status(503).json({
      configured: false,
      error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
    });
    return;
  }

  try {
    const body = req.body as {
      command?: string;
      productDraft?: Record<string, unknown>;
      originalSupplierDetails?: string;
    };

    const command = typeof body.command === 'string' ? body.command.trim().slice(0, 500) : '';
    if (!command) {
      res.status(400).json({ error: 'Please select or enter an AI editing command.' });
      return;
    }

    const updates = await editProductWithAiInstruction(ai, {
      command,
      productDraft: body.productDraft || {},
      originalSupplierDetails: body.originalSupplierDetails || '',
    });

    res.json({ configured: true, updates });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error('AI Product Editor error:', detail);
    res.status(500).json({ error: 'Unable to apply AI edit right now.', detail });
  }
}

export async function handleRegenerateDescriptions(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  const ai = createGeminiVisionClient();
  if (!ai) {
    res.status(503).json({
      configured: false,
      error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
    });
    return;
  }

  try {
    const body = req.body as {
      productDraft?: Record<string, unknown>;
      originalSupplierDetails?: string;
    };

    const descriptions = await regenerateBilingualDescriptions(ai, {
      productDraft: body.productDraft || {},
      originalSupplierDetails: body.originalSupplierDetails || '',
    });

    res.json({ configured: true, descriptions });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error('AI Regenerate Descriptions error:', detail);
    res.status(500).json({ error: 'Unable to regenerate descriptions.', detail });
  }
}
