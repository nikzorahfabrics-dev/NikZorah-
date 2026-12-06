import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { Request, Response } from 'express';
import {
  analyzeProductImagesAndSupplierText,
  analyzeUploadedImagesWithVision,
  classifyGeminiApiError,
  createGeminiVisionClient,
  editProductWithAiInstruction,
  generateMissingProductTranslations,
  getAiCacheStats,
  ProductAiError,
  regenerateBilingualDescriptions,
  resolveVisionImages,
  validateVisionVideos,
  type CategoryHint,
  type StagedFullProductOutput,
  type VisionImageInput,
  type VisionMediaInput,
} from './services/productVisionService.js';
import type { AiProductJobStatus } from '../src/types/nikzorah';
import {
  ADMIN_NOTIFICATION_EMAIL,
  ADMIN_REAUTH_MAX_AGE_SEC,
  MAX_ADMINS,
  MAX_SECONDARY_ADMINS,
  PRIMARY_ADMIN_EMAIL,
  PUBLIC_SUPPORT_EMAIL,
  isMainAdminEmail,
  normalizeEmail,
  normalizeSecondaryAdminList,
  parseAdditionalAdminEmailsFromEnv,
} from '../shared/businessPolicy.js';

const __filename =
  typeof import.meta !== 'undefined' && import.meta.url
    ? fileURLToPath(import.meta.url)
    : path.join(process.cwd(), 'server', 'aiProductAssistant.ts');
const __dirname = path.dirname(__filename);

interface FirebaseClientConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseConfig(): FirebaseClientConfig {
  const candidatePaths = [
    path.resolve(__dirname, '..', 'firebase-applet-config.json'),
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
  ];
  for (const cfgPath of candidatePaths) {
    try {
      if (fs.existsSync(cfgPath)) {
        const raw = fs.readFileSync(cfgPath, 'utf-8');
        return JSON.parse(raw) as FirebaseClientConfig;
      }
    } catch {
      // try next candidate path
    }
  }
  return {
    projectId: process.env.FIREBASE_PROJECT_ID || '',
    firestoreDatabaseId: process.env.FIRESTORE_DATABASE_ID || '(default)',
  };
}

export const firebaseConfig = loadFirebaseConfig();

export interface FirestoreTargetConfig {
  valid: boolean;
  projectId: string;
  databaseId: string;
  dbPath: string;
  restBaseUrl: string;
  configError?: string;
}

export function getFirestoreTargetConfig(): FirestoreTargetConfig {
  const projectId = (firebaseConfig.projectId || process.env.FIREBASE_PROJECT_ID || '').trim();
  const rawDbId = (firebaseConfig.firestoreDatabaseId || process.env.FIRESTORE_DATABASE_ID || '(default)').trim();
  const databaseId = rawDbId || '(default)';

  if (!projectId) {
    return {
      valid: false,
      projectId: '',
      databaseId,
      dbPath: '',
      restBaseUrl: '',
      configError: 'Firebase projectId is not configured on the server.',
    };
  }

  if (databaseId === projectId) {
    return {
      valid: false,
      projectId,
      databaseId,
      dbPath: `projects/${projectId}/databases/${databaseId}`,
      restBaseUrl: '',
      configError: `Misconfigured Firestore target: firestoreDatabaseId ("${databaseId}") matches projectId ("${projectId}").`,
    };
  }

  const dbPath = `projects/${projectId}/databases/${databaseId}`;
  const restBaseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId)}`;

  return {
    valid: true,
    projectId,
    databaseId,
    dbPath,
    restBaseUrl,
  };
}

interface ParsedServerServiceAccount {
  clientEmail: string;
  privateKey: string;
  tokenUri: string;
  fingerprint: string;
}

function parseServerServiceAccountFromEnv(): {
  account: ParsedServerServiceAccount | null;
  error?: string;
} {
  const inlineJson = (
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
    process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON ||
    ''
  ).trim();
  if (inlineJson) {
    try {
      const parsed = JSON.parse(inlineJson) as {
        client_email?: string;
        private_key?: string;
        token_uri?: string;
      };
      if (parsed.client_email && parsed.private_key) {
        const clientEmail = parsed.client_email.trim();
        const privateKey = parsed.private_key.replace(/\\n/g, '\n');
        const tokenUri = (parsed.token_uri || 'https://oauth2.googleapis.com/token').trim();
        const fingerprint = crypto
          .createHash('sha256')
          .update(`${clientEmail}|${tokenUri}|${privateKey.slice(0, 64)}|${privateKey.length}`)
          .digest('hex');
        return { account: { clientEmail, privateKey, tokenUri, fingerprint } };
      }
      return { account: null, error: 'FIREBASE_SERVICE_ACCOUNT_JSON is missing client_email or private_key.' };
    } catch {
      return { account: null, error: 'FIREBASE_SERVICE_ACCOUNT_JSON contains invalid JSON.' };
    }
  }

  const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKeyRaw = (process.env.FIREBASE_PRIVATE_KEY || '').trim();
  if (clientEmail && privateKeyRaw) {
    const privateKey = privateKeyRaw.replace(/\\n/g, '\n');
    const tokenUri = 'https://oauth2.googleapis.com/token';
    const fingerprint = crypto
      .createHash('sha256')
      .update(`${clientEmail}|${tokenUri}|${privateKey.slice(0, 64)}|${privateKey.length}`)
      .digest('hex');
    return { account: { clientEmail, privateKey, tokenUri, fingerprint } };
  }

  const credPath = (process.env.GOOGLE_APPLICATION_CREDENTIALS || '').trim();
  if (credPath) {
    try {
      if (fs.existsSync(credPath)) {
        const parsed = JSON.parse(fs.readFileSync(credPath, 'utf8')) as {
          client_email?: string;
          private_key?: string;
          token_uri?: string;
        };
        if (parsed.client_email && parsed.private_key) {
          const saEmail = parsed.client_email.trim();
          const privateKey = parsed.private_key.replace(/\\n/g, '\n');
          const tokenUri = (parsed.token_uri || 'https://oauth2.googleapis.com/token').trim();
          const fingerprint = crypto
            .createHash('sha256')
            .update(`${saEmail}|${tokenUri}|${privateKey.slice(0, 64)}|${privateKey.length}`)
            .digest('hex');
          return { account: { clientEmail: saEmail, privateKey, tokenUri, fingerprint } };
        }
        return { account: null, error: 'GOOGLE_APPLICATION_CREDENTIALS file missing client_email or private_key.' };
      }
      return { account: null, error: 'GOOGLE_APPLICATION_CREDENTIALS file path not found.' };
    } catch {
      return { account: null, error: 'GOOGLE_APPLICATION_CREDENTIALS file could not be read or parsed.' };
    }
  }

  return { account: null };
}

export function hasConfiguredServerServiceAccount(): boolean {
  return Boolean(parseServerServiceAccountFromEnv().account);
}

let cachedSaToken: string | null = null;
let cachedSaTokenFingerprint = '';
let cachedSaTokenExpiresAtMs = 0;

export async function getOptionalServerFirestoreAccessToken(): Promise<{
  configured: boolean;
  token: string | null;
  error?: string;
}> {
  const { account, error } = parseServerServiceAccountFromEnv();
  if (!account) {
    return { configured: Boolean(error), token: null, error };
  }

  const nowMs = Date.now();
  if (
    cachedSaToken &&
    cachedSaTokenFingerprint === account.fingerprint &&
    nowMs < cachedSaTokenExpiresAtMs - 60_000
  ) {
    return { configured: true, token: cachedSaToken };
  }

  const nowSec = Math.floor(nowMs / 1000);
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' }), 'utf8').toString('base64url');
  const claimB64 = Buffer.from(
    JSON.stringify({
      iss: account.clientEmail,
      sub: account.clientEmail,
      aud: account.tokenUri,
      scope: 'https://www.googleapis.com/auth/datastore',
      iat: nowSec,
      exp: nowSec + 3600,
    }),
    'utf8'
  ).toString('base64url');

  let signatureB64 = '';
  try {
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(`${headerB64}.${claimB64}`);
    signer.end();
    signatureB64 = signer.sign(account.privateKey).toString('base64url');
  } catch {
    return { configured: true, token: null, error: 'Failed to sign server service-account OAuth assertion.' };
  }

  try {
    const tokenResp = await fetch(account.tokenUri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${headerB64}.${claimB64}.${signatureB64}`,
      }).toString(),
    });
    if (!tokenResp.ok) {
      return {
        configured: true,
        token: null,
        error: `Service-account OAuth token exchange returned HTTP ${tokenResp.status}.`,
      };
    }
    const tokenJson = (await tokenResp.json()) as { access_token?: string; expires_in?: number };
    if (!tokenJson.access_token) {
      return { configured: true, token: null, error: 'Service-account OAuth response missing access_token.' };
    }
    cachedSaToken = tokenJson.access_token;
    cachedSaTokenFingerprint = account.fingerprint;
    cachedSaTokenExpiresAtMs = nowMs + Math.max(60, Number(tokenJson.expires_in || 3600)) * 1000;
    return { configured: true, token: cachedSaToken };
  } catch (err) {
    return {
      configured: true,
      token: null,
      error: `Service-account OAuth network error: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

// Cache Google x509 public certs for Firebase ID token cryptographic verification
let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;

async function getFirebasePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && now < certsExpiresAt && Object.keys(cachedCerts).length > 0) {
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

export interface SafeTokenClaimDiagnostics {
  uid: string;
  email: string;
  emailVerified: boolean;
  signInProvider: string | null;
  aud: string;
  iss: string;
  audMatchesProject: boolean;
  issMatchesProject: boolean;
  projectId: string;
  databaseId: string;
}

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  phoneNumber: string | null;
  authTime: number;
  signInProvider: string | null;
  aud: string;
  iss: string;
  idToken: string;
  isMainAdmin?: boolean;
  adminRole?: 'main_admin' | 'secondary_admin';
}

export function toSafeTokenDiagnostics(user: VerifiedFirebaseUser): SafeTokenClaimDiagnostics {
  const target = getFirestoreTargetConfig();
  const projectId = target.projectId;
  const databaseId = target.databaseId;
  return {
    uid: user.uid,
    email: user.email,
    emailVerified: user.emailVerified,
    signInProvider: user.signInProvider,
    aud: user.aud,
    iss: user.iss,
    audMatchesProject: Boolean(projectId && user.aud === projectId),
    issMatchesProject: Boolean(projectId && user.iss === `https://securetoken.google.com/${projectId}`),
    projectId,
    databaseId,
  };
}

export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser> {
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
    auth_time?: number;
    email?: string;
    email_verified?: boolean;
    phone_number?: string;
    firebase?: { sign_in_provider?: string };
  };

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported token signing algorithm.');
  }

  let certs = await getFirebasePublicCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    certs = await getFirebasePublicCerts(true);
    certPem = certs[header.kid];
  }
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
    throw new Error('Invalid Firebase session audience.');
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Invalid Firebase session issuer.');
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
  if (typeof payload.auth_time === 'number' && payload.auth_time > nowSec + 300) {
    throw new Error('Token auth_time claim invalid.');
  }

  const resolvedAuthTime =
    typeof payload.auth_time === 'number' && Number.isFinite(payload.auth_time)
      ? payload.auth_time
      : payload.iat;

  return {
    uid: payload.sub,
    email: normalizeEmail(payload.email),
    emailVerified: payload.email_verified === true,
    phoneNumber: typeof payload.phone_number === 'string' && payload.phone_number.trim() ? payload.phone_number.trim() : null,
    authTime: resolvedAuthTime,
    signInProvider:
      typeof payload.firebase?.sign_in_provider === 'string'
        ? payload.firebase.sign_in_provider
        : null,
    aud: payload.aud,
    iss: payload.iss,
    idToken,
  };
}

export function getServerAdminConfigStatus() {
  const configuredAdminEnv = normalizeEmail(process.env.ADMIN_EMAIL);
  const configuredSupportEnv = normalizeEmail(process.env.SUPPORT_EMAIL);
  const additionalEnv = parseAdditionalAdminEmailsFromEnv(process.env.ADDITIONAL_ADMIN_EMAILS);
  const adminEnvMismatch = Boolean(configuredAdminEnv && !isMainAdminEmail(configuredAdminEnv));
  if (adminEnvMismatch) {
    console.warn(
      '[SECURITY_WARNING] process.env.ADMIN_EMAIL mismatch detected. Ignoring override and enforcing immutable primary admin.'
    );
  }
  if (additionalEnv.truncatedCount > 0) {
    console.warn(
      `[SECURITY_WARNING] ADDITIONAL_ADMIN_EMAILS exceeded limit of ${MAX_SECONDARY_ADMINS} secondary admins; extra entries were ignored.`
    );
  }
  return {
    primaryAdminEmail: PRIMARY_ADMIN_EMAIL,
    notificationEmail: ADMIN_NOTIFICATION_EMAIL,
    supportEmail:
      configuredSupportEnv && !isMainAdminEmail(configuredSupportEnv)
        ? configuredSupportEnv
        : PUBLIC_SUPPORT_EMAIL,
    adminEnvMismatch,
    additionalSecondaryEmails: additionalEnv.emails,
    maxAdmins: MAX_ADMINS,
    maxSecondaryAdmins: MAX_SECONDARY_ADMINS,
  };
}

async function fetchSecondaryAdminsFromRegistryForCaller(
  idToken: string
): Promise<{ readable: boolean; emails: string[] }> {
  if (!firebaseConfig.projectId) {
    return { readable: false, emails: [] };
  }
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(dbId)}/documents/adminConfig/registry`;
  try {
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!resp.ok) {
      return { readable: false, emails: [] };
    }
    const doc = (await resp.json()) as { fields?: Record<string, unknown> };
    const rawList = doc.fields?.secondaryAdminEmails
      ? fromFirestoreValue(doc.fields.secondaryAdminEmails)
      : [];
    const emails = normalizeSecondaryAdminList(
      Array.isArray(rawList) ? rawList.filter((v): v is string => typeof v === 'string') : []
    );
    return { readable: true, emails };
  } catch {
    return { readable: false, emails: [] };
  }
}

export async function authenticateFirebaseBearer(
  req: Request
): Promise<
  | { ok: true; caller: VerifiedFirebaseUser }
  | { ok: false; status: 401; code: string; details: string }
> {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_REQUIRED',
      details: 'Authentication required. Please sign in.',
    };
  }
  const idToken = match[1].trim();
  try {
    const caller = await verifyFirebaseIdToken(idToken);
    return { ok: true, caller };
  } catch {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_INVALID_OR_EXPIRED',
      details: 'Invalid or expired authentication session. Please sign in again.',
    };
  }
}

export async function authenticateVerifiedUser(
  req: Request
): Promise<
  | { ok: true; caller: VerifiedFirebaseUser }
  | { ok: false; status: 401 | 403; code: string; details: string }
> {
  const base = await authenticateFirebaseBearer(req);
  if ('status' in base) {
    return base;
  }
  const caller = base.caller;
  const hasVerifiedEmail = caller.emailVerified && Boolean(caller.email);
  const hasVerifiedPhone = Boolean(caller.phoneNumber);
  if (!hasVerifiedEmail && !hasVerifiedPhone) {
    return {
      ok: false,
      status: 403,
      code: 'EMAIL_NOT_VERIFIED',
      details: 'Verified email or phone authentication is required before continuing.',
    };
  }
  return { ok: true, caller };
}

export function verifyRecentAdminReauth(
  caller: Pick<VerifiedFirebaseUser, 'authTime'>,
  maxAgeSec: number = ADMIN_REAUTH_MAX_AGE_SEC,
  nowSec: number = Math.floor(Date.now() / 1000)
): { ok: true; ageSec: number } | { ok: false; status: 403; code: string; error: string; ageSec: number } {
  const ageSec = Math.max(0, nowSec - (caller.authTime || 0));
  if (!caller.authTime || ageSec > maxAgeSec) {
    return {
      ok: false,
      status: 403,
      code: 'REAUTH_REQUIRED',
      error: 'Please re-enter your Admin password to authorize this sensitive deletion.',
      ageSec,
    };
  }
  return { ok: true, ageSec };
}

export type ProductAdminAuthResult =
  | { ok: true; caller: VerifiedFirebaseUser; diagnostics: SafeTokenClaimDiagnostics }
  | {
      ok: false;
      status: 401 | 403;
      code: string;
      details: string;
    };

export async function authenticateProductAdmin(req: Request): Promise<ProductAdminAuthResult> {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_REQUIRED',
      details: 'Authentication required. Please sign in.',
    };
  }

  const idToken = match[1].trim();
  let caller: VerifiedFirebaseUser;
  try {
    caller = await verifyFirebaseIdToken(idToken);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Invalid session token.';
    console.warn('[ADMIN_AUTH_FAILURE]', msg);
    return {
      ok: false,
      status: 401,
      code: 'AUTH_INVALID_OR_EXPIRED',
      details: 'Session invalid or expired. Please sign in again.',
    };
  }

  if (caller.emailVerified !== true) {
    console.warn('[ADMIN_AUTH_UNVERIFIED_EMAIL]', { uid: caller.uid });
    return {
      ok: false,
      status: 403,
      code: 'EMAIL_NOT_VERIFIED',
      details: 'Verified email authentication is required to access Admin controls.',
    };
  }

  if (!caller.email) {
    return {
      ok: false,
      status: 403,
      code: 'ADMIN_EMAIL_REQUIRED',
      details: 'Access denied. Administrator privileges required.',
    };
  }

  // Slot 1: Immutable Main Admin
  if (isMainAdminEmail(caller.email)) {
    const authorizedCaller: VerifiedFirebaseUser = {
      ...caller,
      isMainAdmin: true,
      adminRole: 'main_admin',
    };
    return { ok: true, caller: authorizedCaller, diagnostics: toSafeTokenDiagnostics(authorizedCaller) };
  }

  // Slots 2-4: Approved Secondary Admins (Firestore adminConfig/registry or ADDITIONAL_ADMIN_EMAILS env)
  const registryCheck = await fetchSecondaryAdminsFromRegistryForCaller(caller.idToken);
  const envCheck = parseAdditionalAdminEmailsFromEnv(process.env.ADDITIONAL_ADMIN_EMAILS);
  const combinedSecondary = normalizeSecondaryAdminList([
    ...registryCheck.emails,
    ...envCheck.emails,
  ]);
  const isApprovedSecondary =
    registryCheck.emails.includes(caller.email) ||
    (combinedSecondary.includes(caller.email) && combinedSecondary.length <= MAX_SECONDARY_ADMINS);

  if (!isApprovedSecondary) {
    console.warn('[ADMIN_AUTH_DENIED]', { uid: caller.uid });
    return {
      ok: false,
      status: 403,
      code: 'ADMIN_EMAIL_REQUIRED',
      details: 'Access denied. Administrator privileges required.',
    };
  }

  const authorizedCaller: VerifiedFirebaseUser = {
    ...caller,
    isMainAdmin: false,
    adminRole: 'secondary_admin',
  };
  return { ok: true, caller: authorizedCaller, diagnostics: toSafeTokenDiagnostics(authorizedCaller) };
}

export async function verifyProductAdminCaller(
  req: Request,
  res: Response
): Promise<VerifiedFirebaseUser | null> {
  const result = await authenticateProductAdmin(req);
  if ('status' in result) {
    res.status(result.status).json({
      success: false,
      error: result.details,
      code: result.code,
    });
    return null;
  }
  return result.caller;
}

// --- Firestore REST Commit Sync for Persistent Background Jobs ---
export function toFirestoreValue(val: unknown): Record<string, unknown> {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { nullValue: null };
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.filter((v) => v !== undefined).map((v) => toFirestoreValue(v)),
      },
    };
  }
  if (typeof val === 'object') {
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

async function persistAiJobToFirestore(
  jobId: string,
  idToken: string,
  payload: Record<string, unknown>,
  isNew: boolean
): Promise<void> {
  if (!firebaseConfig.projectId) return;
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const docName = `projects/${firebaseConfig.projectId}/databases/${dbId}/documents/aiProductJobs/${jobId}`;
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(dbId)}/documents:commit`;

  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (v !== undefined) fields[k] = toFirestoreValue(v);
  }

  const updateTransforms: Array<{ fieldPath: string; setToServerValue: string }> = [
    { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
  ];
  if (isNew) {
    updateTransforms.push({ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' });
  }

  try {
    const body = {
      writes: [
        {
          update: { name: docName, fields },
          updateTransforms,
          ...(isNew
            ? { currentDocument: { exists: false } }
            : {
                updateMask: {
                  fieldPaths: [
                    'status',
                    'stageIndex',
                    'stageLabel',
                    'visionResult',
                    'parsedResult',
                    'generatedCopy',
                    'errorMessage',
                    'cacheHit',
                    'durationMs',
                  ].filter((fp) => fp in payload || fp === 'status' || fp === 'stageIndex' || fp === 'stageLabel'),
                },
              }),
        },
      ],
    };
    await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  } catch {
    // Non-blocking sync; client Firestore subscription + fallback sync keeps UI updated
  }
}

export function fromFirestoreValue(val: unknown): unknown {
  if (!val || typeof val !== 'object') return undefined;
  const v = val as Record<string, unknown>;
  if ('nullValue' in v) return null;
  if ('stringValue' in v) return String(v.stringValue ?? '');
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('timestampValue' in v) return String(v.timestampValue ?? '');
  if ('arrayValue' in v) {
    const arr = (v.arrayValue as { values?: unknown[] })?.values;
    return Array.isArray(arr) ? arr.map((item) => fromFirestoreValue(item)) : [];
  }
  if ('mapValue' in v) {
    const fields = (v.mapValue as { fields?: Record<string, unknown> })?.fields || {};
    const out: Record<string, unknown> = {};
    for (const [k, fv] of Object.entries(fields)) {
      out[k] = fromFirestoreValue(fv);
    }
    return out;
  }
  return undefined;
}

async function readAiJobFromFirestore(
  jobId: string,
  idToken: string
): Promise<Record<string, unknown> | null> {
  if (!firebaseConfig.projectId || !/^[a-zA-Z0-9_-]{1,128}$/.test(jobId)) {
    return null;
  }
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(dbId)}/documents/aiProductJobs/${encodeURIComponent(jobId)}`;
  try {
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!resp.ok) return null;
    const doc = (await resp.json()) as { fields?: Record<string, unknown> };
    if (!doc.fields) return null;
    const parsed: Record<string, unknown> = {};
    for (const [k, fv] of Object.entries(doc.fields)) {
      parsed[k] = fromFirestoreValue(fv);
    }
    return parsed;
  } catch {
    return null;
  }
}

interface BackgroundJobPayloadInput {
  productTitle?: string;
  productDescription?: string;
  supplierDetails: string;
  images: VisionImageInput[];
  videos: VisionMediaInput[];
  videoKeyframes: VisionMediaInput[];
  availableCategories: CategoryHint[];
  existingSkus: string[];
  mediaItemsSummary: Array<{
    id: string;
    kind: 'image' | 'video';
    originalUrl: string;
    thumbUrl?: string;
    hash?: string;
    role?: string;
    sizeBytes?: number;
  }>;
}

interface BackgroundAiJobRecord {
  jobId: string;
  inputHash: string;
  createdBy: string;
  status: AiProductJobStatus;
  stageIndex: number;
  stageLabel: string;
  cancelled: boolean;
  cacheHit: boolean;
  durationMs: number;
  errorMessage?: string;
  errorCode?: string;
  partial?: {
    visionResult?: unknown;
    parsedResult?: unknown;
    generatedCopy?: unknown;
  };
  result?: StagedFullProductOutput;
  inputSnapshot: BackgroundJobPayloadInput;
  createdAtIso: string;
  updatedAtIso: string;
}

const backgroundJobs = new Map<string, BackgroundAiJobRecord>();
const hashToJobId = new Map<string, string>();

function cleanExpiredJobs() {
  const cutoff = Date.now() - 1000 * 60 * 60 * 6;
  for (const [id, job] of backgroundJobs.entries()) {
    if (Date.parse(job.updatedAtIso) < cutoff) {
      backgroundJobs.delete(id);
      if (hashToJobId.get(job.inputHash) === id) {
        hashToJobId.delete(job.inputHash);
      }
    }
  }
}

async function runBackgroundAiJob(job: BackgroundAiJobRecord, caller: VerifiedFirebaseUser) {
  const ai = createGeminiVisionClient();
  if (!ai) {
    job.status = 'Failed';
    job.errorCode = 'GEMINI_KEY_MISSING';
    job.errorMessage = 'AI configuration is incomplete. Please contact the administrator.';
    job.updatedAtIso = new Date().toISOString();
    await persistAiJobToFirestore(
      job.jobId,
      caller.idToken,
      {
        status: job.status,
        stageIndex: job.stageIndex,
        stageLabel: 'API Key Missing',
        errorMessage: job.errorMessage,
      },
      false
    );
    return;
  }

  const startedAt = Date.now();
  try {
    job.status = 'Processing';
    job.stageIndex = 1;
    job.stageLabel = 'Uploading & Preparing Media';
    job.updatedAtIso = new Date().toISOString();

    const { images: validImageParts, invalidCount } = await resolveVisionImages(job.inputSnapshot.images);
    const validVideoParts = validateVisionVideos(job.inputSnapshot.videos);

    if (
      invalidCount > 0 &&
      validImageParts.length === 0 &&
      !job.inputSnapshot.supplierDetails &&
      validVideoParts.length === 0 &&
      job.inputSnapshot.videoKeyframes.length === 0
    ) {
      throw new ProductAiError({
        httpStatus: 400,
        errorCode: 'AI_INVALID_IMAGE',
        userMessage: 'One or more uploaded images could not be processed.',
        retryable: false,
        rawMessage: 'No valid image payload could be decoded for Vision AI.',
      });
    }

    if (job.cancelled) return;

    const output = await analyzeProductImagesAndSupplierText(ai, {
      productTitle: job.inputSnapshot.productTitle,
      productDescription: job.inputSnapshot.productDescription,
      supplierDetails: job.inputSnapshot.supplierDetails,
      images: validImageParts,
      videos: validVideoParts,
      videoKeyframes: job.inputSnapshot.videoKeyframes,
      availableCategories: job.inputSnapshot.availableCategories,
      existingSkus: job.inputSnapshot.existingSkus,
      onStage: (stageIndex, stageLabel, partial) => {
        if (job.cancelled) return;
        job.status = stageIndex <= 2 ? 'Analyzing' : 'Generating';
        job.stageIndex = stageIndex;
        job.stageLabel = stageLabel;
        if (partial) {
          job.partial = { ...job.partial, ...partial };
        }
        job.updatedAtIso = new Date().toISOString();
        void persistAiJobToFirestore(
          job.jobId,
          caller.idToken,
          {
            status: job.status,
            stageIndex: job.stageIndex,
            stageLabel: job.stageLabel,
            ...(job.partial?.visionResult ? { visionResult: job.partial.visionResult } : {}),
            ...(job.partial?.parsedResult ? { parsedResult: job.partial.parsedResult } : {}),
          },
          false
        );
      },
    });

    if (job.cancelled) return;

    job.status = 'Completed';
    job.stageIndex = 5;
    job.stageLabel = 'Preparing Product Preview';
    job.cacheHit = output.cacheHit;
    job.durationMs = Date.now() - startedAt;
    job.result = output;
    job.partial = {
      visionResult: output.visualObservations,
      parsedResult: output.extractedFields,
      generatedCopy: {
        descriptions: output.descriptions,
        seo: output.seo,
        imageAssignments: output.imageAssignments,
      },
    };
    job.updatedAtIso = new Date().toISOString();

    await persistAiJobToFirestore(
      job.jobId,
      caller.idToken,
      {
        status: 'Completed',
        stageIndex: 5,
        stageLabel: 'Preparing Product Preview',
        cacheHit: job.cacheHit,
        durationMs: job.durationMs,
        ...(job.partial?.visionResult ? { visionResult: job.partial.visionResult } : {}),
        ...(job.partial?.parsedResult ? { parsedResult: job.partial.parsedResult } : {}),
        ...(job.partial?.generatedCopy ? { generatedCopy: job.partial.generatedCopy } : {}),
      },
      false
    );
  } catch (err) {
    if (job.cancelled) return;
    const classified = classifyGeminiApiError(err);
    console.error('[AIProductJob] Background job failed', {
      jobId: job.jobId,
      httpStatus: classified.httpStatus,
      errorCode: classified.errorCode,
      detail: classified.rawMessage.slice(0, 320),
    });
    job.status = 'Failed';
    job.durationMs = Date.now() - startedAt;
    job.errorCode = classified.errorCode;
    job.errorMessage = classified.userMessage;
    job.updatedAtIso = new Date().toISOString();
    await persistAiJobToFirestore(
      job.jobId,
      caller.idToken,
      {
        status: 'Failed',
        stageIndex: job.stageIndex,
        stageLabel: 'Processing Failed',
        durationMs: job.durationMs,
        errorMessage: job.errorMessage.slice(0, 580),
      },
      false
    );
  }
}

export async function handleCreateAiProductJob(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  cleanExpiredJobs();

  const body = req.body as {
    inputHash?: string;
    forceRerun?: boolean;
    productTitle?: string;
    productDescription?: string;
    supplierDetails?: string;
    images?: VisionImageInput[];
    videos?: VisionMediaInput[];
    videoKeyframes?: VisionMediaInput[];
    availableCategories?: CategoryHint[];
    existingSkus?: string[];
    mediaItemsSummary?: BackgroundJobPayloadInput['mediaItemsSummary'];
  };

  const productTitle = typeof body.productTitle === 'string' ? body.productTitle.trim().slice(0, 200) : '';
  const productDescription =
    typeof body.productDescription === 'string' ? body.productDescription.trim().slice(0, 7000) : '';
  const rawSupplierDetails =
    typeof body.supplierDetails === 'string' ? body.supplierDetails.trim().slice(0, 7500) : '';
  const supplierDetails =
    rawSupplierDetails ||
    [productTitle ? `Product Title: ${productTitle}` : '', productDescription].filter(Boolean).join('\n\n').slice(0, 7500);
  const images = Array.isArray(body.images) ? body.images : [];
  const videos = Array.isArray(body.videos) ? body.videos : [];
  const videoKeyframes = Array.isArray(body.videoKeyframes) ? body.videoKeyframes : [];
  const availableCategories = Array.isArray(body.availableCategories) ? body.availableCategories : [];
  const existingSkus = Array.isArray(body.existingSkus) ? body.existingSkus.map(String) : [];
  const mediaItemsSummary = Array.isArray(body.mediaItemsSummary) ? body.mediaItemsSummary.slice(0, 54) : [];

  if (!supplierDetails && !productTitle && !productDescription && images.length === 0 && videos.length === 0 && videoKeyframes.length === 0) {
    res.status(400).json({
      error: 'Please enter a product title/description or upload product media for AI processing.',
    });
    return;
  }

  const ai = createGeminiVisionClient();
  if (!ai) {
    console.error('[AIProductJob] GEMINI_API_KEY is missing in environment variables.');
    res.status(503).json({
      configured: false,
      error: 'AI configuration is incomplete. Please contact the administrator.',
      errorCode: 'GEMINI_KEY_MISSING',
    });
    return;
  }

  const { images: resolvedImages, invalidCount } = await resolveVisionImages(images);
  if (
    images.length > 0 &&
    resolvedImages.length === 0 &&
    invalidCount > 0 &&
    !supplierDetails &&
    videos.length === 0 &&
    videoKeyframes.length === 0
  ) {
    res.status(400).json({
      error: 'One or more uploaded images could not be processed.',
      errorCode: 'AI_INVALID_IMAGE',
    });
    return;
  }

  const hydratedSnapshotImages: VisionImageInput[] =
    resolvedImages.length > 0
      ? resolvedImages.map((v) => ({
          index: v.index,
          hash: v.hash,
          dataUrl: `data:${v.inlineData.mimeType};base64,${v.inlineData.data}`,
        }))
      : images;

  const inputHash =
    typeof body.inputHash === 'string' && body.inputHash.trim().length >= 8
      ? body.inputHash.trim().slice(0, 128)
      : crypto
          .createHash('sha256')
          .update(
            JSON.stringify({
              supplierDetails,
              hashes: mediaItemsSummary.map((m) => m.hash || m.originalUrl),
              cats: availableCategories.map((c) => c.slug),
            })
          )
          .digest('hex');

  if (!body.forceRerun) {
    const existingId = hashToJobId.get(inputHash);
    const existingJob = existingId ? backgroundJobs.get(existingId) : undefined;
    if (
      existingJob &&
      !existingJob.cancelled &&
      (existingJob.status === 'Queued' ||
        existingJob.status === 'Processing' ||
        existingJob.status === 'Analyzing' ||
        existingJob.status === 'Generating' ||
        existingJob.status === 'Completed')
    ) {
      res.json({
        deduplicated: true,
        jobId: existingJob.jobId,
        inputHash: existingJob.inputHash,
        status: existingJob.status,
        stageIndex: existingJob.stageIndex,
        stageLabel: existingJob.stageLabel,
        cacheHit: existingJob.cacheHit,
        durationMs: existingJob.durationMs,
        result: existingJob.result,
        partial: existingJob.partial,
      });
      return;
    }
  }

  const jobId = `job_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const nowIso = new Date().toISOString();
  const job: BackgroundAiJobRecord = {
    jobId,
    inputHash,
    createdBy: caller.uid,
    status: 'Processing',
    stageIndex: 1,
    stageLabel: 'Preparing Media & Supplier Details',
    cancelled: false,
    cacheHit: false,
    durationMs: 0,
    inputSnapshot: {
      productTitle,
      productDescription,
      supplierDetails,
      images: hydratedSnapshotImages,
      videos,
      videoKeyframes,
      availableCategories,
      existingSkus,
      mediaItemsSummary,
    },
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
  };

  backgroundJobs.set(jobId, job);
  hashToJobId.set(inputHash, jobId);

  void persistAiJobToFirestore(
    jobId,
    caller.idToken,
    {
      jobId,
      inputHash,
      createdBy: caller.uid,
      status: 'Processing',
      stageIndex: 1,
      stageLabel: 'Preparing Media & Supplier Details',
      supplierDetails,
      mediaItems: mediaItemsSummary,
      cacheHit: false,
      durationMs: 0,
    },
    true
  );

  // On Vercel serverless, background promises after res.json() are frozen immediately;
  // complete inline within maxDuration=60 so the client receives the final payload directly.
  if (process.env.VERCEL) {
    await runBackgroundAiJob(job, caller);
    res.status(200).json({
      deduplicated: false,
      jobId: job.jobId,
      inputHash: job.inputHash,
      status: job.status,
      stageIndex: job.stageIndex,
      stageLabel: job.stageLabel,
      cacheHit: job.cacheHit,
      durationMs: job.durationMs,
      errorCode: job.errorCode,
      errorMessage: job.errorMessage,
      partial: job.partial,
      result: job.result,
    });
    return;
  }

  // Fire async without blocking HTTP response in persistent Node dev/prod server
  void runBackgroundAiJob(job, caller);

  res.status(202).json({
    deduplicated: false,
    jobId: job.jobId,
    inputHash: job.inputHash,
    status: job.status,
    stageIndex: job.stageIndex,
    stageLabel: job.stageLabel,
  });
}

export async function handleGetAiProductJob(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  const jobId = String(req.params.jobId || '').trim();
  const job = backgroundJobs.get(jobId);
  if (job) {
    res.json({
      jobId: job.jobId,
      inputHash: job.inputHash,
      status: job.status,
      stageIndex: job.stageIndex,
      stageLabel: job.stageLabel,
      cacheHit: job.cacheHit,
      durationMs: job.durationMs,
      errorCode: job.errorCode,
      errorMessage: job.errorMessage,
      partial: job.partial,
      result: job.result,
    });
    return;
  }

  // Fallback to persistent Firestore job snapshot (handles server restarts & multi-instance routing)
  const stored = await readAiJobFromFirestore(jobId, caller.idToken);
  if (stored) {
    const status = (stored.status as AiProductJobStatus) || 'Failed';
    const generatedCopy = (stored.generatedCopy || {}) as {
      descriptions?: StagedFullProductOutput['descriptions'];
      seo?: StagedFullProductOutput['seo'];
      imageAssignments?: StagedFullProductOutput['imageAssignments'];
    };
    const visualObservations = stored.visionResult as StagedFullProductOutput['visualObservations'] | undefined;
    const extractedFields = (stored.parsedResult || {}) as Record<string, unknown>;

    const result: StagedFullProductOutput | undefined =
      status === 'Completed'
        ? {
            cacheHit: Boolean(stored.cacheHit),
            visualObservations,
            extractedFields,
            descriptions: generatedCopy.descriptions,
            seo: generatedCopy.seo,
            imageAssignments: Array.isArray(generatedCopy.imageAssignments)
              ? generatedCopy.imageAssignments
              : [],
          }
        : undefined;

    res.json({
      jobId: String(stored.jobId || jobId),
      inputHash: String(stored.inputHash || ''),
      status,
      stageIndex: Number(stored.stageIndex ?? 1),
      stageLabel: String(stored.stageLabel || 'Processing'),
      cacheHit: Boolean(stored.cacheHit),
      durationMs: Number(stored.durationMs ?? 0),
      errorMessage: typeof stored.errorMessage === 'string' ? stored.errorMessage : undefined,
      partial: {
        visionResult: visualObservations,
        parsedResult: extractedFields,
        generatedCopy,
      },
      result,
    });
    return;
  }

  res.status(404).json({
    error: 'Background AI job not found or expired.',
    errorCode: 'AI_JOB_NOT_FOUND',
  });
}

export async function handleCancelAiProductJob(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  const jobId = String(req.params.jobId || '').trim();
  const job = backgroundJobs.get(jobId);
  if (!job) {
    await persistAiJobToFirestore(
      jobId,
      caller.idToken,
      {
        status: 'Cancelled',
        stageIndex: 1,
        stageLabel: 'Cancelled by Admin',
      },
      false
    );
    res.json({ jobId, status: 'Cancelled', stageLabel: 'Cancelled by Admin' });
    return;
  }

  job.cancelled = true;
  job.status = 'Cancelled';
  job.stageLabel = 'Cancelled by Admin';
  job.updatedAtIso = new Date().toISOString();

  await persistAiJobToFirestore(
    jobId,
    caller.idToken,
    {
      status: 'Cancelled',
      stageIndex: job.stageIndex,
      stageLabel: 'Cancelled by Admin',
    },
    false
  );

  res.json({ jobId, status: job.status, stageLabel: job.stageLabel });
}

export async function handleRetryAiProductJob(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  const jobId = String(req.params.jobId || '').trim();
  const job = backgroundJobs.get(jobId);
  if (!job) {
    res.status(404).json({
      error: 'AI job snapshot not found. Please start generation again.',
      errorCode: 'AI_JOB_NOT_FOUND',
    });
    return;
  }

  job.cancelled = false;
  job.status = 'Processing';
  job.stageIndex = 1;
  job.stageLabel = 'Retrying AI Analysis';
  job.errorCode = undefined;
  job.errorMessage = undefined;
  job.updatedAtIso = new Date().toISOString();

  if (process.env.VERCEL) {
    await runBackgroundAiJob(job, caller);
    res.status(200).json({
      deduplicated: false,
      jobId: job.jobId,
      inputHash: job.inputHash,
      status: job.status,
      stageIndex: job.stageIndex,
      stageLabel: job.stageLabel,
      cacheHit: job.cacheHit,
      durationMs: job.durationMs,
      errorCode: job.errorCode,
      errorMessage: job.errorMessage,
      partial: job.partial,
      result: job.result,
    });
    return;
  }

  void runBackgroundAiJob(job, caller);

  res.status(202).json({
    jobId: job.jobId,
    status: job.status,
    stageIndex: job.stageIndex,
    stageLabel: job.stageLabel,
  });
}

export async function handleAiCacheStats(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;
  res.json({
    ...getAiCacheStats(),
    activeJobsInMemory: Array.from(backgroundJobs.values()).filter((j) =>
      ['Queued', 'Uploading', 'Processing', 'Analyzing', 'Generating'].includes(j.status)
    ).length,
  });
}

export async function handleTranslateMissingFields(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  const ai = createGeminiVisionClient();
  if (!ai) {
    res.status(503).json({
      configured: false,
      error: 'AI configuration is incomplete. Please contact the administrator.',
      errorCode: 'GEMINI_KEY_MISSING',
    });
    return;
  }

  try {
    const body = req.body as Parameters<typeof generateMissingProductTranslations>[1];
    const translations = await generateMissingProductTranslations(ai, body || {});
    res.json({ configured: true, translations });
  } catch (error) {
    const classified = classifyGeminiApiError(error);
    console.error('AI Translate Missing Fields error:', {
      httpStatus: classified.httpStatus,
      errorCode: classified.errorCode,
      detail: classified.rawMessage.slice(0, 320),
    });
    res.status(classified.httpStatus).json({ error: classified.userMessage, errorCode: classified.errorCode });
  }
}

export async function handleAnalyzeImagesOnly(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  const ai = createGeminiVisionClient();
  if (!ai) {
    res.status(503).json({
      configured: false,
      error: 'AI configuration is incomplete. Please contact the administrator.',
      errorCode: 'GEMINI_KEY_MISSING',
    });
    return;
  }

  try {
    const body = req.body as {
      images?: VisionImageInput[];
      availableCategories?: CategoryHint[];
    };
    const { images: validImageParts } = await resolveVisionImages(
      Array.isArray(body.images) ? body.images : []
    );
    if (validImageParts.length === 0) {
      res.status(400).json({
        error: 'One or more uploaded images could not be processed.',
        errorCode: 'AI_INVALID_IMAGE',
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
    const classified = classifyGeminiApiError(error);
    console.error('Vision AI Image Analyze error:', {
      httpStatus: classified.httpStatus,
      errorCode: classified.errorCode,
      detail: classified.rawMessage.slice(0, 320),
    });
    res.status(classified.httpStatus).json({ error: classified.userMessage, errorCode: classified.errorCode });
  }
}

export async function handleAnalyzeProduct(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  const ai = createGeminiVisionClient();
  if (!ai) {
    res.status(503).json({
      configured: false,
      error: 'AI configuration is incomplete. Please contact the administrator.',
      errorCode: 'GEMINI_KEY_MISSING',
    });
    return;
  }

  try {
    const body = req.body as {
      productTitle?: string;
      productDescription?: string;
      supplierDetails?: string;
      images?: VisionImageInput[];
      videos?: VisionMediaInput[];
      videoKeyframes?: VisionMediaInput[];
      availableCategories?: CategoryHint[];
      existingSkus?: string[];
    };

    const productTitle = typeof body.productTitle === 'string' ? body.productTitle.trim().slice(0, 200) : '';
    const productDescription =
      typeof body.productDescription === 'string' ? body.productDescription.trim().slice(0, 5000) : '';
    const rawSupplier =
      typeof body.supplierDetails === 'string' ? body.supplierDetails.trim().slice(0, 5000) : '';
    const supplierDetails =
      rawSupplier || [productTitle ? `Product Title: ${productTitle}` : '', productDescription].filter(Boolean).join('\n\n').slice(0, 5000);
    const availableCats = Array.isArray(body.availableCategories) ? body.availableCategories : [];
    const rawImages = Array.isArray(body.images) ? body.images : [];
    const { images: validImageParts, invalidCount } = await resolveVisionImages(rawImages);
    const validVideoParts = validateVisionVideos(Array.isArray(body.videos) ? body.videos : []);
    const videoKeyframes = Array.isArray(body.videoKeyframes) ? body.videoKeyframes : [];
    const existingSkus = Array.isArray(body.existingSkus) ? body.existingSkus.map(String) : [];

    if (!supplierDetails && !productTitle && !productDescription && validImageParts.length === 0 && validVideoParts.length === 0 && videoKeyframes.length === 0) {
      res.status(400).json({
        error:
          rawImages.length > 0 && invalidCount > 0
            ? 'One or more uploaded images could not be processed.'
            : 'Please enter a product title/description or upload product media for AI analysis.',
        errorCode: rawImages.length > 0 && invalidCount > 0 ? 'AI_INVALID_IMAGE' : 'AI_EMPTY_INPUT',
      });
      return;
    }

    const result = await analyzeProductImagesAndSupplierText(ai, {
      productTitle,
      productDescription,
      supplierDetails,
      images: validImageParts,
      videos: validVideoParts,
      videoKeyframes,
      availableCategories: availableCats,
      existingSkus,
    });

    res.json({
      configured: true,
      ...result,
    });
  } catch (error) {
    const classified = classifyGeminiApiError(error);
    console.error('AI Product Analyze error:', {
      httpStatus: classified.httpStatus,
      errorCode: classified.errorCode,
      detail: classified.rawMessage.slice(0, 320),
    });
    res.status(classified.httpStatus).json({ error: classified.userMessage, errorCode: classified.errorCode });
  }
}

export async function handleEditProductWithAi(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  const ai = createGeminiVisionClient();
  if (!ai) {
    res.status(503).json({
      configured: false,
      error: 'AI configuration is incomplete. Please contact the administrator.',
      errorCode: 'GEMINI_KEY_MISSING',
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
    const classified = classifyGeminiApiError(error);
    console.error('AI Product Editor error:', {
      httpStatus: classified.httpStatus,
      errorCode: classified.errorCode,
      detail: classified.rawMessage.slice(0, 320),
    });
    res.status(classified.httpStatus).json({ error: classified.userMessage, errorCode: classified.errorCode });
  }
}

export async function handleRegenerateDescriptions(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  const ai = createGeminiVisionClient();
  if (!ai) {
    res.status(503).json({
      configured: false,
      error: 'AI configuration is incomplete. Please contact the administrator.',
      errorCode: 'GEMINI_KEY_MISSING',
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
    const classified = classifyGeminiApiError(error);
    console.error('AI Regenerate Descriptions error:', {
      httpStatus: classified.httpStatus,
      errorCode: classified.errorCode,
      detail: classified.rawMessage.slice(0, 320),
    });
    res.status(classified.httpStatus).json({ error: classified.userMessage, errorCode: classified.errorCode });
  }
}
