import crypto from 'crypto';
import fs from 'fs';
import type { Request, Response } from 'express';
import {
  CUSTOMER_LOCKOUT_FIRST_MS,
  CUSTOMER_LOCKOUT_SECOND_MS,
  CUSTOMER_PASSWORD_LOCKOUT_FIRST_MS,
  CUSTOMER_PASSWORD_LOCKOUT_REPEATED_MS,
  CUSTOMER_PASSWORD_MAX_WRONG_ATTEMPTS,
  CUSTOMER_PASSWORD_MIN_LENGTH,
  CUSTOMER_PERSISTENT_SESSION_TTL_MS,
  CUSTOMER_VERIFIED_SESSION_TTL_MS,
  OTP_CHALLENGE_TTL_MS,
  OTP_MAX_SEND_ATTEMPTS,
  OTP_MAX_WRONG_ATTEMPTS,
  isAuthorizedAdminEmail,
  isMainAdminEmail,
  normalizeEmail,
} from '../shared/businessPolicy.js';
import {
  authenticateFirebaseBearer,
  authenticateProductAdmin,
  firebaseConfig,
  fromFirestoreValue,
  toFirestoreValue,
  type VerifiedFirebaseUser,
} from './aiProductAssistant.js';
import { extractClientIp } from './securityMiddleware.js';
import { defaultSecurityMonitoring } from './securityMonitoring.js';
import { getAdminFirebaseServices, FieldValue, serializeFirestoreValueForJson } from './firebaseAdmin.js';
import { recordCustomerActivity } from './customerActivityLog.js';

export type CustomerVerificationChannel = 'email' | 'phone';
export type CustomerAuthFlowType = 'signup' | 'login' | 'google' | 'existing';

export interface CustomerVerificationChallenge {
  challengeId: string;
  uid: string;
  flowId: string;
  flowType: CustomerAuthFlowType;
  channel: CustomerVerificationChannel;
  issuedAtMs: number;
  issuedAtSec: number;
  expiresAtMs: number;
  consumed: boolean;
  invalidated: boolean;
  baselineAuthTimeSec: number;
  updatedAt?: string;
}

export interface CustomerFlowSendRecord {
  count: number;
  updatedAtMs: number;
}

export interface CustomerSecurityState {
  wrongAttempts: number;
  lockoutCount: number;
  lockedUntilMs: number;
  lastLockoutDurationMs?: number;
  flowSendCounts: Record<string, CustomerFlowSendRecord>;
  activeChallengeId: string | null;
  sessionEpoch?: number;
}

export interface CustomerVerifiedSessionPayload {
  v: 1;
  uid: string;
  email: string;
  phoneNumber: string | null;
  channel: CustomerVerificationChannel;
  provider?: 'password' | 'google' | 'phone';
  verifiedAtMs: number;
  expiresAtMs: number;
  nonce: string;
  sessionId?: string;
  sessionEpoch?: number;
}

export const CUSTOMER_SESSION_COOKIE_NAME = 'nz_cust_sess';

const SAFE_DOC_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const IP_QUOTA_WINDOW_MS = 60_000;
const IP_QUOTA_MAX_REQUESTS = 40;
const FLOW_RECORD_RETENTION_MS = 2 * 60 * 60 * 1000;
const MAX_TRANSACTION_ATTEMPTS = 12;

export class CustomerPersistenceError extends Error {
  public readonly code: string;
  public readonly status: 503;
  public readonly publicMessage: string;

  constructor(code: string, publicMessage: string, detail?: string) {
    super(detail ? `${code}: ${detail}` : `${code}: ${publicMessage}`);
    this.name = 'CustomerPersistenceError';
    this.code = code;
    this.status = 503;
    this.publicMessage = publicMessage;
  }
}

class TransactionConflictError extends Error {
  constructor(message = 'Firestore transaction contention') {
    super(message);
    this.name = 'TransactionConflictError';
  }
}

export interface CustomerPersistenceTransaction {
  get(collection: string, docId: string): Promise<Record<string, unknown> | null>;
  set(collection: string, docId: string, data: Record<string, unknown>): void;
}

export interface CustomerPersistenceStore {
  getDoc(collection: string, docId: string): Promise<Record<string, unknown> | null>;
  runTransaction<T>(fn: (tx: CustomerPersistenceTransaction) => Promise<T>): Promise<T>;
}

interface ParsedServiceAccount {
  clientEmail: string;
  privateKey: string;
  tokenUri: string;
}

function parseServiceAccountFromEnv(): ParsedServiceAccount | null {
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
        return {
          clientEmail: parsed.client_email.trim(),
          privateKey: parsed.private_key.replace(/\\n/g, '\n'),
          tokenUri: (parsed.token_uri || 'https://oauth2.googleapis.com/token').trim(),
        };
      }
    } catch {
      throw new CustomerPersistenceError(
        'SERVER_AUTH_INVALID_CONFIG',
        'Persistent verification service credentials could not be parsed.',
        'Invalid JSON in FIREBASE_SERVICE_ACCOUNT_JSON'
      );
    }
  }

  const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKeyRaw = (process.env.FIREBASE_PRIVATE_KEY || '').trim();
  if (clientEmail && privateKeyRaw) {
    return {
      clientEmail,
      privateKey: privateKeyRaw.replace(/\\n/g, '\n'),
      tokenUri: 'https://oauth2.googleapis.com/token',
    };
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
          return {
            clientEmail: parsed.client_email.trim(),
            privateKey: parsed.private_key.replace(/\\n/g, '\n'),
            tokenUri: (parsed.token_uri || 'https://oauth2.googleapis.com/token').trim(),
          };
        }
      }
    } catch {
      throw new CustomerPersistenceError(
        'SERVER_AUTH_INVALID_CONFIG',
        'Persistent verification service credential file is unreadable or invalid.',
        'Failed reading GOOGLE_APPLICATION_CREDENTIALS'
      );
    }
  }

  return null;
}

function encodeFirestoreFields(data: Record<string, unknown>): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined) {
      fields[k] = toFirestoreValue(v);
    }
  }
  return fields;
}

function decodeFirestoreFields(fields?: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields || typeof fields !== 'object') return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = fromFirestoreValue(v);
  }
  return out;
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class FirestoreCustomerPersistenceStore implements CustomerPersistenceStore {
  private readonly projectId: string;
  private readonly databaseId: string;
  private readonly baseUrl: string;
  private readonly docResourcePrefix: string;
  private readonly tokenProvider?: () => Promise<string>;
  private readonly useAdminSdk: boolean;
  private cachedAccessToken: string | null = null;
  private cachedTokenExpiresAtMs = 0;

  constructor(options?: {
    projectId?: string;
    databaseId?: string;
    baseUrl?: string;
    tokenProvider?: () => Promise<string>;
  }) {
    this.projectId = (options?.projectId ?? firebaseConfig.projectId ?? process.env.FIREBASE_PROJECT_ID ?? '').trim();
    this.databaseId = (options?.databaseId ?? firebaseConfig.firestoreDatabaseId ?? '(default)').trim() || '(default)';
    this.baseUrl = (
      options?.baseUrl ||
      (this.projectId
        ? `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
            this.projectId
          )}/databases/${encodeURIComponent(this.databaseId)}`
        : '')
    ).replace(/\/+$/, '');
    this.docResourcePrefix = `projects/${this.projectId}/databases/${this.databaseId}/documents`;
    this.tokenProvider = options?.tokenProvider;
    this.useAdminSdk = !options?.baseUrl && !options?.tokenProvider && (process.env.NODE_ENV === 'production' || process.env.VERCEL === '1');
  }

  private assertConfigured(): void {
    if (!this.useAdminSdk && (!this.projectId || !this.baseUrl)) {
      throw new CustomerPersistenceError(
        'PERSISTENCE_CONFIG_ERROR',
        'Persistent customer verification database is not configured.'
      );
    }
  }

  private async resolveServerAccessToken(): Promise<string> {
    if (this.tokenProvider) {
      return this.tokenProvider();
    }

    const nowMs = Date.now();
    if (this.cachedAccessToken && nowMs < this.cachedTokenExpiresAtMs - 60_000) {
      return this.cachedAccessToken;
    }

    const sa = parseServiceAccountFromEnv();
    if (sa) {
      const nowSec = Math.floor(nowMs / 1000);
      const headerB64 = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' }), 'utf8').toString('base64url');
      const claimB64 = Buffer.from(
        JSON.stringify({
          iss: sa.clientEmail,
          sub: sa.clientEmail,
          aud: sa.tokenUri,
          scope: 'https://www.googleapis.com/auth/datastore',
          iat: nowSec,
          exp: nowSec + 3600,
        }),
        'utf8'
      ).toString('base64url');

      let signatureB64: string;
      try {
        const signer = crypto.createSign('RSA-SHA256');
        signer.update(`${headerB64}.${claimB64}`);
        signer.end();
        signatureB64 = signer.sign(sa.privateKey).toString('base64url');
      } catch {
        throw new CustomerPersistenceError(
          'SERVER_AUTH_INVALID_CONFIG',
          'Persistent verification service credentials could not sign OAuth assertion.'
        );
      }

      let tokenResp: globalThis.Response;
      try {
        tokenResp = await fetch(sa.tokenUri, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            assertion: `${headerB64}.${claimB64}.${signatureB64}`,
          }).toString(),
        });
      } catch {
        throw new CustomerPersistenceError(
          'PERSISTENCE_UNAVAILABLE',
          'Unable to reach Google authentication service for verification storage.'
        );
      }

      if (!tokenResp.ok) {
        throw new CustomerPersistenceError(
          'SERVER_AUTH_TOKEN_FAILED',
          'Failed to authenticate server access to persistent verification database.',
          `OAuth token status ${tokenResp.status}`
        );
      }

      const tokenJson = (await tokenResp.json()) as { access_token?: string; expires_in?: number };
      if (!tokenJson.access_token) {
        throw new CustomerPersistenceError(
          'SERVER_AUTH_TOKEN_FAILED',
          'OAuth token response missing access_token for verification database.'
        );
      }
      this.cachedAccessToken = tokenJson.access_token;
      this.cachedTokenExpiresAtMs = nowMs + Math.max(60, Number(tokenJson.expires_in || 3600)) * 1000;
      return this.cachedAccessToken;
    }

    if (process.env.VERCEL !== '1' && process.env.NODE_ENV !== 'test') {
      try {
        const metaResp = await fetch(
          'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
          {
            headers: { 'Metadata-Flavor': 'Google' },
            signal: AbortSignal.timeout(800),
          }
        );
        if (metaResp.ok) {
          const metaJson = (await metaResp.json()) as { access_token?: string; expires_in?: number };
          if (metaJson.access_token) {
            this.cachedAccessToken = metaJson.access_token;
            this.cachedTokenExpiresAtMs = nowMs + Math.max(60, Number(metaJson.expires_in || 3600)) * 1000;
            return this.cachedAccessToken;
          }
        }
      } catch {
        // Metadata server unavailable
      }
    }

    throw new CustomerPersistenceError(
      'SERVER_AUTH_NOT_CONFIGURED',
      'Persistent customer verification storage requires trusted server-side Firebase credentials (FIREBASE_SERVICE_ACCOUNT_JSON or FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY).'
    );
  }

  private async mapHttpFailure(resp: globalThis.Response, context: string): Promise<CustomerPersistenceError> {
    let apiStatus = resp.status;
    let apiMessage = `HTTP ${resp.status}`;
    let apiCode = 'PERMISSION_DENIED';
    try {
      const errJson = (await resp.json()) as {
        error?: { message?: string; status?: string; code?: number; details?: unknown };
      };
      if (errJson?.error) {
        apiMessage = errJson.error.message || JSON.stringify(errJson.error);
        if (typeof errJson.error.code === 'number') apiStatus = errJson.error.code;
        if (typeof errJson.error.status === 'string') apiCode = errJson.error.status;
      }
    } catch {
      const text = await resp.text().catch(() => '');
      if (text) apiMessage = text.slice(0, 400);
    }

    console.error(`[FirestoreCustomerPersistenceStore] ${context} failed:`, {
      status: resp.status,
      apiStatus,
      apiCode,
      apiMessage,
    });

    if (resp.status === 401 || resp.status === 403 || apiStatus === 401 || apiStatus === 403) {
      return new CustomerPersistenceError(
        'PERSISTENCE_PERMISSION_DENIED',
        `Google Firestore Permission Denied [${apiCode}]: ${apiMessage}`,
        `${context} HTTP ${resp.status} (${apiCode}): ${apiMessage}`
      );
    }
    return new CustomerPersistenceError(
      'PERSISTENCE_UNAVAILABLE',
      `Google Firestore Error [${apiCode}]: ${apiMessage}`,
      `${context} HTTP ${resp.status} (${apiCode}): ${apiMessage}`
    );
  }

  public async getDoc(collection: string, docId: string): Promise<Record<string, unknown> | null> {
    if (!SAFE_DOC_ID_RE.test(docId)) {
      return null;
    }
    if (this.useAdminSdk) {
      const services = getAdminFirebaseServices();
      if (!services.ok) {
        throw new CustomerPersistenceError(
          'PERSISTENCE_NOT_CONFIGURED',
          (services as { error?: string }).error || 'Persistent customer verification database is not configured via Firebase Admin SDK.'
        );
      }
      try {
        const snap = await services.firestore.collection(collection).doc(docId).get();
        if (!snap.exists) return null;
        const data = snap.data();
        return data ? (serializeFirestoreValueForJson(data) as Record<string, unknown>) : null;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('PERMISSION_DENIED') || msg.includes('403') || msg.includes('Missing or insufficient permissions')) {
          throw new CustomerPersistenceError(
            'PERSISTENCE_PERMISSION_DENIED',
            `Google Firestore Permission Denied: ${msg}`,
            msg
          );
        }
        throw new CustomerPersistenceError(
          'PERSISTENCE_UNAVAILABLE',
          `Google Firestore Error: ${msg}`,
          msg
        );
      }
    }

    this.assertConfigured();
    const token = await this.resolveServerAccessToken();
    const url = `${this.baseUrl}/documents/${encodeURIComponent(collection)}/${encodeURIComponent(docId)}`;

    let resp: globalThis.Response;
    try {
      resp = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch {
      throw new CustomerPersistenceError(
        'PERSISTENCE_UNAVAILABLE',
        'Persistent verification storage is unreachable.'
      );
    }

    if (resp.status === 404) {
      return null;
    }
    if (!resp.ok) {
      throw await this.mapHttpFailure(resp, `getDoc(${collection}/${docId})`);
    }
    const json = (await resp.json()) as { fields?: Record<string, unknown> };
    return json.fields ? decodeFirestoreFields(json.fields) : null;
  }

  public async runTransaction<T>(fn: (tx: CustomerPersistenceTransaction) => Promise<T>): Promise<T> {
    if (this.useAdminSdk) {
      const services = getAdminFirebaseServices();
      if (!services.ok) {
        throw new CustomerPersistenceError(
          'PERSISTENCE_NOT_CONFIGURED',
          (services as { error?: string }).error || 'Persistent customer verification database is not configured via Firebase Admin SDK.'
        );
      }
      try {
        return await services.firestore.runTransaction(async (fsTx) => {
          const tx: CustomerPersistenceTransaction = {
            get: async (collection: string, docId: string): Promise<Record<string, unknown> | null> => {
              if (!SAFE_DOC_ID_RE.test(docId)) {
                return null;
              }
              const docRef = services.firestore.collection(collection).doc(docId);
              const snap = await fsTx.get(docRef);
              if (!snap.exists) return null;
              const data = snap.data();
              return data ? (serializeFirestoreValueForJson(data) as Record<string, unknown>) : null;
            },
            set: (collection: string, docId: string, data: Record<string, unknown>): void => {
              if (!SAFE_DOC_ID_RE.test(docId)) {
                throw new CustomerPersistenceError(
                  'PERSISTENCE_INVALID_ID',
                  'Invalid verification document identifier.'
                );
              }
              const docRef = services.firestore.collection(collection).doc(docId);
              fsTx.set(
                docRef,
                {
                  ...data,
                  updatedAt: FieldValue.serverTimestamp(),
                },
                { merge: true }
              );
            },
          };
          return fn(tx);
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('PERMISSION_DENIED') || msg.includes('403') || msg.includes('Missing or insufficient permissions')) {
          throw new CustomerPersistenceError(
            'PERSISTENCE_PERMISSION_DENIED',
            `Google Firestore Permission Denied: ${msg}`,
            msg
          );
        }
        if (err instanceof CustomerPersistenceError) {
          throw err;
        }
        throw new CustomerPersistenceError(
          'PERSISTENCE_UNAVAILABLE',
          `Google Firestore Error: ${msg}`,
          msg
        );
      }
    }

    this.assertConfigured();

    for (let attempt = 0; attempt < MAX_TRANSACTION_ATTEMPTS; attempt++) {
      const token = await this.resolveServerAccessToken();

      let beginResp: globalThis.Response;
      try {
        beginResp = await fetch(`${this.baseUrl}/documents:beginTransaction`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ options: { readWrite: {} } }),
        });
      } catch {
        throw new CustomerPersistenceError(
          'PERSISTENCE_UNAVAILABLE',
          'Unable to start Firestore verification transaction.'
        );
      }

      if (!beginResp.ok) {
        throw await this.mapHttpFailure(beginResp, 'beginTransaction');
      }

      const beginJson = (await beginResp.json()) as { transaction?: string };
      const transaction = beginJson.transaction;
      if (!transaction) {
        throw new CustomerPersistenceError(
          'PERSISTENCE_UNAVAILABLE',
          'Firestore did not issue a valid transaction token.'
        );
      }

      const stagedWrites: Array<{
        key: string;
        collection: string;
        docId: string;
        data: Record<string, unknown>;
      }> = [];

      const findStagedIndex = (key: string): number =>
        stagedWrites.findIndex((entry) => entry.key === key);

      const tx: CustomerPersistenceTransaction = {
        get: async (collection: string, docId: string): Promise<Record<string, unknown> | null> => {
          if (!SAFE_DOC_ID_RE.test(docId)) {
            return null;
          }
          const key = `${collection}/${docId}`;
          const stagedIdx = findStagedIndex(key);
          if (stagedIdx >= 0) {
            return structuredClone(stagedWrites[stagedIdx].data);
          }

          const docName = `${this.docResourcePrefix}/${collection}/${docId}`;
          let batchResp: globalThis.Response;
          try {
            batchResp = await fetch(`${this.baseUrl}/documents:batchGet`, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                documents: [docName],
                transaction,
              }),
            });
          } catch {
            throw new CustomerPersistenceError(
              'PERSISTENCE_UNAVAILABLE',
              'Unable to read verification record inside Firestore transaction.'
            );
          }

          if (batchResp.status === 409 || batchResp.status === 412) {
            throw new TransactionConflictError(`batchGet HTTP ${batchResp.status}`);
          }
          if (!batchResp.ok) {
            throw await this.mapHttpFailure(batchResp, `batchGet(${key})`);
          }

          const rows = (await batchResp.json()) as Array<{
            found?: { name?: string; fields?: Record<string, unknown> };
            missing?: string;
          }>;
          const found = Array.isArray(rows) ? rows[0]?.found : undefined;
          if (!found?.fields) {
            return null;
          }
          return decodeFirestoreFields(found.fields);
        },
        set: (collection: string, docId: string, data: Record<string, unknown>): void => {
          if (!SAFE_DOC_ID_RE.test(docId)) {
            throw new CustomerPersistenceError(
              'PERSISTENCE_INVALID_ID',
              'Invalid verification document identifier.'
            );
          }
          const key = `${collection}/${docId}`;
          const cloned = structuredClone(data);
          const idx = findStagedIndex(key);
          if (idx >= 0) {
            stagedWrites[idx].data = cloned;
          } else {
            stagedWrites.push({ key, collection, docId, data: cloned });
          }
        },
      };

      const rollbackBestEffort = async (): Promise<void> => {
        try {
          await fetch(`${this.baseUrl}/documents:rollback`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ transaction }),
          });
        } catch {
          // Best-effort transaction cleanup
        }
      };

      let result: T;
      try {
        result = await fn(tx);
      } catch (err) {
        await rollbackBestEffort();
        if (err instanceof TransactionConflictError) {
          await sleepMs(10 + attempt * 8 + Math.floor(Math.random() * 15));
          continue;
        }
        throw err;
      }

      if (stagedWrites.length === 0) {
        await rollbackBestEffort();
        return result;
      }

      const writes = stagedWrites.map((entry) => ({
        update: {
          name: `${this.docResourcePrefix}/${entry.collection}/${entry.docId}`,
          fields: encodeFirestoreFields(entry.data),
        },
      }));

      let commitResp: globalThis.Response;
      try {
        commitResp = await fetch(`${this.baseUrl}/documents:commit`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ transaction, writes }),
        });
      } catch {
        throw new CustomerPersistenceError(
          'PERSISTENCE_UNAVAILABLE',
          'Unable to commit verification transaction to Firestore.'
        );
      }

      if (commitResp.status === 409 || commitResp.status === 412) {
        await sleepMs(10 + attempt * 8 + Math.floor(Math.random() * 15));
        continue;
      }
      if (!commitResp.ok) {
        throw await this.mapHttpFailure(commitResp, 'commit');
      }

      return result;
    }

    throw new CustomerPersistenceError(
      'PERSISTENCE_CONTENTION',
      'Unable to update verification state due to concurrent requests. Please retry.'
    );
  }
}

const MIN_SESSION_SECRET_BYTES = 32;

function resolveSessionSigningSecret(explicitSecret?: string): string {
  const fromArg = typeof explicitSecret === 'string' ? explicitSecret.trim() : '';
  if (fromArg) {
    if (Buffer.byteLength(fromArg, 'utf8') < MIN_SESSION_SECRET_BYTES) {
      throw new Error(
        `SECURITY_CONFIG_ERROR: CUSTOMER_SESSION_SECRET must be at least ${MIN_SESSION_SECRET_BYTES} bytes.`
      );
    }
    return fromArg;
  }
  const fromEnv = (
    process.env.CUSTOMER_SESSION_SECRET ||
    process.env.APP_SESSION_SECRET ||
    ''
  ).trim();
  if (fromEnv) {
    if (Buffer.byteLength(fromEnv, 'utf8') < MIN_SESSION_SECRET_BYTES) {
      throw new Error(
        `SECURITY_CONFIG_ERROR: CUSTOMER_SESSION_SECRET must be at least ${MIN_SESSION_SECRET_BYTES} bytes.`
      );
    }
    return fromEnv;
  }
  if (
    process.env.NODE_ENV === 'production' ||
    process.env.VERCEL === '1' ||
    process.env.ENFORCE_STRICT_SECURITY === 'true'
  ) {
    throw new Error(
      'SECURITY_CONFIG_ERROR: Missing required environment variable CUSTOMER_SESSION_SECRET. Stable session signing secret of at least 32 bytes is required in production.'
    );
  }
  return 'nikzorah_default_secure_customer_session_secret_32bytes_min';
}

export function toSafeSecurityStateDocId(identifier: string): string {
  const clean = String(identifier || '').trim();
  if (clean.includes('@')) {
    const norm = normalizeEmail(clean);
    return `em_${crypto.createHash('sha256').update(norm).digest('hex').slice(0, 48)}`;
  }
  if (SAFE_DOC_ID_RE.test(clean)) {
    return clean;
  }
  return `u_${crypto.createHash('sha256').update(clean).digest('hex').slice(0, 48)}`;
}

function toSafeIpAttemptDocId(ip: string): string {
  const normalized = String(ip || '').trim().toLowerCase() || 'unknown';
  return `ip_${crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 48)}`;
}

function normalizeSecurityStateDoc(doc: Record<string, unknown> | null): CustomerSecurityState {
  const flowSendCounts: Record<string, CustomerFlowSendRecord> = Object.create(null);
  if (doc && doc.flowSendCounts && typeof doc.flowSendCounts === 'object') {
    for (const [k, v] of Object.entries(doc.flowSendCounts as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      if (v && typeof v === 'object') {
        const rec = v as { count?: unknown; updatedAtMs?: unknown };
        flowSendCounts[k] = {
          count: Math.max(0, Number(rec.count || 0)),
          updatedAtMs: Math.max(0, Number(rec.updatedAtMs || 0)),
        };
      }
    }
  }
  const rawActive = doc && typeof doc.activeChallengeId === 'string' ? doc.activeChallengeId.trim() : '';
  return {
    wrongAttempts: doc ? Math.max(0, Number(doc.wrongAttempts || 0)) : 0,
    lockoutCount: doc ? Math.max(0, Number(doc.lockoutCount || 0)) : 0,
    lockedUntilMs: doc ? Math.max(0, Number(doc.lockedUntilMs || 0)) : 0,
    lastLockoutDurationMs: doc ? Math.max(0, Number(doc.lastLockoutDurationMs || 0)) : 0,
    flowSendCounts,
    activeChallengeId: rawActive ? rawActive : null,
    sessionEpoch: doc && Number(doc.sessionEpoch) >= 1 ? Math.floor(Number(doc.sessionEpoch)) : 1,
  };
}

function serializeSecurityStateDoc(
  uid: string,
  state: CustomerSecurityState,
  nowMs: number
): Record<string, unknown> {
  const cleanFlows: Record<string, CustomerFlowSendRecord> = {};
  if (state.flowSendCounts) {
    for (const [k, v] of Object.entries(state.flowSendCounts)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      cleanFlows[k] = {
        count: Number(v.count || 0),
        updatedAtMs: Number(v.updatedAtMs || 0),
      };
    }
  }
  const doc: Record<string, unknown> = {
    uid,
    wrongAttempts: state.wrongAttempts,
    lockoutCount: state.lockoutCount,
    lockedUntilMs: state.lockedUntilMs,
    flowSendCounts: cleanFlows,
    sessionEpoch: state.sessionEpoch && state.sessionEpoch >= 1 ? state.sessionEpoch : 1,
    updatedAt: new Date(nowMs).toISOString(),
  };
  if (state.lastLockoutDurationMs) {
    doc.lastLockoutDurationMs = state.lastLockoutDurationMs;
  }
  if (state.activeChallengeId) {
    doc.activeChallengeId = state.activeChallengeId;
  }
  return doc;
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export async function isCustomerAccountDeletedInFirestore(
  uid: string,
  idToken: string
): Promise<boolean> {
  if (!SAFE_DOC_ID_RE.test(uid)) {
    return false;
  }
  if (!process.env.NODE_TEST_CONTEXT && process.env.NODE_ENV !== 'test') {
    const services = getAdminFirebaseServices();
    if (services.ok) {
      try {
        const snap = await services.firestore.collection('users').doc(uid).get();
        if (snap.exists) {
          return snap.data()?.accountStatus === 'deleted';
        }
        return false;
      } catch {
        // Fall through to REST lookup
      }
    }
  }
  if (!firebaseConfig.projectId || !idToken) {
    return false;
  }
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(dbId)}/documents/users/${encodeURIComponent(uid)}`;
  try {
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!resp.ok) return false;
    const raw = (await resp.json()) as { fields?: Record<string, unknown> };
    const statusVal = raw.fields?.accountStatus
      ? fromFirestoreValue(raw.fields.accountStatus)
      : undefined;
    return statusVal === 'deleted';
  } catch {
    return false;
  }
}

export class CustomerVerificationService {
  private readonly nowFn: () => number;
  private readonly signingSecret: string;
  private readonly store: CustomerPersistenceStore;

  constructor(options?: {
    nowFn?: () => number;
    signingSecret?: string;
    store?: CustomerPersistenceStore;
  }) {
    this.nowFn = options?.nowFn || (() => Date.now());
    this.signingSecret = resolveSessionSigningSecret(options?.signingSecret);
    this.store = options?.store || new FirestoreCustomerPersistenceStore();
  }

  private nowMs(): number {
    return this.nowFn();
  }

  private async checkAndRecordIpQuota(ip: string): Promise<boolean> {
    const now = this.nowMs();
    const cutoff = now - IP_QUOTA_WINDOW_MS;
    const ipKey = toSafeIpAttemptDocId(ip);

    return this.store.runTransaction(async (tx) => {
      const doc = await tx.get('customerIpAttempts', ipKey);
      const rawTimestamps =
        doc && Array.isArray(doc.timestamps)
          ? (doc.timestamps as unknown[]).map((t) => Number(t)).filter((t) => Number.isFinite(t))
          : [];
      const active = rawTimestamps.filter((ts) => ts > cutoff);

      if (active.length >= IP_QUOTA_MAX_REQUESTS) {
        if (active.length !== rawTimestamps.length) {
          tx.set('customerIpAttempts', ipKey, {
            ipKey,
            timestamps: active,
            updatedAt: new Date(now).toISOString(),
          });
        }
        return false;
      }

      active.push(now);
      tx.set('customerIpAttempts', ipKey, {
        ipKey,
        timestamps: active,
        updatedAt: new Date(now).toISOString(),
      });
      return true;
    });
  }

  private isExemptAdminCaller(caller: Pick<VerifiedFirebaseUser, 'email' | 'emailVerified'>): boolean {
    if (!caller.email) return false;
    const envAdmins = (process.env.ADDITIONAL_ADMIN_EMAILS || '')
      .split(/[,;\n]+/)
      .map((s) => normalizeEmail(s))
      .filter(Boolean);
    return isMainAdminEmail(caller.email) || (Boolean(caller.emailVerified) && isAuthorizedAdminEmail(caller.email, envAdmins));
  }

  public isAdminCaller(caller: Pick<VerifiedFirebaseUser, 'email' | 'emailVerified'>): boolean {
    return this.isExemptAdminCaller(caller);
  }

  public async getLockoutStatus(uid: string): Promise<{
    locked: boolean;
    lockedUntilMs: number;
    remainingMs: number;
    lockoutCount: number;
    wrongAttempts: number;
  }> {
    const now = this.nowMs();
    const stateDocId = toSafeSecurityStateDocId(uid);

    return this.store.runTransaction(async (tx) => {
      const doc = await tx.get('customerSecurityStates', stateDocId);
      if (!doc) {
        return {
          locked: false,
          lockedUntilMs: 0,
          remainingMs: 0,
          lockoutCount: 0,
          wrongAttempts: 0,
        };
      }

      const state = normalizeSecurityStateDoc(doc);
      if (state.lockedUntilMs > now) {
        return {
          locked: true,
          lockedUntilMs: state.lockedUntilMs,
          remainingMs: state.lockedUntilMs - now,
          lockoutCount: state.lockoutCount,
          wrongAttempts: state.wrongAttempts,
        };
      }

      if (state.lockedUntilMs > 0 && state.lockedUntilMs <= now) {
        state.lockedUntilMs = 0;
        state.wrongAttempts = 0;
        tx.set('customerSecurityStates', stateDocId, serializeSecurityStateDoc(uid, state, now));
      }

      return {
        locked: false,
        lockedUntilMs: 0,
        remainingMs: 0,
        lockoutCount: state.lockoutCount,
        wrongAttempts: state.wrongAttempts,
      };
    });
  }

  public async startChallenge(params: {
    caller: VerifiedFirebaseUser;
    flowId: string;
    flowType: CustomerAuthFlowType;
    channel: CustomerVerificationChannel;
    clientIp?: string;
    isAdminAccount?: boolean;
  }): Promise<
    | {
        ok: true;
        challengeId: string;
        channel: CustomerVerificationChannel;
        flowId: string;
        issuedAtMs: number;
        expiresAtMs: number;
        ttlSeconds: number;
        sendsUsed: number;
        sendsRemaining: number;
        maxSends: number;
      }
    | {
        ok: false;
        status: 400 | 403 | 423 | 429;
        code: string;
        error: string;
        lockedUntilMs?: number;
        remainingSeconds?: number;
      }
  > {
    const now = this.nowMs();
    const cleanFlowId = String(params.flowId || '').trim().slice(0, 128);
    if (
      !cleanFlowId ||
      !/^[a-zA-Z0-9_-]{6,128}$/.test(cleanFlowId) ||
      cleanFlowId === '__proto__' ||
      cleanFlowId === 'constructor' ||
      cleanFlowId === 'prototype'
    ) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_FLOW_ID',
        error: 'Unable to process verification request. Please restart verification.',
      };
    }

    if (params.isAdminAccount || this.isExemptAdminCaller(params.caller)) {
      return {
        ok: false,
        status: 403,
        code: 'ADMIN_SEPARATE_LOGIN',
        error: 'Administrator accounts use the dedicated Admin Sign-In flow.',
      };
    }

    if (params.clientIp && !(await this.checkAndRecordIpQuota(params.clientIp))) {
      return {
        ok: false,
        status: 429,
        code: 'RATE_LIMIT_EXCEEDED',
        error: 'Too many verification attempts. Please wait a moment and try again.',
      };
    }

    const stateDocId = toSafeSecurityStateDocId(params.caller.uid);
    const nowIso = new Date(now).toISOString();

    return this.store.runTransaction(async (tx) => {
      const existingDoc = await tx.get('customerSecurityStates', stateDocId);
      const state = normalizeSecurityStateDoc(existingDoc);

      if (state.lockedUntilMs > now) {
        return {
          ok: false as const,
          status: 423 as const,
          code: 'CUSTOMER_LOCKED_OUT',
          error:
            'Verification is temporarily locked due to repeated failed attempts. Please try again later.',
          lockedUntilMs: state.lockedUntilMs,
          remainingSeconds: Math.max(1, Math.ceil((state.lockedUntilMs - now) / 1000)),
        };
      }

      if (state.lockedUntilMs > 0 && state.lockedUntilMs <= now) {
        state.lockedUntilMs = 0;
        state.wrongAttempts = 0;
      }

      for (const [k, rec] of Object.entries(state.flowSendCounts)) {
        if (now - rec.updatedAtMs > FLOW_RECORD_RETENTION_MS) {
          delete state.flowSendCounts[k];
        }
      }

      const prevFlow = state.flowSendCounts[cleanFlowId] || { count: 0, updatedAtMs: now };
      if (prevFlow.count >= OTP_MAX_SEND_ATTEMPTS) {
        return {
          ok: false as const,
          status: 429 as const,
          code: 'OTP_SEND_LIMIT_REACHED',
          error:
            'Maximum verification send limit reached for this session. Please sign in again to start a fresh flow.',
        };
      }

      if (state.activeChallengeId && SAFE_DOC_ID_RE.test(state.activeChallengeId)) {
        const prevChallengeDoc = await tx.get('customerChallenges', state.activeChallengeId);
        if (prevChallengeDoc && prevChallengeDoc.consumed !== true) {
          prevChallengeDoc.invalidated = true;
          prevChallengeDoc.consumed = true;
          prevChallengeDoc.updatedAt = nowIso;
          tx.set('customerChallenges', state.activeChallengeId, prevChallengeDoc);
        }
      }

      const nextCount = prevFlow.count + 1;
      state.flowSendCounts[cleanFlowId] = { count: nextCount, updatedAtMs: now };

      const challengeId = `nzchg_${crypto.randomBytes(20).toString('hex')}`;
      const challenge: CustomerVerificationChallenge = {
        challengeId,
        uid: params.caller.uid,
        flowId: cleanFlowId,
        flowType: params.flowType,
        channel: params.channel,
        issuedAtMs: now,
        issuedAtSec: Math.floor(now / 1000),
        expiresAtMs: now + OTP_CHALLENGE_TTL_MS,
        consumed: false,
        invalidated: false,
        baselineAuthTimeSec: params.caller.authTime || Math.floor(now / 1000),
        updatedAt: nowIso,
      };

      tx.set(
        'customerChallenges',
        challengeId,
        challenge as unknown as Record<string, unknown>
      );
      state.activeChallengeId = challengeId;
      tx.set(
        'customerSecurityStates',
        stateDocId,
        serializeSecurityStateDoc(params.caller.uid, state, now)
      );

      return {
        ok: true as const,
        challengeId,
        channel: params.channel,
        flowId: cleanFlowId,
        issuedAtMs: now,
        expiresAtMs: challenge.expiresAtMs,
        ttlSeconds: Math.round(OTP_CHALLENGE_TTL_MS / 1000),
        sendsUsed: nextCount,
        sendsRemaining: Math.max(0, OTP_MAX_SEND_ATTEMPTS - nextCount),
        maxSends: OTP_MAX_SEND_ATTEMPTS,
      };
    });
  }

  private async mutateStateForWrongAttempt(params: {
    tx: CustomerPersistenceTransaction;
    uid: string;
    stateDocId: string;
    state: CustomerSecurityState;
    now: number;
    alreadyLoadedChallenge?: { id: string; doc: Record<string, unknown> };
  }): Promise<{
    lockedNow: boolean;
    lockedUntilMs: number;
    wrongAttempts: number;
    lockoutDurationMs: number;
  }> {
    const { tx, uid, stateDocId, state, now, alreadyLoadedChallenge } = params;
    const nowIso = new Date(now).toISOString();

    state.wrongAttempts += 1;

    if (state.wrongAttempts >= CUSTOMER_PASSWORD_MAX_WRONG_ATTEMPTS) {
      state.lockoutCount += 1;
      const durationMs =
        state.lockoutCount <= 1
          ? CUSTOMER_PASSWORD_LOCKOUT_FIRST_MS
          : CUSTOMER_PASSWORD_LOCKOUT_REPEATED_MS;
      state.lockedUntilMs = now + durationMs;
      state.lastLockoutDurationMs = durationMs;

      if (state.activeChallengeId && SAFE_DOC_ID_RE.test(state.activeChallengeId)) {
        const activeId = state.activeChallengeId;
        const activeDoc =
          alreadyLoadedChallenge && alreadyLoadedChallenge.id === activeId
            ? alreadyLoadedChallenge.doc
            : await tx.get('customerChallenges', activeId);
        if (activeDoc) {
          activeDoc.invalidated = true;
          activeDoc.consumed = true;
          activeDoc.updatedAt = nowIso;
          tx.set('customerChallenges', activeId, activeDoc);
        }
        state.activeChallengeId = null;
      }

      tx.set('customerSecurityStates', stateDocId, serializeSecurityStateDoc(uid, state, now));
      return {
        lockedNow: true,
        lockedUntilMs: state.lockedUntilMs,
        wrongAttempts: state.wrongAttempts,
        lockoutDurationMs: durationMs,
      };
    }

    tx.set('customerSecurityStates', stateDocId, serializeSecurityStateDoc(uid, state, now));
    return {
      lockedNow: false,
      lockedUntilMs: 0,
      wrongAttempts: state.wrongAttempts,
      lockoutDurationMs: 0,
    };
  }

  public async recordFailedVerificationAttempt(params: {
    caller: VerifiedFirebaseUser;
    challengeId?: string;
    isAdminAccount?: boolean;
  }): Promise<
    | {
        ok: false;
        status: 400 | 423;
        code: string;
        error: string;
        attemptsRemaining: number;
        lockedUntilMs?: number;
        lockoutDurationMs?: number;
      }
  > {
    if (params.isAdminAccount || this.isExemptAdminCaller(params.caller)) {
      return {
        ok: false,
        status: 400,
        code: 'VERIFICATION_FAILED',
        error: 'Verification could not be completed. Please try again.',
        attemptsRemaining: OTP_MAX_WRONG_ATTEMPTS,
      };
    }

    const now = this.nowMs();
    const nowIso = new Date(now).toISOString();
    const stateDocId = toSafeSecurityStateDocId(params.caller.uid);

    return this.store.runTransaction(async (tx) => {
      const doc = await tx.get('customerSecurityStates', stateDocId);
      const state = normalizeSecurityStateDoc(doc);

      if (state.lockedUntilMs > now) {
        return {
          ok: false as const,
          status: 423 as const,
          code: 'CUSTOMER_LOCKED_OUT',
          error:
            'Verification is temporarily locked due to repeated failed attempts. Please try again later.',
          attemptsRemaining: 0,
          lockedUntilMs: state.lockedUntilMs,
        };
      }

      if (state.lockedUntilMs > 0 && state.lockedUntilMs <= now) {
        state.lockedUntilMs = 0;
        state.wrongAttempts = 0;
      }

      let loadedChallenge: { id: string; doc: Record<string, unknown> } | undefined;
      if (params.challengeId && SAFE_DOC_ID_RE.test(params.challengeId)) {
        const ch = await tx.get('customerChallenges', params.challengeId);
        if (ch) {
          if (ch.uid === params.caller.uid && ch.consumed !== true && now >= Number(ch.expiresAtMs || 0)) {
            ch.consumed = true;
            ch.updatedAt = nowIso;
            tx.set('customerChallenges', params.challengeId, ch);
          }
          loadedChallenge = { id: params.challengeId, doc: ch };
        }
      }

      const res = await this.mutateStateForWrongAttempt({
        tx,
        uid: params.caller.uid,
        stateDocId,
        state,
        now,
        alreadyLoadedChallenge: loadedChallenge,
      });

      if (res.lockedNow) {
        return {
          ok: false as const,
          status: 423 as const,
          code: 'CUSTOMER_LOCKED_OUT',
          error:
            'Verification is temporarily locked due to repeated failed attempts. Please try again later.',
          attemptsRemaining: 0,
          lockedUntilMs: res.lockedUntilMs,
          lockoutDurationMs: res.lockoutDurationMs,
        };
      }

      return {
        ok: false as const,
        status: 400 as const,
        code: 'VERIFICATION_FAILED',
        error:
          'Verification could not be confirmed. Please check your verification step and try again.',
        attemptsRemaining: Math.max(0, OTP_MAX_WRONG_ATTEMPTS - res.wrongAttempts),
      };
    });
  }

  public async verifyChallenge(params: {
    caller: VerifiedFirebaseUser;
    challengeId: string;
    proofValid: boolean;
    isAdminAccount?: boolean;
  }): Promise<
    | {
        ok: true;
        sessionToken: string;
        session: CustomerVerifiedSessionPayload;
      }
    | {
        ok: false;
        status: 400 | 403 | 409 | 410 | 423;
        code: string;
        error: string;
        attemptsRemaining?: number;
        lockedUntilMs?: number;
        lockoutDurationMs?: number;
      }
  > {
    if (params.isAdminAccount || this.isExemptAdminCaller(params.caller)) {
      return {
        ok: false,
        status: 403,
        code: 'ADMIN_SEPARATE_LOGIN',
        error: 'Administrator accounts use the dedicated Admin Sign-In flow.',
      };
    }

    const now = this.nowMs();
    const nowIso = new Date(now).toISOString();
    const stateDocId = toSafeSecurityStateDocId(params.caller.uid);
    const cleanId = String(params.challengeId || '').trim();

    const txOutcome = await this.store.runTransaction<
      | { ok: true; channel: CustomerVerificationChannel }
      | {
          ok: false;
          status: 400 | 409 | 410 | 423;
          code: string;
          error: string;
          attemptsRemaining?: number;
          lockedUntilMs?: number;
          lockoutDurationMs?: number;
        }
    >(async (tx) => {
      const stateDoc = await tx.get('customerSecurityStates', stateDocId);
      const state = normalizeSecurityStateDoc(stateDoc);

      if (state.lockedUntilMs > now) {
        return {
          ok: false,
          status: 423,
          code: 'CUSTOMER_LOCKED_OUT',
          error:
            'Verification is temporarily locked due to repeated failed attempts. Please try again later.',
          attemptsRemaining: 0,
          lockedUntilMs: state.lockedUntilMs,
        };
      }

      if (state.lockedUntilMs > 0 && state.lockedUntilMs <= now) {
        state.lockedUntilMs = 0;
        state.wrongAttempts = 0;
      }

      const challengeDoc = SAFE_DOC_ID_RE.test(cleanId)
        ? await tx.get('customerChallenges', cleanId)
        : null;

      if (!challengeDoc || challengeDoc.uid !== params.caller.uid) {
        const fail = await this.mutateStateForWrongAttempt({
          tx,
          uid: params.caller.uid,
          stateDocId,
          state,
          now,
        });
        if (fail.lockedNow) {
          return {
            ok: false,
            status: 423,
            code: 'CUSTOMER_LOCKED_OUT',
            error:
              'Verification is temporarily locked due to repeated failed attempts. Please try again later.',
            attemptsRemaining: 0,
            lockedUntilMs: fail.lockedUntilMs,
            lockoutDurationMs: fail.lockoutDurationMs,
          };
        }
        return {
          ok: false,
          status: 400,
          code: 'CHALLENGE_INVALID',
          error:
            'Verification session is invalid or no longer active. Please request a fresh verification.',
          attemptsRemaining: Math.max(0, OTP_MAX_WRONG_ATTEMPTS - fail.wrongAttempts),
        };
      }

      if (challengeDoc.consumed === true || challengeDoc.invalidated === true) {
        const fail = await this.mutateStateForWrongAttempt({
          tx,
          uid: params.caller.uid,
          stateDocId,
          state,
          now,
          alreadyLoadedChallenge: { id: cleanId, doc: challengeDoc },
        });
        if (fail.lockedNow) {
          return {
            ok: false,
            status: 423,
            code: 'CUSTOMER_LOCKED_OUT',
            error:
              'Verification is temporarily locked due to repeated failed attempts. Please try again later.',
            attemptsRemaining: 0,
            lockedUntilMs: fail.lockedUntilMs,
            lockoutDurationMs: fail.lockoutDurationMs,
          };
        }
        return {
          ok: false,
          status: 409,
          code: 'CHALLENGE_REPLAY_REJECTED',
          error:
            'This verification challenge has already been used or replaced. Please request a new one.',
          attemptsRemaining: Math.max(0, OTP_MAX_WRONG_ATTEMPTS - fail.wrongAttempts),
        };
      }

      if (now >= Number(challengeDoc.expiresAtMs || 0)) {
        challengeDoc.consumed = true;
        challengeDoc.updatedAt = nowIso;
        tx.set('customerChallenges', cleanId, challengeDoc);
        if (stateDoc) {
          tx.set(
            'customerSecurityStates',
            stateDocId,
            serializeSecurityStateDoc(params.caller.uid, state, now)
          );
        }
        return {
          ok: false,
          status: 410,
          code: 'CHALLENGE_EXPIRED',
          error:
            'Verification challenge expired after 30 seconds. Please request a new verification.',
        };
      }

      if (!params.proofValid) {
        const fail = await this.mutateStateForWrongAttempt({
          tx,
          uid: params.caller.uid,
          stateDocId,
          state,
          now,
          alreadyLoadedChallenge: { id: cleanId, doc: challengeDoc },
        });
        if (fail.lockedNow) {
          return {
            ok: false,
            status: 423,
            code: 'CUSTOMER_LOCKED_OUT',
            error:
              'Verification is temporarily locked due to repeated failed attempts. Please try again later.',
            attemptsRemaining: 0,
            lockedUntilMs: fail.lockedUntilMs,
            lockoutDurationMs: fail.lockoutDurationMs,
          };
        }
        return {
          ok: false,
          status: 400,
          code: 'VERIFICATION_FAILED',
          error:
            'Verification could not be confirmed yet. Please complete the verification step and try again.',
          attemptsRemaining: Math.max(0, OTP_MAX_WRONG_ATTEMPTS - fail.wrongAttempts),
        };
      }

      challengeDoc.consumed = true;
      challengeDoc.updatedAt = nowIso;
      tx.set('customerChallenges', cleanId, challengeDoc);

      state.activeChallengeId = null;
      state.wrongAttempts = 0;
      tx.set(
        'customerSecurityStates',
        stateDocId,
        serializeSecurityStateDoc(params.caller.uid, state, now)
      );

      const resolvedChannel: CustomerVerificationChannel =
        challengeDoc.channel === 'phone' ? 'phone' : 'email';
      return { ok: true, channel: resolvedChannel };
    });

    if (txOutcome.ok === false) {
      return txOutcome;
    }

    const payload: CustomerVerifiedSessionPayload = {
      v: 1,
      uid: params.caller.uid,
      email: params.caller.email,
      phoneNumber: params.caller.phoneNumber,
      channel: txOutcome.channel,
      verifiedAtMs: now,
      expiresAtMs: now + CUSTOMER_VERIFIED_SESSION_TTL_MS,
      nonce: crypto.randomBytes(12).toString('hex'),
    };
    const sessionToken = this.signCustomerSession(payload);
    return {
      ok: true,
      sessionToken,
      session: payload,
    };
  }

  public async getChallenge(
    challengeId: string
  ): Promise<CustomerVerificationChallenge | undefined> {
    if (!SAFE_DOC_ID_RE.test(challengeId)) {
      return undefined;
    }
    const doc = await this.store.getDoc('customerChallenges', challengeId);
    if (!doc) return undefined;
    return {
      challengeId: String(doc.challengeId || challengeId),
      uid: String(doc.uid || ''),
      flowId: String(doc.flowId || ''),
      flowType: (doc.flowType || 'login') as CustomerAuthFlowType,
      channel: (doc.channel || 'email') as CustomerVerificationChannel,
      issuedAtMs: Number(doc.issuedAtMs || 0),
      issuedAtSec: Number(doc.issuedAtSec || 0),
      expiresAtMs: Number(doc.expiresAtMs || 0),
      consumed: Boolean(doc.consumed),
      invalidated: Boolean(doc.invalidated),
      baselineAuthTimeSec: Number(doc.baselineAuthTimeSec || 0),
      updatedAt: typeof doc.updatedAt === 'string' ? doc.updatedAt : undefined,
    };
  }

  public async checkPasswordLockout(identifier: string): Promise<{
    locked: boolean;
    remainingSeconds: number;
    remainingMs: number;
    lockedUntilMs: number;
    lockoutCount: number;
    wrongAttempts: number;
    error?: string;
  }> {
    const clean = String(identifier || '').trim();
    if (!clean) {
      return {
        locked: false,
        remainingSeconds: 0,
        remainingMs: 0,
        lockedUntilMs: 0,
        lockoutCount: 0,
        wrongAttempts: 0,
      };
    }
    if (clean.includes('@') && (isMainAdminEmail(clean) || isAuthorizedAdminEmail(clean))) {
      return {
        locked: false,
        remainingSeconds: 0,
        remainingMs: 0,
        lockedUntilMs: 0,
        lockoutCount: 0,
        wrongAttempts: 0,
      };
    }

    const now = this.nowMs();
    const docId = toSafeSecurityStateDocId(clean);

    return this.store.runTransaction(async (tx) => {
      const doc = await tx.get('customerSecurityStates', docId);
      if (!doc) {
        return {
          locked: false,
          remainingSeconds: 0,
          remainingMs: 0,
          lockedUntilMs: 0,
          lockoutCount: 0,
          wrongAttempts: 0,
        };
      }

      const state = normalizeSecurityStateDoc(doc);
      if (state.lockedUntilMs > now) {
        const remainingMs = state.lockedUntilMs - now;
        const remainingSeconds = Math.max(1, Math.ceil(remainingMs / 1000));
        const remainingMins = Math.max(1, Math.ceil(remainingSeconds / 60));
        const remainingText =
          remainingMins >= 60
            ? `${Math.floor(remainingMins / 60)} hour(s)${remainingMins % 60 > 0 ? ` ${remainingMins % 60} minute(s)` : ''}`
            : `${remainingMins} minute(s)`;
        return {
          locked: true,
          lockedUntilMs: state.lockedUntilMs,
          remainingSeconds,
          remainingMs,
          lockoutCount: state.lockoutCount,
          wrongAttempts: state.wrongAttempts,
          error: `Account is temporarily locked due to consecutive wrong password attempts. Try again in ${remainingText}.`,
        };
      }

      if (state.lockedUntilMs > 0 && state.lockedUntilMs <= now) {
        state.lockedUntilMs = 0;
        state.wrongAttempts = 0;
        tx.set('customerSecurityStates', docId, serializeSecurityStateDoc(clean, state, now));
      }

      return {
        locked: false,
        remainingSeconds: 0,
        remainingMs: 0,
        lockedUntilMs: 0,
        lockoutCount: state.lockoutCount,
        wrongAttempts: state.wrongAttempts,
      };
    });
  }

  public async recordFailedPasswordAttempt(params: {
    identifier: string;
    email?: string;
    clientIp?: string;
    isAdminAccount?: boolean;
  }): Promise<{
    ok: false;
    status: 401 | 423;
    code: string;
    error: string;
    attemptsRemaining: number;
    locked: boolean;
    remainingSeconds?: number;
    lockedUntilMs?: number;
    lockoutDurationMs?: number;
  }> {
    const effectiveEmail = params.email || (params.identifier.includes('@') ? params.identifier : '');
    if (params.isAdminAccount || (effectiveEmail && (isMainAdminEmail(effectiveEmail) || isAuthorizedAdminEmail(effectiveEmail)))) {
      return {
        ok: false,
        status: 401,
        code: 'INVALID_CREDENTIALS',
        error: 'Invalid email or password.',
        attemptsRemaining: CUSTOMER_PASSWORD_MAX_WRONG_ATTEMPTS,
        locked: false,
      };
    }

    if (params.clientIp) {
      await this.checkAndRecordIpQuota(params.clientIp);
    }

    const now = this.nowMs();
    const docId = toSafeSecurityStateDocId(params.identifier);

    return this.store.runTransaction(async (tx) => {
      const existingDoc = await tx.get('customerSecurityStates', docId);
      const state = normalizeSecurityStateDoc(existingDoc);

      // If already locked out, do not increment attempts or extend lockout time
      if (state.lockedUntilMs > now) {
        const remainingMs = state.lockedUntilMs - now;
        const remainingSeconds = Math.max(1, Math.ceil(remainingMs / 1000));
        const remainingMins = Math.max(1, Math.ceil(remainingSeconds / 60));
        const remainingText =
          remainingMins >= 60
            ? `${Math.floor(remainingMins / 60)} hour(s)${remainingMins % 60 > 0 ? ` ${remainingMins % 60} minute(s)` : ''}`
            : `${remainingMins} minute(s)`;
        return {
          ok: false,
          status: 423,
          code: 'CUSTOMER_LOCKED_OUT',
          locked: true,
          lockedUntilMs: state.lockedUntilMs,
          remainingSeconds,
          lockoutDurationMs: state.lastLockoutDurationMs || CUSTOMER_PASSWORD_LOCKOUT_FIRST_MS,
          attemptsRemaining: 0,
          error: `Too many incorrect password attempts. Your account is temporarily locked. Try again in ${remainingText}.`,
        };
      }

      // If prior lockout expired, clear lockedUntilMs and reset wrongAttempts
      if (state.lockedUntilMs > 0 && state.lockedUntilMs <= now) {
        state.lockedUntilMs = 0;
        state.wrongAttempts = 0;
      }

      state.wrongAttempts += 1;

      // 3 consecutive failed attempts trigger lockout
      if (state.wrongAttempts >= CUSTOMER_PASSWORD_MAX_WRONG_ATTEMPTS) {
        state.lockoutCount += 1;
        // First lockout: 1 hour; Subsequent lockouts: 24 hours
        const durationMs =
          state.lockoutCount <= 1
            ? CUSTOMER_PASSWORD_LOCKOUT_FIRST_MS
            : CUSTOMER_PASSWORD_LOCKOUT_REPEATED_MS;
        state.lockedUntilMs = now + durationMs;
        state.lastLockoutDurationMs = durationMs;
        state.wrongAttempts = 0;

        tx.set('customerSecurityStates', docId, serializeSecurityStateDoc(params.identifier, state, now));

        const durationHours = Math.round(durationMs / (60 * 60 * 1000));
        const durationText =
          durationHours >= 1 && durationMs % (60 * 60 * 1000) === 0
            ? `${durationHours} ${durationHours === 1 ? 'hour' : 'hours'}`
            : `${Math.round(durationMs / 60000)} minutes`;
        return {
          ok: false,
          status: 423,
          code: 'CUSTOMER_LOCKED_OUT',
          locked: true,
          lockedUntilMs: state.lockedUntilMs,
          remainingSeconds: Math.ceil(durationMs / 1000),
          lockoutDurationMs: durationMs,
          attemptsRemaining: 0,
          error: `Too many incorrect password attempts. Your account is temporarily locked for ${durationText}.`,
        };
      }

      const attemptsRemaining = CUSTOMER_PASSWORD_MAX_WRONG_ATTEMPTS - state.wrongAttempts;
      tx.set('customerSecurityStates', docId, serializeSecurityStateDoc(params.identifier, state, now));

      return {
        ok: false,
        status: 401,
        code: 'INVALID_CREDENTIALS',
        locked: false,
        attemptsRemaining,
        error: `Incorrect password. ${attemptsRemaining} attempt(s) remaining before temporary lockout.`,
      };
    });
  }

  public async recordSuccessfulPasswordLogin(params: {
    identifier: string;
    email?: string;
    uid?: string;
  }): Promise<{ ok: true; reset: boolean }> {
    const ids = new Set<string>();
    if (params.identifier) ids.add(params.identifier);
    if (params.email) ids.add(params.email);
    if (params.uid) ids.add(params.uid);

    const now = this.nowMs();
    for (const id of ids) {
      const docId = toSafeSecurityStateDocId(id);
      await this.store.runTransaction(async (tx) => {
        const doc = await tx.get('customerSecurityStates', docId);
        if (!doc) return;
        const state = normalizeSecurityStateDoc(doc);
        state.wrongAttempts = 0;
        state.lockedUntilMs = 0;
        state.lockoutCount = 0; // Successful login resets sequence per Part 4
        tx.set('customerSecurityStates', docId, serializeSecurityStateDoc(id, state, now));
      });
    }

    return { ok: true, reset: true };
  }

  public async resetPasswordLockout(
    identifier: string,
    email?: string
  ): Promise<{ ok: true; reset: boolean }> {
    const ids = new Set<string>();
    if (identifier) ids.add(identifier);
    if (email) ids.add(email);

    const now = this.nowMs();
    for (const id of ids) {
      const docId = toSafeSecurityStateDocId(id);
      await this.store.runTransaction(async (tx) => {
        const doc = await tx.get('customerSecurityStates', docId);
        if (!doc) return;
        const state = normalizeSecurityStateDoc(doc);
        state.wrongAttempts = 0;
        state.lockedUntilMs = 0;
        state.lockoutCount = 0;
        tx.set('customerSecurityStates', docId, serializeSecurityStateDoc(id, state, now));
      });
    }

    return { ok: true, reset: true };
  }

  public getStore(): CustomerPersistenceStore {
    return this.store;
  }

  public async getSessionEpoch(uid: string): Promise<number> {
    if (!uid) return 1;
    try {
      const doc = await this.store.getDoc('customerSecurityStates', toSafeSecurityStateDocId(uid));
      const epoch = doc ? Number(doc.sessionEpoch || 1) : 1;
      return Number.isFinite(epoch) && epoch >= 1 ? Math.floor(epoch) : 1;
    } catch {
      return 1;
    }
  }

  public async bumpSessionEpochAndClearLockout(uid: string, email?: string): Promise<number> {
    const now = this.nowMs();
    const uidDocId = toSafeSecurityStateDocId(uid);
    const nextEpoch = await this.store.runTransaction(async (tx) => {
      const doc = await tx.get('customerSecurityStates', uidDocId);
      const state = normalizeSecurityStateDoc(doc);
      state.wrongAttempts = 0;
      state.lockedUntilMs = 0;
      state.lockoutCount = 0;
      state.sessionEpoch = (state.sessionEpoch || 1) + 1;
      tx.set('customerSecurityStates', uidDocId, serializeSecurityStateDoc(uid, state, now));
      return state.sessionEpoch;
    });
    if (email) {
      await this.resetPasswordLockout(email, email);
    }
    return nextEpoch;
  }

  public async registerCustomerSession(params: {
    sessionId: string;
    uid: string;
    email?: string;
    phoneNumber?: string | null;
    provider?: 'password' | 'google' | 'phone';
    sessionEpoch: number;
    expiresAtMs: number;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<void> {
    if (!SAFE_DOC_ID_RE.test(params.sessionId)) return;
    const now = this.nowMs();
    await this.store.runTransaction(async (tx) => {
      tx.set('customerSessions', params.sessionId, {
        sessionId: params.sessionId,
        uid: params.uid,
        email: params.email || '',
        phoneNumber: params.phoneNumber || '',
        provider: params.provider || 'password',
        sessionEpoch: params.sessionEpoch,
        createdAtMs: now,
        lastSeenAtMs: now,
        expiresAtMs: params.expiresAtMs,
        revokedAtMs: 0,
        ipAddress: (params.ipAddress || '').slice(0, 96),
        userAgent: (params.userAgent || '').slice(0, 200),
      });
    });
  }

  public async revokeCustomerSession(sessionId: string | undefined, expectedUid?: string): Promise<void> {
    if (!sessionId || !SAFE_DOC_ID_RE.test(sessionId)) return;
    const now = this.nowMs();
    try {
      await this.store.runTransaction(async (tx) => {
        const doc = await tx.get('customerSessions', sessionId);
        if (!doc) return;
        if (expectedUid && doc.uid && doc.uid !== expectedUid) return;
        tx.set('customerSessions', sessionId, {
          ...doc,
          revokedAtMs: now,
          updatedAt: new Date(now).toISOString(),
        });
      });
    } catch {
      // Best-effort revocation
    }
  }

  public async validatePersistedSession(payload: CustomerVerifiedSessionPayload): Promise<
    | { ok: true }
    | { ok: false; code: string; error: string }
  > {
    const currentEpoch = await this.getSessionEpoch(payload.uid);
    if (
      typeof payload.sessionEpoch === 'number' &&
      payload.sessionEpoch < currentEpoch
    ) {
      return {
        ok: false,
        code: 'CUSTOMER_SESSION_REVOKED',
        error: 'Your session was signed out from all devices or after a password reset. Please sign in again.',
      };
    }

    if (payload.sessionId && SAFE_DOC_ID_RE.test(payload.sessionId)) {
      try {
        const doc = await this.store.getDoc('customerSessions', payload.sessionId);
        if (doc) {
          if (doc.uid && doc.uid !== payload.uid) {
            return {
              ok: false,
              code: 'CUSTOMER_VERIFICATION_MISMATCH',
              error: 'Session mismatch detected. Please sign in again.',
            };
          }
          if (Number(doc.revokedAtMs || 0) > 0) {
            return {
              ok: false,
              code: 'CUSTOMER_SESSION_REVOKED',
              error: 'You have been logged out. Please sign in again.',
            };
          }
        }
      } catch {
        // Fallback cleanly to HMAC + epoch validation
      }
    }

    return { ok: true };
  }

  public createCustomerSessionToken(params: {
    uid: string;
    email?: string;
    phoneNumber?: string | null;
    provider?: 'password' | 'google' | 'phone';
    sessionId?: string;
    sessionEpoch?: number;
    ttlMs?: number;
  }): string {
    const now = this.nowMs();
    const ttlMs =
      typeof params.ttlMs === 'number' && params.ttlMs > 0
        ? params.ttlMs
        : CUSTOMER_VERIFIED_SESSION_TTL_MS;
    const payload: CustomerVerifiedSessionPayload = {
      v: 1,
      uid: params.uid,
      email: params.email || '',
      phoneNumber: params.phoneNumber || null,
      channel: params.provider === 'phone' ? 'phone' : 'email',
      provider: params.provider || 'password',
      verifiedAtMs: now,
      expiresAtMs: now + ttlMs,
      nonce: crypto.randomBytes(16).toString('hex'),
      ...(params.sessionId ? { sessionId: params.sessionId } : {}),
      ...(typeof params.sessionEpoch === 'number' ? { sessionEpoch: params.sessionEpoch } : {}),
    };
    return this.signCustomerSession(payload);
  }

  public signCustomerSession(payload: CustomerVerifiedSessionPayload): string {
    const bodyB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sigB64 = crypto
      .createHmac('sha256', this.signingSecret)
      .update(bodyB64)
      .digest('base64url');
    return `${bodyB64}.${sigB64}`;
  }

  public decodeSessionTokenUnchecked(token: string | undefined): CustomerVerifiedSessionPayload | null {
    if (!token || typeof token !== 'string') return null;
    const dotIdx = token.indexOf('.');
    if (dotIdx <= 0) return null;
    const bodyB64 = token.slice(0, dotIdx);
    const sigB64 = token.slice(dotIdx + 1);
    const expectedSig = crypto
      .createHmac('sha256', this.signingSecret)
      .update(bodyB64)
      .digest('base64url');
    const sigBuf = Buffer.from(sigB64, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return null;
    }
    try {
      const parsed = JSON.parse(
        Buffer.from(bodyB64, 'base64url').toString('utf8')
      ) as CustomerVerifiedSessionPayload;
      if (parsed.v !== 1 || !parsed.uid) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  public verifyCustomerSessionToken(
    token: string | undefined,
    expectedUid: string
  ):
    | { ok: true; session: CustomerVerifiedSessionPayload }
    | { ok: false; code: string; error: string } {
    if (!token || typeof token !== 'string') {
      return {
        ok: false,
        code: 'CUSTOMER_VERIFICATION_REQUIRED',
        error: 'Customer session required. Please sign in to continue.',
      };
    }
    const dotIdx = token.indexOf('.');
    if (dotIdx <= 0) {
      return {
        ok: false,
        code: 'CUSTOMER_VERIFICATION_INVALID',
        error: 'Session token is invalid. Please sign in again.',
      };
    }
    const bodyB64 = token.slice(0, dotIdx);
    const sigB64 = token.slice(dotIdx + 1);
    const expectedSig = crypto
      .createHmac('sha256', this.signingSecret)
      .update(bodyB64)
      .digest('base64url');

    const sigBuf = Buffer.from(sigB64, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return {
        ok: false,
        code: 'CUSTOMER_VERIFICATION_INVALID',
        error: 'Session signature invalid. Please sign in again.',
      };
    }

    let parsed: CustomerVerifiedSessionPayload;
    try {
      parsed = JSON.parse(
        Buffer.from(bodyB64, 'base64url').toString('utf8')
      ) as CustomerVerifiedSessionPayload;
    } catch {
      return {
        ok: false,
        code: 'CUSTOMER_VERIFICATION_INVALID',
        error: 'Malformed session token. Please sign in again.',
      };
    }

    if (parsed.v !== 1 || !parsed.uid || parsed.uid !== expectedUid) {
      return {
        ok: false,
        code: 'CUSTOMER_VERIFICATION_MISMATCH',
        error: 'Session does not match signed-in account. Please sign in again.',
      };
    }

    const now = this.nowMs();
    if (!Number.isFinite(parsed.expiresAtMs) || now > parsed.expiresAtMs) {
      return {
        ok: false,
        code: 'CUSTOMER_SESSION_EXPIRED',
        error: 'Your customer session has expired. Please sign in again.',
      };
    }

    return { ok: true, session: parsed };
  }
}

let cachedDefaultService: CustomerVerificationService | null = null;

export function getDefaultCustomerVerificationService(): CustomerVerificationService {
  if (!cachedDefaultService) {
    cachedDefaultService = new CustomerVerificationService();
  }
  return cachedDefaultService;
}

export function setCustomerSessionCookie(
  req: Request,
  res: Response,
  token: string,
  ttlMs: number = CUSTOMER_PERSISTENT_SESSION_TTL_MS
): void {
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  const isHttps = req.secure || proto === 'https';
  const maxAgeSec = Math.max(60, Math.floor(ttlMs / 1000));
  const parts = [
    `${CUSTOMER_SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${maxAgeSec}`,
    'HttpOnly',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isHttps) {
    parts.push('Secure');
    parts.push('Partitioned');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearCustomerSessionCookie(req: Request, res: Response): void {
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  const isHttps = req.secure || proto === 'https';
  const parts = [
    `${CUSTOMER_SESSION_COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isHttps) {
    parts.push('Secure');
    parts.push('Partitioned');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function extractCustomerSessionTokenFromRequest(req: Request): string | undefined {
  const cookies = parseCookieHeader(req.headers.cookie);
  if (cookies[CUSTOMER_SESSION_COOKIE_NAME]) {
    return cookies[CUSTOMER_SESSION_COOKIE_NAME];
  }
  return undefined;
}

export async function authenticateCustomerBearerOrCookie(
  req: Request,
  service?: CustomerVerificationService
): Promise<
  | { ok: true; caller: VerifiedFirebaseUser; cookieSession?: CustomerVerifiedSessionPayload }
  | { ok: false; status: 401 | 403 | 503; code: string; details: string }
> {
  const authHeader = req.headers.authorization || '';
  if (/^Bearer\s+.+$/i.test(authHeader)) {
    return authenticateFirebaseBearer(req);
  }

  const cookieToken = extractCustomerSessionTokenFromRequest(req);
  if (!cookieToken) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_REQUIRED',
      details: 'Authentication required. Please sign in.',
    };
  }

  let svc: CustomerVerificationService;
  try {
    svc = service || getDefaultCustomerVerificationService();
  } catch {
    return {
      ok: false,
      status: 503,
      code: 'SECURITY_CONFIG_ERROR',
      details: 'Customer session verification is not configured on this server.',
    };
  }

  const decoded = svc.decodeSessionTokenUnchecked(cookieToken);
  if (!decoded?.uid) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_INVALID_OR_EXPIRED',
      details: 'Invalid or expired customer session. Please sign in again.',
    };
  }

  const check = svc.verifyCustomerSessionToken(cookieToken, decoded.uid);
  if (check.ok === false) {
    return {
      ok: false,
      status: 401,
      code: check.code,
      details: check.error,
    };
  }

  const persisted = await svc.validatePersistedSession(check.session);
  if (persisted.ok === false) {
    return {
      ok: false,
      status: 401,
      code: persisted.code,
      details: persisted.error,
    };
  }

  return {
    ok: true,
    cookieSession: check.session,
    caller: {
      uid: check.session.uid,
      email: check.session.email || '',
      emailVerified: true,
      phoneNumber: check.session.phoneNumber || undefined,
      signInProvider: check.session.provider || 'password',
      authTime: Math.floor((check.session.verifiedAtMs || Date.now()) / 1000),
      aud: '',
      iss: '',
      isMainAdmin: false,
      idToken: '',
    },
  };
}

export async function authenticateVerifiedCustomerSession(
  req: Request,
  service?: CustomerVerificationService
): Promise<
  | {
      ok: true;
      caller: VerifiedFirebaseUser;
      verifiedSession: CustomerVerifiedSessionPayload;
    }
  | {
      ok: false;
      status: 401 | 403 | 503;
      code: string;
      details: string;
    }
> {
  const base = await authenticateCustomerBearerOrCookie(req, service);
  if ('status' in base) {
    return base;
  }
  const caller = base.caller;

  if (caller.isMainAdmin || (caller.email && isMainAdminEmail(caller.email))) {
    const now = Date.now();
    return {
      ok: true,
      caller,
      verifiedSession: {
        v: 1,
        uid: caller.uid,
        email: caller.email || '',
        phoneNumber: null,
        channel: 'email',
        provider: 'password',
        verifiedAtMs: now,
        expiresAtMs: now + CUSTOMER_VERIFIED_SESSION_TTL_MS,
        nonce: 'admin_bearer_verified',
      },
    };
  }

  const deleted = await isCustomerAccountDeletedInFirestore(caller.uid, caller.idToken);
  if (deleted) {
    return {
      ok: false,
      status: 403,
      code: 'ACCOUNT_DELETED',
      details: 'This account has been permanently deactivated. Register a new account to continue shopping.',
    };
  }

  let svc: CustomerVerificationService;
  try {
    svc = service || getDefaultCustomerVerificationService();
  } catch {
    return {
      ok: false,
      status: 503,
      code: 'SECURITY_CONFIG_ERROR',
      details: 'Customer session verification is not configured on this server.',
    };
  }

  const token = extractCustomerSessionTokenFromRequest(req);
  const check = svc.verifyCustomerSessionToken(token, caller.uid);
  if (check.ok === false) {
    return {
      ok: false,
      status: 403,
      code: check.code,
      details: check.error,
    };
  }

  const persistedCheck = await svc.validatePersistedSession(check.session);
  if (persistedCheck.ok === false) {
    return {
      ok: false,
      status: 403,
      code: persistedCheck.code,
      details: persistedCheck.error,
    };
  }

  return {
    ok: true,
    caller,
    verifiedSession: check.session,
  };
}

export function evaluateFirebaseSecondFactorProof(params: {
  caller: VerifiedFirebaseUser;
  challenge: CustomerVerificationChallenge;
  channel: CustomerVerificationChannel;
  nowSec?: number;
}): boolean {
  const { caller, challenge, channel } = params;
  if (channel === 'phone') {
    if (!caller.phoneNumber) return false;
    if (challenge.flowType === 'google' || challenge.flowType === 'existing' || challenge.flowType === 'login') {
      return (
        caller.authTime >= challenge.issuedAtSec - 5 ||
        caller.signInProvider === 'phone' ||
        Boolean(caller.phoneNumber && caller.authTime >= challenge.baselineAuthTimeSec)
      );
    }
    return true;
  }

  if (!caller.emailVerified || !caller.email) return false;
  if (challenge.flowType === 'google' || challenge.flowType === 'existing' || challenge.flowType === 'login') {
    return (
      caller.signInProvider === 'emailLink' ||
      caller.authTime >= challenge.issuedAtSec - 2
    );
  }
  return caller.emailVerified === true;
}

function handleCustomerPersistenceRouteError(
  res: Response,
  err: unknown
): void {
  console.error('[CustomerPersistenceRouteError]', err);
  if (err instanceof CustomerPersistenceError) {
    res.status(err.status).json({
      ok: false,
      verified: false,
      code: err.code,
      error: err.publicMessage,
    });
    return;
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('SECURITY_CONFIG_ERROR')) {
    res.status(503).json({
      ok: false,
      verified: false,
      code: 'SECURITY_CONFIG_ERROR',
      error: 'Customer verification is not configured on this server.',
    });
    return;
  }
  res.status(503).json({
    ok: false,
    verified: false,
    code: 'PERSISTENCE_UNAVAILABLE',
    error: 'Verification service is temporarily unavailable. Please try again shortly.',
  });
}

export async function executeStartCustomerVerificationChallenge(
  req: Request,
  res: Response,
  service?: CustomerVerificationService
): Promise<void> {
  const base = await authenticateFirebaseBearer(req);
  if ('status' in base) {
    res.status(base.status).json({ ok: false, code: base.code, error: base.details });
    return;
  }
  const caller = base.caller;

  const deleted = await isCustomerAccountDeletedInFirestore(caller.uid, caller.idToken);
  if (deleted) {
    res.status(403).json({
      ok: false,
      code: 'ACCOUNT_DELETED',
      error: 'This account has been deactivated. Register a new account to continue.',
    });
    return;
  }

  const body = (req.body || {}) as {
    flowId?: string;
    flowType?: CustomerAuthFlowType;
    channel?: CustomerVerificationChannel;
  };
  const channel: CustomerVerificationChannel = body.channel === 'phone' ? 'phone' : 'email';
  const flowType: CustomerAuthFlowType =
    body.flowType === 'signup' ||
    body.flowType === 'google' ||
    body.flowType === 'existing'
      ? body.flowType
      : 'login';

  try {
    const svc = service || getDefaultCustomerVerificationService();
    const result = await svc.startChallenge({
      caller,
      flowId: typeof body.flowId === 'string' ? body.flowId : '',
      flowType,
      channel,
      clientIp: extractClientIp(req),
    });

    if (result.ok === false) {
      res.status(result.status).json({
        ok: false,
        code: result.code,
        error: result.error,
        lockedUntilMs: result.lockedUntilMs,
        remainingSeconds: result.remainingSeconds,
      });
      return;
    }

    res.json({
      ok: true,
      challengeId: result.challengeId,
      channel: result.channel,
      flowId: result.flowId,
      issuedAtMs: result.issuedAtMs,
      expiresAtMs: result.expiresAtMs,
      ttlSeconds: result.ttlSeconds,
      sendsUsed: result.sendsUsed,
      sendsRemaining: result.sendsRemaining,
      maxSends: result.maxSends,
    });
  } catch (err) {
    handleCustomerPersistenceRouteError(res, err);
  }
}

export function handleStartCustomerVerificationChallenge(
  req: Request,
  res: Response
): Promise<void> {
  return executeStartCustomerVerificationChallenge(req, res);
}

export async function handleVerifyCustomerChallenge(
  req: Request,
  res: Response
): Promise<void> {
  const base = await authenticateFirebaseBearer(req);
  if ('status' in base) {
    res.status(base.status).json({ ok: false, code: base.code, error: base.details });
    return;
  }
  const caller = base.caller;

  const deleted = await isCustomerAccountDeletedInFirestore(caller.uid, caller.idToken);
  if (deleted) {
    res.status(403).json({
      ok: false,
      code: 'ACCOUNT_DELETED',
      error: 'This account has been deactivated. Register a new account to continue.',
    });
    return;
  }

  const body = (req.body || {}) as {
    challengeId?: string;
    channel?: CustomerVerificationChannel;
    reportFailure?: boolean;
  };

  try {
    const svc = getDefaultCustomerVerificationService();

    if (body.reportFailure === true) {
      const failRes = await svc.recordFailedVerificationAttempt({
        caller,
        challengeId: typeof body.challengeId === 'string' ? body.challengeId : undefined,
      });
      if (failRes.code === 'CUSTOMER_LOCKED_OUT') {
        void defaultSecurityMonitoring.raiseAlert({
          triggerType: 'account_compromise_suspected',
          severity: 'high',
          actorUid: caller.uid,
          actorEmail: caller.email,
          targetPath: 'customer/auth/challenge',
          clientIp: extractClientIp(req),
          summary: `Customer account locked out after repeated invalid second-factor verification attempts.`,
        });
      }
      res.status(failRes.status).json({
        ok: false,
        verified: false,
        code: failRes.code,
        error: failRes.error,
        attemptsRemaining: failRes.attemptsRemaining,
        lockedUntilMs: failRes.lockedUntilMs,
      });
      return;
    }

    const challengeId = typeof body.challengeId === 'string' ? body.challengeId.trim() : '';
    const existingChallenge = await svc.getChallenge(challengeId);
    const channel: CustomerVerificationChannel =
      existingChallenge?.channel || (body.channel === 'phone' ? 'phone' : 'email');

    const proofValid = Boolean(
      existingChallenge &&
        evaluateFirebaseSecondFactorProof({
          caller,
          challenge: existingChallenge,
          channel,
        })
    );

    const outcome = await svc.verifyChallenge({
      caller,
      challengeId,
      proofValid,
    });

    if (outcome.ok === false) {
      if (outcome.code === 'CUSTOMER_LOCKED_OUT' || outcome.code === 'CHALLENGE_REPLAY_REJECTED') {
        void defaultSecurityMonitoring.raiseAlert({
          triggerType:
            outcome.code === 'CUSTOMER_LOCKED_OUT'
              ? 'auth_failure_burst'
              : 'account_compromise_suspected',
          severity: 'high',
          actorUid: caller.uid,
          actorEmail: caller.email,
          targetPath: 'customer/auth/challenge/verify',
          clientIp: extractClientIp(req),
          summary: `Customer verification alert (${outcome.code}) for UID ${caller.uid}.`,
        });
      }
      res.status(outcome.status).json({
        ok: false,
        verified: false,
        code: outcome.code,
        error: outcome.error,
        attemptsRemaining: outcome.attemptsRemaining,
        lockedUntilMs: outcome.lockedUntilMs,
      });
      return;
    }

    setCustomerSessionCookie(req, res, outcome.sessionToken);
    res.json({
      ok: true,
      verified: true,
      uid: outcome.session.uid,
      channel: outcome.session.channel,
      verifiedAtMs: outcome.session.verifiedAtMs,
      expiresAtMs: outcome.session.expiresAtMs,
      ttlDays: 7,
    });
  } catch (err) {
    handleCustomerPersistenceRouteError(res, err);
  }
}

export async function handleGetCustomerVerificationSession(
  req: Request,
  res: Response
): Promise<void> {
  const base = await authenticateCustomerBearerOrCookie(req);
  if ('status' in base) {
    if (base.status === 401) {
      clearCustomerSessionCookie(req, res);
    }
    res.status(base.status).json({ verified: false, code: base.code, error: base.details });
    return;
  }
  const caller = base.caller;

  const deleted = await isCustomerAccountDeletedInFirestore(caller.uid, caller.idToken);
  if (deleted) {
    clearCustomerSessionCookie(req, res);
    res.status(403).json({
      verified: false,
      code: 'ACCOUNT_DELETED',
      error: 'This account has been deactivated.',
    });
    return;
  }

  if (caller.isMainAdmin || (caller.email && isMainAdminEmail(caller.email))) {
    clearCustomerSessionCookie(req, res);
    res.json({
      verified: false,
      isAdmin: true,
      code: 'ADMIN_SEPARATE_LOGIN',
      locked: false,
      lockedUntilMs: 0,
      remainingSeconds: 0,
    });
    return;
  }

  try {
    const svc = getDefaultCustomerVerificationService();
    if (svc.isAdminCaller(caller)) {
      clearCustomerSessionCookie(req, res);
      res.json({
        verified: false,
        isAdmin: true,
        code: 'ADMIN_SEPARATE_LOGIN',
        locked: false,
        lockedUntilMs: 0,
        remainingSeconds: 0,
      });
      return;
    }
    const lockByUid = await svc.getLockoutStatus(caller.uid);
    const lockByEmail = caller.email ? await svc.checkPasswordLockout(caller.email) : null;
    const lock = lockByUid.locked ? lockByUid : (lockByEmail?.locked ? lockByEmail : lockByUid);
    if (lock.locked) {
      clearCustomerSessionCookie(req, res);
      res.json({
        verified: false,
        code: 'CUSTOMER_LOCKED_OUT',
        locked: true,
        lockedUntilMs: lock.lockedUntilMs,
        remainingSeconds: Math.max(1, Math.ceil(lock.remainingMs / 1000)),
      });
      return;
    }

    const token = extractCustomerSessionTokenFromRequest(req);
    const sessionCheck = svc.verifyCustomerSessionToken(token, caller.uid);

    if (sessionCheck.ok === false) {
      res.json({
        verified: false,
        code: sessionCheck.code,
        locked: false,
        lockedUntilMs: 0,
        remainingSeconds: 0,
      });
      return;
    }

    const persistedCheck = await svc.validatePersistedSession(sessionCheck.session);
    if (persistedCheck.ok === false) {
      clearCustomerSessionCookie(req, res);
      res.json({
        verified: false,
        code: persistedCheck.code,
        locked: false,
        lockedUntilMs: 0,
        remainingSeconds: 0,
      });
      return;
    }

    res.json({
      verified: true,
      uid: sessionCheck.session.uid,
      email: sessionCheck.session.email || caller.email || '',
      phoneNumber: sessionCheck.session.phoneNumber || caller.phoneNumber || null,
      channel: sessionCheck.session.channel,
      provider: sessionCheck.session.provider || 'password',
      verifiedAtMs: sessionCheck.session.verifiedAtMs,
      expiresAtMs: sessionCheck.session.expiresAtMs,
      locked: false,
    });
  } catch (err) {
    handleCustomerPersistenceRouteError(res, err);
  }
}

export async function handleCustomerVerificationLogout(req: Request, res: Response): Promise<void> {
  try {
    const token = extractCustomerSessionTokenFromRequest(req);
    const svc = getDefaultCustomerVerificationService();
    const decoded = svc.decodeSessionTokenUnchecked(token);
    if (decoded?.sessionId) {
      await svc.revokeCustomerSession(decoded.sessionId, decoded.uid);
    }
    if (decoded?.uid) {
      await recordCustomerActivity({
        uid: decoded.uid,
        email: decoded.email || undefined,
        eventType: 'logout',
        method: 'session',
        summary: 'Customer logged out of current session.',
        req,
      });
    }
  } catch {
    // Always clear cookie even if revocation store fails
  }
  clearCustomerSessionCookie(req, res);
  res.json({ ok: true, verified: false });
}

export const handleCustomerLogout = handleCustomerVerificationLogout;
export const handleCustomerGetSession = handleGetCustomerVerificationSession;

export async function handleCustomerCheckPasswordLockout(
  req: Request,
  res: Response
): Promise<void> {
  const body = (req.body || {}) as { email?: string; uid?: string };
  const target = String(body.email || body.uid || '').trim();
  if (!target) {
    res.json({ ok: true, locked: false, remainingSeconds: 0 });
    return;
  }

  try {
    const svc = getDefaultCustomerVerificationService();
    const result = await svc.checkPasswordLockout(target);
    res.json({
      ok: true,
      locked: result.locked,
      remainingSeconds: result.remainingSeconds,
      lockedUntilMs: result.lockedUntilMs,
      lockoutCount: result.lockoutCount,
      error: result.error,
    });
  } catch (err) {
    handleCustomerPersistenceRouteError(res, err);
  }
}

export async function handleCustomerRecordPasswordFailure(
  req: Request,
  res: Response
): Promise<void> {
  const body = (req.body || {}) as {
    email?: string;
    uid?: string;
    captchaToken?: string;
  };
  const target = String(body.email || body.uid || '').trim();
  if (!target) {
    res.status(400).json({ ok: false, error: 'Email or identifier is required.' });
    return;
  }

  const clientIp = extractClientIp(req);
  try {
    const svc = getDefaultCustomerVerificationService();
    const outcome = await svc.recordFailedPasswordAttempt({
      identifier: target,
      email: body.email,
      clientIp,
    });

    if (outcome.locked) {
      void defaultSecurityMonitoring.raiseAlert({
        triggerType: 'auth_failure_burst',
        severity: 'high',
        actorEmail: body.email,
        targetPath: 'customer/auth/password/record-failure',
        clientIp,
        summary: `Customer account locked out after consecutive failed password attempts for ${body.email || target}.`,
      });
    }

    res.status(outcome.status).json({
      ok: false,
      code: outcome.code,
      error: outcome.error,
      attemptsRemaining: outcome.attemptsRemaining,
      locked: outcome.locked,
      remainingSeconds: outcome.remainingSeconds || 0,
      lockedUntilMs: outcome.lockedUntilMs || 0,
      lockoutDurationMs: outcome.lockoutDurationMs || 0,
    });
  } catch (err) {
    handleCustomerPersistenceRouteError(res, err);
  }
}

export async function handleCustomerResetLockout(
  req: Request,
  res: Response
): Promise<void> {
  const adminAuth = await authenticateProductAdmin(req);
  if ('status' in adminAuth) {
    res.status(adminAuth.status).json({
      ok: false,
      code: adminAuth.code,
      error: adminAuth.details,
    });
    return;
  }

  const body = (req.body || {}) as { email?: string; uid?: string };
  const target = String(body.email || body.uid || '').trim();
  if (!target) {
    res.status(400).json({ ok: false, error: 'Target email or identifier is required.' });
    return;
  }

  try {
    const svc = getDefaultCustomerVerificationService();
    await svc.resetPasswordLockout(target, body.email);
    res.json({ ok: true, reset: true });
  } catch (err) {
    handleCustomerPersistenceRouteError(res, err);
  }
}

export async function handleCustomerEstablishSession(
  req: Request,
  res: Response
): Promise<void> {
  const base = await authenticateFirebaseBearer(req);
  if ('status' in base) {
    res.status(base.status).json({ ok: false, code: base.code, error: base.details });
    return;
  }
  const caller = base.caller;

  // 1. Deleted account check
  const deleted = await isCustomerAccountDeletedInFirestore(caller.uid, caller.idToken);
  if (deleted) {
    clearCustomerSessionCookie(req, res);
    res.status(403).json({
      ok: false,
      code: 'ACCOUNT_DELETED',
      error: 'This account has been deactivated.',
    });
    return;
  }

  // 2. Admin account enforcement: Admins use dedicated Admin auth and NEVER establish customer sessions
  if (caller.isMainAdmin || (caller.email && isMainAdminEmail(caller.email))) {
    clearCustomerSessionCookie(req, res);
    res.status(403).json({
      ok: false,
      verified: false,
      isAdmin: true,
      code: 'ADMIN_SEPARATE_LOGIN',
      uid: caller.uid,
      email: caller.email,
      error: 'Administrator accounts use the dedicated Admin Sign-In flow and cannot establish a customer session.',
    });
    return;
  }

  try {
    const svc = getDefaultCustomerVerificationService();
    if (svc.isAdminCaller(caller)) {
      clearCustomerSessionCookie(req, res);
      res.status(403).json({
        ok: false,
        verified: false,
        isAdmin: true,
        code: 'ADMIN_SEPARATE_LOGIN',
        uid: caller.uid,
        email: caller.email,
        error: 'Administrator accounts use the dedicated Admin Sign-In flow and cannot establish a customer session.',
      });
      return;
    }

    // 3. Lockout check across both UID and Email so active lockouts cannot be bypassed
    const lockByUid = await svc.checkPasswordLockout(caller.uid);
    const lockByEmail = caller.email ? await svc.checkPasswordLockout(caller.email) : null;
    const lock = lockByUid.locked ? lockByUid : (lockByEmail?.locked ? lockByEmail : lockByUid);
    if (lock.locked) {
      clearCustomerSessionCookie(req, res);
      res.status(423).json({
        ok: false,
        verified: false,
        code: 'CUSTOMER_LOCKED_OUT',
        error: lock.error || 'Your account is temporarily locked. Please try again later.',
        locked: true,
        remainingSeconds: lock.remainingSeconds,
        lockedUntilMs: lock.lockedUntilMs,
      });
      return;
    }

    // 4. Customer Email + Password & Google Sign-In do NOT require email verification
    const isGoogle = caller.signInProvider === 'google.com';

    // 5. Successful login resets consecutive failed password attempts in Firestore
    await svc.recordSuccessfulPasswordLogin({
      identifier: caller.uid,
      email: caller.email,
      uid: caller.uid,
    });

    // 6. Issue persistent session token + Firestore session registry & Set-Cookie (session fixation defense: new sessionId)
    const now = Date.now();
    const sessionEpoch = await svc.getSessionEpoch(caller.uid);
    const sessionId = `csess_${crypto.randomBytes(16).toString('hex')}`;
    const expiresAtMs = now + CUSTOMER_PERSISTENT_SESSION_TTL_MS;
    const provider = isGoogle ? 'google' : 'password';

    const token = svc.createCustomerSessionToken({
      uid: caller.uid,
      email: caller.email,
      phoneNumber: caller.phoneNumber || null,
      provider,
      sessionId,
      sessionEpoch,
      ttlMs: CUSTOMER_PERSISTENT_SESSION_TTL_MS,
    });
    await svc.registerCustomerSession({
      sessionId,
      uid: caller.uid,
      email: caller.email,
      phoneNumber: caller.phoneNumber || null,
      provider,
      sessionEpoch,
      expiresAtMs,
      ipAddress: extractClientIp(req),
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '',
    });
    setCustomerSessionCookie(req, res, token, CUSTOMER_PERSISTENT_SESSION_TTL_MS);

    // 7. Customer activity log (retained indefinitely; routine login does not trigger Admin security alerts)
    await recordCustomerActivity({
      uid: caller.uid,
      email: caller.email || undefined,
      phoneNumber: caller.phoneNumber || undefined,
      eventType: isGoogle ? 'google_login' : 'login_success',
      method: isGoogle ? 'google' : 'email',
      summary: `Customer signed in via ${isGoogle ? 'Google' : 'Email + Password'}.`,
      req,
      metadata: { sessionId },
    });

    res.json({
      ok: true,
      verified: true,
      uid: caller.uid,
      email: caller.email,
      provider,
      verifiedAtMs: now,
      expiresAtMs,
      persistent: true,
    });
  } catch (err) {
    handleCustomerPersistenceRouteError(res, err);
  }
}
