import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { cert, deleteApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import {
  FieldValue,
  Timestamp,
  getFirestore,
  type Firestore,
} from 'firebase-admin/firestore';

export const EXPECTED_FIREBASE_PROJECT_ID = 'gen-lang-client-0932102618';
export const EXPECTED_FIRESTORE_DATABASE_ID = 'ai-studio-1da9843d-c608-447f-9ed9-4d7e707e2093';

const __filename =
  typeof import.meta !== 'undefined' && import.meta.url
    ? fileURLToPath(import.meta.url)
    : path.join(process.cwd(), 'server', 'firebaseAdmin.ts');
const __dirname = path.dirname(__filename);

export interface FirebaseClientConfig {
  projectId: string;
  firestoreDatabaseId?: string;
  apiKey?: string;
}

export function loadFirebaseConfig(): FirebaseClientConfig {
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
    apiKey: process.env.FIREBASE_API_KEY || process.env.VITE_FIREBASE_API_KEY || '',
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

  if (
    process.env.FIREBASE_PROJECT_ID &&
    process.env.FIREBASE_PROJECT_ID.trim() !== projectId
  ) {
    return {
      valid: false,
      projectId,
      databaseId,
      dbPath: `projects/${projectId}/databases/${databaseId}`,
      restBaseUrl: '',
      configError: `FIREBASE_PROJECT_ID environment variable ("${process.env.FIREBASE_PROJECT_ID.trim()}") does not match configured projectId ("${projectId}").`,
    };
  }

  if (
    process.env.FIRESTORE_DATABASE_ID &&
    process.env.FIRESTORE_DATABASE_ID.trim() !== databaseId
  ) {
    return {
      valid: false,
      projectId,
      databaseId,
      dbPath: `projects/${projectId}/databases/${databaseId}`,
      restBaseUrl: '',
      configError: `FIRESTORE_DATABASE_ID environment variable ("${process.env.FIRESTORE_DATABASE_ID.trim()}") does not match configured firestoreDatabaseId ("${databaseId}").`,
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

export interface ParsedAdminServiceAccount {
  source: 'FIREBASE_SERVICE_ACCOUNT_JSON' | 'GOOGLE_APPLICATION_CREDENTIALS_JSON' | 'FIREBASE_CLIENT_EMAIL_PAIR' | 'GOOGLE_APPLICATION_CREDENTIALS_FILE';
  projectId: string;
  clientEmail: string;
  privateKey: string;
  tokenUri: string;
  fingerprint: string;
}

export type ServiceAccountParseResult =
  | { configured: true; account: ParsedAdminServiceAccount }
  | {
      configured: false;
      account: null;
      code:
        | 'FIREBASE_ADMIN_NOT_CONFIGURED'
        | 'FIREBASE_ADMIN_INVALID_CONFIG'
        | 'FIREBASE_ADMIN_PROJECT_MISMATCH';
      error: string;
      hasRawInput: boolean;
    };

function buildAccountObject(params: {
  source: ParsedAdminServiceAccount['source'];
  expectedProjectId: string;
  rawProjectId?: string;
  rawClientEmail?: string;
  rawPrivateKey?: string;
  rawTokenUri?: string;
}): ServiceAccountParseResult {
  const clientEmail = typeof params.rawClientEmail === 'string' ? params.rawClientEmail.trim() : '';
  const privateKeyRaw = typeof params.rawPrivateKey === 'string' ? params.rawPrivateKey.trim() : '';
  const privateKey = privateKeyRaw.replace(/\\n/g, '\n');
  const serviceProjectId = typeof params.rawProjectId === 'string' ? params.rawProjectId.trim() : '';
  const tokenUri =
    typeof params.rawTokenUri === 'string' && params.rawTokenUri.trim()
      ? params.rawTokenUri.trim()
      : 'https://oauth2.googleapis.com/token';

  if (!clientEmail || !clientEmail.includes('@')) {
    return {
      configured: false,
      account: null,
      code: 'FIREBASE_ADMIN_INVALID_CONFIG',
      error: `${params.source} is missing a valid client_email.`,
      hasRawInput: true,
    };
  }

  if (
    !privateKey ||
    !privateKey.includes('BEGIN') ||
    !privateKey.includes('PRIVATE KEY')
  ) {
    return {
      configured: false,
      account: null,
      code: 'FIREBASE_ADMIN_INVALID_CONFIG',
      error: `${params.source} is missing a valid PEM private_key.`,
      hasRawInput: true,
    };
  }

  if (serviceProjectId && params.expectedProjectId && serviceProjectId !== params.expectedProjectId) {
    return {
      configured: false,
      account: null,
      code: 'FIREBASE_ADMIN_PROJECT_MISMATCH',
      error: `Service account project_id ("${serviceProjectId}") does not match expected Firebase project ("${params.expectedProjectId}").`,
      hasRawInput: true,
    };
  }

  const resolvedProjectId = serviceProjectId || params.expectedProjectId;
  const fingerprint = crypto
    .createHash('sha256')
    .update(`${resolvedProjectId}|${clientEmail}|${tokenUri}|${privateKey.slice(0, 48)}|${privateKey.length}`)
    .digest('hex');

  return {
    configured: true,
    account: {
      source: params.source,
      projectId: resolvedProjectId,
      clientEmail,
      privateKey,
      tokenUri,
      fingerprint,
    },
  };
}

export function parseAdminServiceAccountFromEnv(
  expectedProjectId: string = getFirestoreTargetConfig().projectId
): ServiceAccountParseResult {
  const inlinePrimary = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  const inlineSecondary = (process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON || '').trim();
  const inlineJson = inlinePrimary || inlineSecondary;
  const inlineSource: ParsedAdminServiceAccount['source'] = inlinePrimary
    ? 'FIREBASE_SERVICE_ACCOUNT_JSON'
    : 'GOOGLE_APPLICATION_CREDENTIALS_JSON';

  if (inlineJson) {
    try {
      const parsed = JSON.parse(inlineJson) as {
        project_id?: string;
        client_email?: string;
        private_key?: string;
        token_uri?: string;
      };
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {
          configured: false,
          account: null,
          code: 'FIREBASE_ADMIN_INVALID_CONFIG',
          error: `${inlineSource} must be a valid JSON service account object.`,
          hasRawInput: true,
        };
      }
      return buildAccountObject({
        source: inlineSource,
        expectedProjectId,
        rawProjectId: parsed.project_id,
        rawClientEmail: parsed.client_email,
        rawPrivateKey: parsed.private_key,
        rawTokenUri: parsed.token_uri,
      });
    } catch {
      return {
        configured: false,
        account: null,
        code: 'FIREBASE_ADMIN_INVALID_CONFIG',
        error: `${inlineSource} contains invalid JSON. Paste the complete raw Firebase service account JSON string without truncation.`,
        hasRawInput: true,
      };
    }
  }

  const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKeyRaw = (process.env.FIREBASE_PRIVATE_KEY || '').trim();
  if (clientEmail || privateKeyRaw) {
    return buildAccountObject({
      source: 'FIREBASE_CLIENT_EMAIL_PAIR',
      expectedProjectId,
      rawProjectId: (process.env.FIREBASE_SA_PROJECT_ID || process.env.FIREBASE_PROJECT_ID || '').trim(),
      rawClientEmail: clientEmail,
      rawPrivateKey: privateKeyRaw,
    });
  }

  const credPath = (process.env.GOOGLE_APPLICATION_CREDENTIALS || '').trim();
  if (credPath) {
    try {
      if (!fs.existsSync(credPath)) {
        return {
          configured: false,
          account: null,
          code: 'FIREBASE_ADMIN_INVALID_CONFIG',
          error: 'GOOGLE_APPLICATION_CREDENTIALS file path was not found on the server.',
          hasRawInput: true,
        };
      }
      const parsed = JSON.parse(fs.readFileSync(credPath, 'utf8')) as {
        project_id?: string;
        client_email?: string;
        private_key?: string;
        token_uri?: string;
      };
      return buildAccountObject({
        source: 'GOOGLE_APPLICATION_CREDENTIALS_FILE',
        expectedProjectId,
        rawProjectId: parsed.project_id,
        rawClientEmail: parsed.client_email,
        rawPrivateKey: parsed.private_key,
        rawTokenUri: parsed.token_uri,
      });
    } catch {
      return {
        configured: false,
        account: null,
        code: 'FIREBASE_ADMIN_INVALID_CONFIG',
        error: 'GOOGLE_APPLICATION_CREDENTIALS file could not be read or parsed as JSON.',
        hasRawInput: true,
      };
    }
  }

  return {
    configured: false,
    account: null,
    code: 'FIREBASE_ADMIN_NOT_CONFIGURED',
    error:
      'Server Firebase Admin credentials are not configured. Set FIREBASE_SERVICE_ACCOUNT_JSON (or FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY) in server environment variables.',
    hasRawInput: false,
  };
}

export function hasConfiguredServerServiceAccount(): boolean {
  return parseAdminServiceAccountFromEnv().configured;
}

const ADMIN_APP_NAME = 'nikzorah-admin-sdk';
const AUTH_VERIFIER_APP_PREFIX = 'nikzorah-auth-verifier-';

interface CachedAdminState {
  key: string;
  app: App;
  auth: Auth;
  firestore: Firestore;
  projectId: string;
  databaseId: string;
  clientEmail: string;
  source: ParsedAdminServiceAccount['source'];
}

let cachedAdminState: CachedAdminState | null = null;
const configuredFirestoreKeys = new Set<string>();

export type AdminFirebaseInitResult =
  | {
      ok: true;
      app: App;
      auth: Auth;
      firestore: Firestore;
      projectId: string;
      databaseId: string;
      clientEmail: string;
      source: ParsedAdminServiceAccount['source'];
    }
  | {
      ok: false;
      status: 500;
      code:
        | 'FIREBASE_CONFIG_INVALID'
        | 'FIREBASE_CONFIG_MISSING'
        | 'FIREBASE_ADMIN_NOT_CONFIGURED'
        | 'FIREBASE_ADMIN_INVALID_CONFIG'
        | 'FIREBASE_ADMIN_PROJECT_MISMATCH';
      error: string;
      projectId: string;
      databaseId: string;
      serviceAccountConfigured: boolean;
    };

export function getAdminFirebaseServices(): AdminFirebaseInitResult {
  const target = getFirestoreTargetConfig();
  if (target.valid === false) {
    return {
      ok: false,
      status: 500,
      code: target.projectId ? 'FIREBASE_CONFIG_INVALID' : 'FIREBASE_CONFIG_MISSING',
      error: target.configError || 'Firebase projectId or databaseId is misconfigured.',
      projectId: target.projectId,
      databaseId: target.databaseId,
      serviceAccountConfigured: false,
    };
  }

  const saResult = parseAdminServiceAccountFromEnv(target.projectId);
  if (saResult.configured === false) {
    return {
      ok: false,
      status: 500,
      code: saResult.code,
      error: saResult.error,
      projectId: target.projectId,
      databaseId: target.databaseId,
      serviceAccountConfigured: false,
    };
  }

  const account = saResult.account;
  const cacheKey = `${target.projectId}|${target.databaseId}|${account.fingerprint}`;

  if (cachedAdminState && cachedAdminState.key === cacheKey) {
    return {
      ok: true,
      app: cachedAdminState.app,
      auth: cachedAdminState.auth,
      firestore: cachedAdminState.firestore,
      projectId: cachedAdminState.projectId,
      databaseId: cachedAdminState.databaseId,
      clientEmail: cachedAdminState.clientEmail,
      source: cachedAdminState.source,
    };
  }

  // If credentials or target changed in-process, safely tear down prior Admin app singleton
  const existingApp = getApps().find((a) => a.name === ADMIN_APP_NAME);
  if (existingApp) {
    try {
      void deleteApp(existingApp).catch(() => undefined);
    } catch {
      // Ignore cleanup race during credential rotation
    }
  }

  const appSuffix = existingApp ? `-${account.fingerprint.slice(0, 8)}-${Date.now()}` : '';
  const appName = appSuffix ? `${ADMIN_APP_NAME}${appSuffix}` : ADMIN_APP_NAME;

  let adminApp: App;
  try {
    adminApp = initializeApp(
      {
        credential: cert({
          projectId: target.projectId,
          clientEmail: account.clientEmail,
          privateKey: account.privateKey,
        }),
        projectId: target.projectId,
      },
      appName
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      status: 500,
      code: 'FIREBASE_ADMIN_INVALID_CONFIG',
      error: `Failed to initialize Firebase Admin SDK credentials: ${msg.slice(0, 180)}`,
      projectId: target.projectId,
      databaseId: target.databaseId,
      serviceAccountConfigured: false,
    };
  }

  const firestore =
    target.databaseId && target.databaseId !== '(default)'
      ? getFirestore(adminApp, target.databaseId)
      : getFirestore(adminApp);

  const settingsKey = `${appName}|${target.databaseId}`;
  if (!configuredFirestoreKeys.has(settingsKey)) {
    try {
      firestore.settings({ ignoreUndefinedProperties: true });
    } catch {
      // Ignore if Firestore settings were already frozen on this instance
    }
    configuredFirestoreKeys.add(settingsKey);
  }

  const auth = getAuth(adminApp);

  cachedAdminState = {
    key: cacheKey,
    app: adminApp,
    auth,
    firestore,
    projectId: target.projectId,
    databaseId: target.databaseId,
    clientEmail: account.clientEmail,
    source: account.source,
  };

  return {
    ok: true,
    app: adminApp,
    auth,
    firestore,
    projectId: target.projectId,
    databaseId: target.databaseId,
    clientEmail: account.clientEmail,
    source: account.source,
  };
}

export function getAdminAuthForProject(projectId: string): Auth {
  const services = getAdminFirebaseServices();
  if (services.ok && services.projectId === projectId) {
    return services.auth;
  }

  const cleanProject = projectId.trim();
  const verifierName = `${AUTH_VERIFIER_APP_PREFIX}${cleanProject}`;
  const existing = getApps().find((a) => a.name === verifierName);
  const authApp = existing || initializeApp({ projectId: cleanProject }, verifierName);
  return getAuth(authApp);
}

export function resetAdminFirebaseCacheForTests(): void {
  const toDelete = getApps().filter(
    (a) => a.name === ADMIN_APP_NAME || a.name.startsWith(`${ADMIN_APP_NAME}-`)
  );
  cachedAdminState = null;
  configuredFirestoreKeys.clear();
  for (const app of toDelete) {
    void deleteApp(app).catch(() => undefined);
  }
}

export function serializeFirestoreValueForJson(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (
    typeof value === 'object' &&
    value !== null &&
    'toDate' in value &&
    typeof (value as { toDate?: unknown }).toDate === 'function'
  ) {
    try {
      const d = (value as { toDate: () => Date }).toDate();
      return d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString() : value;
    } catch {
      return value;
    }
  }
  if (Array.isArray(value)) {
    return value.map((item) => serializeFirestoreValueForJson(item));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = serializeFirestoreValueForJson(v);
      }
    }
    return out;
  }
  return value;
}

export function serializeFirestoreDocSnapshot(
  id: string,
  data: Record<string, unknown> | undefined
): Record<string, unknown> {
  const serialized = serializeFirestoreValueForJson(data || {}) as Record<string, unknown>;
  return {
    ...serialized,
    id,
  };
}

export function isTimestampLike(value: unknown): boolean {
  if (value instanceof Timestamp || value instanceof Date) return true;
  if (value && typeof value === 'object') {
    const rec = value as { toDate?: unknown; seconds?: unknown; _seconds?: unknown };
    return (
      typeof rec.toDate === 'function' ||
      typeof rec.seconds === 'number' ||
      typeof rec._seconds === 'number'
    );
  }
  return false;
}

export function classifyAdminFirestoreError(err: unknown): {
  httpStatus: number;
  code: string;
  firestoreStatus?: string;
  message: string;
  isIamPermissionError: boolean;
  isConfigError: boolean;
} {
  const errObj = (err && typeof err === 'object' ? err : {}) as {
    code?: unknown;
    message?: unknown;
    details?: unknown;
  };
  const rawCode = errObj.code;
  const rawMsg =
    (typeof errObj.message === 'string' && errObj.message) ||
    (err instanceof Error ? err.message : String(err || 'Unknown Firestore error'));
  const lower = rawMsg.toLowerCase();
  const strCode = typeof rawCode === 'string' ? rawCode.toLowerCase() : '';

  if (
    rawCode === 7 ||
    strCode === 'permission-denied' ||
    strCode === 'permission_denied' ||
    lower.includes('permission_denied') ||
    lower.includes('missing or insufficient permissions') ||
    lower.includes('caller does not have permission')
  ) {
    return {
      httpStatus: 403,
      code: 'FIREBASE_ADMIN_IAM_PERMISSION_DENIED',
      firestoreStatus: 'PERMISSION_DENIED',
      message: rawMsg,
      isIamPermissionError: true,
      isConfigError: false,
    };
  }

  if (
    rawCode === 16 ||
    strCode === 'unauthenticated' ||
    lower.includes('invalid_grant') ||
    lower.includes('private key') ||
    lower.includes('decoder routines') ||
    lower.includes('could not load the default credentials') ||
    lower.includes('unable to detect a project id')
  ) {
    return {
      httpStatus: 500,
      code: 'FIREBASE_ADMIN_INVALID_CONFIG',
      firestoreStatus: 'UNAUTHENTICATED',
      message: rawMsg,
      isIamPermissionError: false,
      isConfigError: true,
    };
  }

  if (rawCode === 5 || strCode === 'not-found' || strCode === 'not_found') {
    if (lower.includes('database') && lower.includes('not found')) {
      return {
        httpStatus: 500,
        code: 'FIRESTORE_DATABASE_NOT_FOUND',
        firestoreStatus: 'NOT_FOUND',
        message: rawMsg,
        isIamPermissionError: false,
        isConfigError: true,
      };
    }
    return {
      httpStatus: 404,
      code: 'PRODUCT_NOT_FOUND',
      firestoreStatus: 'NOT_FOUND',
      message: rawMsg,
      isIamPermissionError: false,
      isConfigError: false,
    };
  }

  if (rawCode === 6 || strCode === 'already-exists' || strCode === 'already_exists') {
    return {
      httpStatus: 409,
      code: 'PRODUCT_ALREADY_EXISTS',
      firestoreStatus: 'ALREADY_EXISTS',
      message: rawMsg,
      isIamPermissionError: false,
      isConfigError: false,
    };
  }

  return {
    httpStatus: 500,
    code: 'FIRESTORE_ADMIN_WRITE_FAILED',
    message: rawMsg,
    isIamPermissionError: false,
    isConfigError: false,
  };
}

export { FieldValue, Timestamp };
