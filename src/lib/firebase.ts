import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, FacebookAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import { initializeAppCheck, ReCaptchaV3Provider, getToken, type AppCheck } from 'firebase/app-check';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

let appCheckInstance: AppCheck | null = null;
const appCheckSiteKey =
  typeof import.meta !== 'undefined' &&
  import.meta.env &&
  typeof import.meta.env.VITE_FIREBASE_APPCHECK_SITE_KEY === 'string'
    ? import.meta.env.VITE_FIREBASE_APPCHECK_SITE_KEY.trim()
    : '';

if (typeof window !== 'undefined' && appCheckSiteKey) {
  try {
    appCheckInstance = initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(appCheckSiteKey),
      isTokenAutoRefreshEnabled: true,
    });
  } catch {
    appCheckInstance = null;
  }
}

export async function getOptionalAppCheckHeader(): Promise<Record<string, string>> {
  if (!appCheckInstance) return {};
  try {
    const result = await getToken(appCheckInstance, false);
    if (result?.token) {
      return { 'X-Firebase-AppCheck': result.token };
    }
  } catch {
    // Non-fatal while App Check rollout is optional
  }
  return {};
}

// CRITICAL: Pass firebaseConfig.firestoreDatabaseId so Firestore connects to the provisioned database
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const storage = getStorage(app);

export const googleProvider = new GoogleAuthProvider();
export const facebookProvider = new FacebookAuthProvider();

import {
  hasGoogleAuthProvider,
  OFFICIAL_WHATSAPP_LOCAL,
  PRIMARY_ADMIN_EMAIL,
  resolveFirebaseUserEmail,
} from '../../shared/businessPolicy';

export { hasGoogleAuthProvider, resolveFirebaseUserEmail };
export const BOOTSTRAPPED_ADMIN_EMAIL = PRIMARY_ADMIN_EMAIL;
export const OFFICIAL_WHATSAPP = OFFICIAL_WHATSAPP_LOCAL;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  errorCode?: string | null;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function extractFirebaseErrorCode(error: unknown): string | null {
  if (error && typeof error === 'object' && 'code' in error) {
    const rawCode = (error as { code?: unknown }).code;
    if (typeof rawCode === 'string' && rawCode.trim()) {
      return rawCode.trim();
    }
  }
  const msg = error instanceof Error ? error.message : String(error ?? '');
  if (msg.startsWith('{')) {
    try {
      const parsed = JSON.parse(msg) as Partial<FirestoreErrorInfo>;
      if (typeof parsed.errorCode === 'string' && parsed.errorCode.trim()) {
        return parsed.errorCode.trim();
      }
    } catch {
      // ignore JSON parse failure
    }
  }
  const bracketMatch = msg.match(/^\[([a-z0-9_\-]+)\]/i);
  if (bracketMatch) return bracketMatch[1].toLowerCase().replace(/_/g, '-');
  return null;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errorCode = extractFirebaseErrorCode(error);
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    errorCode,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function formatFirestoreErrorMessage(error: unknown): string {
  let raw = error instanceof Error ? error.message : String(error ?? 'Unknown database error');
  let errorCode = extractFirebaseErrorCode(error);
  let operation = '';
  let path = '';

  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as Partial<FirestoreErrorInfo>;
      if (typeof parsed.error === 'string' && parsed.error) {
        raw = parsed.error;
      }
      if (typeof parsed.errorCode === 'string' && parsed.errorCode) {
        errorCode = parsed.errorCode;
      }
      if (parsed.operationType) operation = parsed.operationType;
      if (parsed.path) path = parsed.path;
    } catch {
      // keep raw message
    }
  }

  // Preserve explicit client-side & backend API actionable error prefixes (case-insensitive)
  const bracketTagMatch = raw.match(/^\[([a-z0-9_\-]+)\]/i);
  const normalizedTag = bracketTagMatch ? bracketTagMatch[1].toLowerCase().replace(/_/g, '-') : '';
  if (
    normalizedTag === 'missing-required-field' ||
    normalizedTag === 'invalid-product-payload' ||
    normalizedTag === 'invalid-product-id' ||
    normalizedTag === 'storage-upload-failed' ||
    normalizedTag === 'email-not-verified' ||
    normalizedTag === 'unauthenticated' ||
    normalizedTag === 'auth-required' ||
    normalizedTag === 'auth-invalid-or-expired' ||
    normalizedTag === 'admin-email-required' ||
    normalizedTag === 'permission-denied' ||
    normalizedTag === 'product-not-found' ||
    normalizedTag === 'product-already-exists' ||
    normalizedTag === 'reauth-required' ||
    normalizedTag === 'firestore-write-rejected' ||
    normalizedTag === 'firestore-admin-write-failed' ||
    normalizedTag === 'firestore-database-not-found' ||
    normalizedTag === 'firestore-preread-failed' ||
    normalizedTag === 'firestore-read-failed' ||
    normalizedTag === 'firestore-delete-rejected' ||
    normalizedTag === 'read-after-write-failed' ||
    normalizedTag === 'firebase-config-invalid' ||
    normalizedTag === 'firebase-config-missing' ||
    normalizedTag === 'firebase-admin-not-configured' ||
    normalizedTag === 'firebase-admin-invalid-config' ||
    normalizedTag === 'firebase-admin-project-mismatch' ||
    normalizedTag === 'firebase-admin-iam-permission-denied' ||
    normalizedTag === 'product-create-failed' ||
    normalizedTag === 'product-update-failed' ||
    normalizedTag === 'product-delete-failed' ||
    normalizedTag === 'api-network-error' ||
    normalizedTag.startsWith('http-')
  ) {
    return raw;
  }

  const lower = raw.toLowerCase();
  const codeLower = (errorCode || '').toLowerCase();
  const currentUser = auth.currentUser;

  if (!currentUser || codeLower === 'unauthenticated' || lower.includes('unauthenticated')) {
    return `[unauthenticated] Authentication session is missing or expired${path ? ` (${operation || 'write'} ${path})` : ''}. Please sign in again before saving.`;
  }

  if (
    codeLower === 'permission-denied' ||
    codeLower === 'firestore/permission-denied' ||
    lower.includes('permission-denied') ||
    lower.includes('missing or insufficient permissions')
  ) {
    if (!currentUser.emailVerified) {
      return `[email-not-verified] Your account (${currentUser.email || currentUser.uid}) email is not verified. Verify your email or sign in with Google to save products.`;
    }
    return `[permission-denied] Firestore rejected ${operation || 'write'}${path ? ` on ${path}` : ''} for ${currentUser.email || currentUser.uid}. Administrative writes are exclusively restricted to the verified Primary Super Admin (${PRIMARY_ADMIN_EMAIL}) and valid schema rules (${raw}).`;
  }

  if (
    codeLower === 'invalid-argument' ||
    codeLower === 'firestore/invalid-argument' ||
    lower.includes('unsupported field value') ||
    lower.includes('invalid data') ||
    lower.includes('invalid-argument') ||
    lower.includes('exceeds the maximum')
  ) {
    return `[invalid-product-payload] ${operation ? `${operation} ` : ''}${path ? `${path}: ` : ''}${raw}`;
  }

  if (lower.includes('unavailable') || lower.includes('offline') || lower.includes('network')) {
    return `[${errorCode || 'unavailable'}] Firestore network unavailable${path ? ` (${path})` : ''}. Check your internet connection and retry saving.`;
  }

  return errorCode ? `[${errorCode}] ${raw}` : raw;
}

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
    return false;
  }
}

testFirestoreConnection();
