import crypto from 'crypto';
import type { Request, Response } from 'express';
import { getAdminFirebaseServices } from './firebaseAdmin.js';
import { extractClientIp } from './securityMiddleware.js';

export type CustomerActivityEventType =
  | 'signup'
  | 'login_success'
  | 'login_failed'
  | 'google_login'
  | 'password_reset_requested'
  | 'password_reset'
  | 'profile_updated'
  | 'order_created'
  | 'order_updated'
  | 'order_cancelled'
  | 'logout'
  | 'logout_all'
  | 'account_locked'
  | 'lockout_cleared'
  | 'suspicious_event';

export interface CustomerActivityLogEntry {
  logId: string;
  uid: string;
  email?: string;
  phoneMasked?: string;
  eventType: CustomerActivityEventType;
  method?: 'google' | 'email' | 'phone' | 'session' | 'system';
  summary: string;
  ipAddress: string;
  userAgent: string;
  orderNumber?: string;
  metadata?: Record<string, string | number | boolean>;
  createdAtMs: number;
  createdAtIso: string;
  immutable: true;
  retainedIndefinitely: true;
}

export interface CustomerActivityLogStore {
  append(entry: CustomerActivityLogEntry): Promise<void>;
  listForUid(uid: string, limit: number): Promise<CustomerActivityLogEntry[]>;
  listAll(limit: number): Promise<CustomerActivityLogEntry[]>;
}

const MEMORY_ACTIVITY_LOGS: CustomerActivityLogEntry[] = [];
const MAX_MEMORY_LOGS = 2000;

export function maskPhoneForLog(phone: string | null | undefined): string {
  const clean = typeof phone === 'string' ? phone.trim() : '';
  if (!clean) return '';
  if (clean.length <= 4) return '****';
  return `${clean.slice(0, 3)}****${clean.slice(-3)}`;
}

class FirestoreAndMemoryCustomerActivityStore implements CustomerActivityLogStore {
  async append(entry: CustomerActivityLogEntry): Promise<void> {
    MEMORY_ACTIVITY_LOGS.unshift(entry);
    if (MEMORY_ACTIVITY_LOGS.length > MAX_MEMORY_LOGS) {
      MEMORY_ACTIVITY_LOGS.length = MAX_MEMORY_LOGS;
    }

    if (process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV === 'test') {
      return;
    }

    const services = getAdminFirebaseServices();
    if (!services.ok) return;

    try {
      await services.firestore
        .collection('customerActivityLogs')
        .doc(entry.logId)
        .create(entry);
    } catch (err) {
      console.warn(
        '[customerActivityLog] Failed to persist customer activity log:',
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  async listForUid(uid: string, limit: number): Promise<CustomerActivityLogEntry[]> {
    const safeLimit = Math.min(200, Math.max(1, limit));
    if (!process.env.NODE_TEST_CONTEXT && process.env.NODE_ENV !== 'test') {
      const services = getAdminFirebaseServices();
      if (services.ok) {
        try {
          const snap = await services.firestore
            .collection('customerActivityLogs')
            .where('uid', '==', uid)
            .orderBy('createdAtMs', 'desc')
            .limit(safeLimit)
            .get();
          return snap.docs.map((doc) => doc.data() as CustomerActivityLogEntry);
        } catch {
          // Fallback if composite index is still building: query by uid then sort in memory
          try {
            const snap = await services.firestore
              .collection('customerActivityLogs')
              .where('uid', '==', uid)
              .limit(safeLimit)
              .get();
            return snap.docs
              .map((doc) => doc.data() as CustomerActivityLogEntry)
              .sort((a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0));
          } catch {
            // Fall through to memory cache
          }
        }
      }
    }
    return MEMORY_ACTIVITY_LOGS.filter((item) => item.uid === uid).slice(0, safeLimit);
  }

  async listAll(limit: number): Promise<CustomerActivityLogEntry[]> {
    const safeLimit = Math.min(500, Math.max(1, limit));
    if (!process.env.NODE_TEST_CONTEXT && process.env.NODE_ENV !== 'test') {
      const services = getAdminFirebaseServices();
      if (services.ok) {
        try {
          const snap = await services.firestore
            .collection('customerActivityLogs')
            .orderBy('createdAtMs', 'desc')
            .limit(safeLimit)
            .get();
          return snap.docs.map((doc) => doc.data() as CustomerActivityLogEntry);
        } catch {
          // Fall through to memory cache
        }
      }
    }
    return MEMORY_ACTIVITY_LOGS.slice(0, safeLimit);
  }
}

export const defaultCustomerActivityStore = new FirestoreAndMemoryCustomerActivityStore();

export async function recordCustomerActivity(params: {
  uid: string;
  email?: string;
  phoneNumber?: string;
  eventType: CustomerActivityEventType;
  method?: 'google' | 'email' | 'phone' | 'session' | 'system';
  summary: string;
  req?: Request;
  ipAddress?: string;
  userAgent?: string;
  orderNumber?: string;
  metadata?: Record<string, string | number | boolean>;
  store?: CustomerActivityLogStore;
  nowMs?: number;
}): Promise<CustomerActivityLogEntry> {
  const nowMs = params.nowMs ?? Date.now();
  const safeUid = String(params.uid || 'anonymous').trim().slice(0, 128) || 'anonymous';
  const ipAddress =
    params.ipAddress || (params.req ? extractClientIp(params.req) : 'unknown');
  const rawUa =
    params.userAgent ||
    (params.req && typeof params.req.headers['user-agent'] === 'string'
      ? params.req.headers['user-agent']
      : '');
  const safeMetadata: Record<string, string | number | boolean> = {};
  if (params.metadata && typeof params.metadata === 'object') {
    for (const [key, val] of Object.entries(params.metadata)) {
      if (
        typeof val === 'string' ||
        typeof val === 'number' ||
        typeof val === 'boolean'
      ) {
        safeMetadata[key.slice(0, 48)] =
          typeof val === 'string' ? val.slice(0, 160) : val;
      }
    }
  }

  const entry: CustomerActivityLogEntry = {
    logId: `cal_${nowMs}_${crypto.randomBytes(6).toString('hex')}`,
    uid: safeUid,
    ...(params.email ? { email: String(params.email).trim().toLowerCase().slice(0, 160) } : {}),
    ...(params.phoneNumber ? { phoneMasked: maskPhoneForLog(params.phoneNumber) } : {}),
    eventType: params.eventType,
    method: params.method || 'system',
    summary: String(params.summary || params.eventType).slice(0, 300),
    ipAddress: String(ipAddress || 'unknown').slice(0, 96),
    userAgent: String(rawUa || '').slice(0, 200),
    ...(params.orderNumber ? { orderNumber: String(params.orderNumber).slice(0, 64) } : {}),
    ...(Object.keys(safeMetadata).length > 0 ? { metadata: safeMetadata } : {}),
    createdAtMs: nowMs,
    createdAtIso: new Date(nowMs).toISOString(),
    immutable: true,
    retainedIndefinitely: true,
  };

  const store = params.store || defaultCustomerActivityStore;
  await store.append(entry);
  return entry;
}

export function createInMemoryCustomerActivityStore(): CustomerActivityLogStore {
  const entries: CustomerActivityLogEntry[] = [];
  return {
    async append(entry: CustomerActivityLogEntry): Promise<void> {
      entries.unshift(entry);
      if (entries.length > MAX_MEMORY_LOGS) {
        entries.length = MAX_MEMORY_LOGS;
      }
    },
    async listForUid(uid: string, limit: number): Promise<CustomerActivityLogEntry[]> {
      const safeLimit = Math.min(200, Math.max(1, limit));
      return entries.filter((item) => item.uid === uid).slice(0, safeLimit);
    },
    async listAll(limit: number): Promise<CustomerActivityLogEntry[]> {
      const safeLimit = Math.min(500, Math.max(1, limit));
      return entries.slice(0, safeLimit);
    },
  };
}

export function getInMemoryCustomerActivityLogsSnapshot(): CustomerActivityLogEntry[] {
  return [...MEMORY_ACTIVITY_LOGS];
}

export function clearInMemoryCustomerActivityLogsForTests(): void {
  MEMORY_ACTIVITY_LOGS.length = 0;
}

export async function handleListCustomerActivityForSelf(
  uid: string,
  req: Request,
  res: Response,
  store?: CustomerActivityLogStore
): Promise<void> {
  const limitRaw = Number(req.query?.limit || 50);
  const limit = Number.isFinite(limitRaw) ? Math.min(200, Math.max(1, limitRaw)) : 50;
  const activeStore = store || defaultCustomerActivityStore;
  const logs = await activeStore.listForUid(uid, limit);
  res.json({ ok: true, logs });
}

export async function handleAdminListCustomerActivityLogs(
  req: Request,
  res: Response,
  store?: CustomerActivityLogStore
): Promise<void> {
  const uidFilter = typeof req.query?.uid === 'string' ? req.query.uid.trim() : '';
  const limitRaw = Number(req.query?.limit || 100);
  const limit = Number.isFinite(limitRaw) ? Math.min(500, Math.max(1, limitRaw)) : 100;
  const activeStore = store || defaultCustomerActivityStore;
  const logs = uidFilter
    ? await activeStore.listForUid(uidFilter, limit)
    : await activeStore.listAll(limit);
  res.json({ ok: true, logs });
}
