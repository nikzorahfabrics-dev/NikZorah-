import type { User } from 'firebase/auth';
import { apiFetch } from './apiClient';

export type ClientAdminAuditAction =
  | 'admin_login'
  | 'admin_logout'
  | 'order_view'
  | 'order_status_update'
  | 'customer_view'
  | 'settings_update'
  | 'coupon_change'
  | 'category_delete'
  | 'expense_delete'
  | 'policy_delete'
  | 'backup_export'
  | 'backup_restore';

export async function sendAdminAuditEvent(
  firebaseUser: User | null | undefined,
  payload: {
    action: ClientAdminAuditAction;
    targetPath?: string;
    targetEmail?: string;
    summary?: string;
    result?: 'success' | 'failure' | 'blocked';
  }
): Promise<void> {
  try {
    const token = firebaseUser && typeof firebaseUser.getIdToken === 'function'
      ? await firebaseUser.getIdToken().catch(() => '')
      : '';
    await apiFetch('/api/admin/audit/event', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      credentials: 'same-origin',
      body: JSON.stringify(payload),
    });
  } catch {
    // Non-blocking audit telemetry
  }
}

export async function reportFailedAdminLoginAttempt(
  attemptedEmail: string,
  reason: string
): Promise<void> {
  if (!attemptedEmail.trim()) return;
  try {
    await apiFetch('/api/admin/audit/failed-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        attemptedEmail: attemptedEmail.trim().toLowerCase(),
        reason: reason.slice(0, 160),
      }),
    });
  } catch {
    // Non-blocking security signal
  }
}

export async function checkServerAdminRecentReauth(
  firebaseUser: User | null | undefined,
  forceRefreshToken = true
): Promise<{ reauthenticated: boolean; error?: string }> {
  try {
    const token = firebaseUser && typeof firebaseUser.getIdToken === 'function'
      ? await firebaseUser.getIdToken(forceRefreshToken).catch(() => '')
      : '';
    const resp = await apiFetch('/api/admin/reauth-check', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      credentials: 'same-origin',
      body: JSON.stringify({}),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      reauthenticated?: boolean;
      error?: string;
    };
    return {
      reauthenticated: resp.ok && data.reauthenticated === true,
      error: data.error,
    };
  } catch {
    return { reauthenticated: false, error: 'Unable to verify Admin reauthentication status.' };
  }
}
