import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, FacebookAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

// CRITICAL: Pass firebaseConfig.firestoreDatabaseId so Firestore connects to the provisioned database
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const storage = getStorage(app);

export const googleProvider = new GoogleAuthProvider();
export const facebookProvider = new FacebookAuthProvider();

export const BOOTSTRAPPED_ADMIN_EMAIL = 'nikzorahfabrics@gmail.com';
export const OFFICIAL_WHATSAPP = '03065257564';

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

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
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
  let operation = '';
  let path = '';

  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as Partial<FirestoreErrorInfo>;
      if (typeof parsed.error === 'string' && parsed.error) {
        raw = parsed.error;
      }
      if (parsed.operationType) operation = parsed.operationType;
      if (parsed.path) path = parsed.path;
    } catch {
      // keep raw message
    }
  }

  const lower = raw.toLowerCase();
  const currentUser = auth.currentUser;

  if (!currentUser) {
    return 'Your admin session is not active. Please sign in again before saving.';
  }

  if (
    lower.includes('permission-denied') ||
    lower.includes('missing or insufficient permissions')
  ) {
    if (!currentUser.emailVerified) {
      return `Your account (${currentUser.email || 'admin'}) email is not verified. Verify your email or sign in with Google to save products.`;
    }
    return `Permission denied${path ? ` on ${path}` : ''}. Ensure your account (${currentUser.email || currentUser.uid}) has Super Admin or Product Manager role and all fields match schema rules.`;
  }

  if (lower.includes('unauthenticated')) {
    return 'Authentication expired. Please sign in again and retry.';
  }

  if (lower.includes('unsupported field value') || lower.includes('invalid data')) {
    return `Invalid product field format (${raw}).`;
  }

  if (lower.includes('invalid-argument') || lower.includes('exceeds the maximum')) {
    return `Field validation error${operation ? ` during ${operation}` : ''}: ${raw}`;
  }

  if (lower.includes('unavailable') || lower.includes('offline') || lower.includes('network')) {
    return 'Firestore network unavailable. Check your internet connection and retry saving.';
  }

  return raw;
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
