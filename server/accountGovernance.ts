import crypto from 'crypto';
import type { Request, Response } from 'express';
import {
  ADMIN_REAUTH_MAX_AGE_SEC,
  isMainAdminEmail,
} from '../shared/businessPolicy.js';
import {
  firebaseConfig,
  fromFirestoreValue,
  toFirestoreValue,
  verifyProductAdminCaller,
  verifyRecentAdminReauth,
  type VerifiedFirebaseUser,
} from './aiProductAssistant.js';
import {
  recordServerAdminAudit,
  sanitizeAuditSummary,
} from './adminAuditService.js';
import {
  authenticateVerifiedCustomerSession,
  clearCustomerSessionCookie,
} from './customerAuthSecurity.js';
import { defaultSecurityMonitoring } from './securityMonitoring.js';
import { extractClientIp } from './securityMiddleware.js';

function getFirestoreBaseUrl(): string {
  const projectId = firebaseConfig.projectId;
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(dbId)}`;
}

function getDocName(collectionName: string, docId: string): string {
  const projectId = firebaseConfig.projectId;
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  return `projects/${projectId}/databases/${dbId}/documents/${collectionName}/${docId}`;
}

function generateId(prefix: string): string {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(5).toString('hex')}`;
}

function parseFirestoreDoc(docJson: {
  name?: string;
  fields?: Record<string, unknown>;
}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (docJson.name) {
    out.id = docJson.name.split('/').pop() || '';
  }
  for (const [k, v] of Object.entries(docJson.fields || {})) {
    out[k] = fromFirestoreValue(v);
  }
  return out;
}

export interface AccountDeletionExecutionCheck {
  ok: true;
}

export function validateDeletionExecutionAuthAndState(params: {
  caller: VerifiedFirebaseUser;
  requestDoc: Record<string, unknown> | null;
  nowSec?: number;
}):
  | AccountDeletionExecutionCheck
  | {
      ok: false;
      status: 403 | 404 | 409;
      code: string;
      error: string;
    } {
  const { caller, requestDoc } = params;
  // Strictly Main Admin ONLY
  if (caller.isMainAdmin !== true || !isMainAdminEmail(caller.email)) {
    return {
      ok: false,
      status: 403,
      code: 'MAIN_ADMIN_ONLY',
      error: 'Only the Main Admin can execute permanent customer account deletions.',
    };
  }

  const reauth = verifyRecentAdminReauth(caller, ADMIN_REAUTH_MAX_AGE_SEC, params.nowSec);
  if (reauth.ok === false) {
    return {
      ok: false,
      status: 403,
      code: reauth.code,
      error: reauth.error,
    };
  }

  if (!requestDoc) {
    return {
      ok: false,
      status: 404,
      code: 'DELETION_REQUEST_NOT_FOUND',
      error: 'Account deletion request not found.',
    };
  }

  if (requestDoc.status !== 'approved') {
    return {
      ok: false,
      status: 409,
      code: 'DELETION_NOT_APPROVED',
      error: 'Deletion request must be approved before the Main Admin can execute it.',
    };
  }

  return { ok: true };
}

/**
 * Pure de-identification helper showing exactly how historical orders retain
 * financial integrity for accounting while stripping deleted customer PII
 * and never transferring ownership to any future account.
 */
export function buildDeidentifiedHistoricalOrderPatch(
  existingOrder: Record<string, unknown>
): Record<string, unknown> {
  return {
    customerName: 'Deleted Customer',
    phone: 'Redacted',
    email: '',
    address: 'Redacted for deleted account',
    postalCode: '',
    deliveryInstructions: '',
    // Explicitly preserve accounting & fulfillment integrity fields without altering userId linkage
    city: String(existingOrder.city || 'Redacted').slice(0, 80),
  };
}

/**
 * Sanitizes customer records for Admin export: omits tokens, OTP fields, raw credentials,
 * and filters deleted PII cleanly.
 */
export function sanitizeCustomerRecordForExport(
  userDoc: Record<string, unknown>
): Record<string, unknown> {
  const isDeleted = userDoc.accountStatus === 'deleted';
  return {
    uid: String(userDoc.id || userDoc.uid || ''),
    displayName: isDeleted ? 'Deleted Customer' : String(userDoc.displayName || ''),
    accountType: String(userDoc.accountType || 'customer'),
    approvalStatus: String(userDoc.approvalStatus || 'approved'),
    accountStatus: String(userDoc.accountStatus || 'active'),
    vipTier: String(userDoc.vipTier || 'Standard'),
    loyaltyPoints: Number(userDoc.loyaltyPoints || 0),
    referralCode: String(userDoc.referralCode || ''),
    createdAt: typeof userDoc.createdAt === 'string' ? userDoc.createdAt : '',
  };
}

async function queryUserDocsByField(
  collectionName: string,
  fieldPath: string,
  value: string,
  idToken: string,
  limit = 100
): Promise<Array<Record<string, unknown>>> {
  if (!firebaseConfig.projectId) return [];
  const resp = await fetch(`${getFirestoreBaseUrl()}/documents:runQuery`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: collectionName }],
        where: {
          fieldFilter: {
            field: { fieldPath },
            op: 'EQUAL',
            value: { stringValue: value },
          },
        },
        limit,
      },
    }),
  });
  if (!resp.ok) return [];
  const rows = (await resp.json()) as Array<{
    document?: { name?: string; fields?: Record<string, unknown> };
  }>;
  return rows.filter((r) => Boolean(r.document)).map((r) => parseFirestoreDoc(r.document!));
}

export async function handleCustomerSubmitDeletionRequest(
  req: Request,
  res: Response
): Promise<void> {
  const auth = await authenticateVerifiedCustomerSession(req);
  if ('status' in auth) {
    res.status(auth.status).json({ ok: false, code: auth.code, error: auth.details });
    return;
  }

  const body = (req.body || {}) as { reason?: string };
  const reason = sanitizeAuditSummary(
    body.reason || 'Customer requested permanent account deletion.',
    480
  );
  if (reason.length < 5) {
    res.status(400).json({
      ok: false,
      code: 'INVALID_REASON',
      error: 'Please enter a short reason for your account deletion request.',
    });
    return;
  }

  const existing = await queryUserDocsByField(
    'accountDeletionRequests',
    'userId',
    auth.caller.uid,
    auth.caller.idToken,
    20
  );
  const activeReq = existing.find(
    (d) => d.status === 'pending' || d.status === 'approved'
  );
  if (activeReq) {
    res.status(409).json({
      ok: false,
      code: 'DELETION_REQUEST_ALREADY_ACTIVE',
      error: `An account deletion request (${String(activeReq.status)}) is already in progress.`,
      request: activeReq,
    });
    return;
  }

  const requestId = generateId('delreq');
  const fields: Record<string, unknown> = {
    userId: toFirestoreValue(auth.caller.uid),
    userEmail: toFirestoreValue(auth.caller.email || ''),
    phone: toFirestoreValue(auth.caller.phoneNumber || ''),
    reason: toFirestoreValue(reason),
    status: toFirestoreValue('pending'),
    historicalOrdersPolicy: toFirestoreValue(
      'Historical financial/order records remain safely retained without PII and will never link to new accounts.'
    ),
  };

  const resp = await fetch(`${getFirestoreBaseUrl()}/documents:commit`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${auth.caller.idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      writes: [
        {
          update: {
            name: getDocName('accountDeletionRequests', requestId),
            fields,
          },
          currentDocument: { exists: false },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        },
      ],
    }),
  });

  if (!resp.ok) {
    res.status(500).json({
      ok: false,
      code: 'DELETION_REQUEST_FAILED',
      error: 'Unable to submit account deletion request right now.',
    });
    return;
  }

  res.status(201).json({
    ok: true,
    requestId,
    status: 'pending',
    message:
      'Account deletion request submitted. An Administrator will review it before the Main Admin completes final execution.',
  });
}

export async function handleCustomerGetDeletionStatus(
  req: Request,
  res: Response
): Promise<void> {
  const auth = await authenticateVerifiedCustomerSession(req);
  if ('status' in auth) {
    res.status(auth.status).json({ ok: false, code: auth.code, error: auth.details });
    return;
  }

  const docs = await queryUserDocsByField(
    'accountDeletionRequests',
    'userId',
    auth.caller.uid,
    auth.caller.idToken,
    10
  );
  const latest = docs.sort((a, b) =>
    String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
  )[0] || null;

  res.json({ ok: true, request: latest });
}

export async function handleAdminListDeletionRequests(
  req: Request,
  res: Response
): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  if (!firebaseConfig.projectId) {
    res.json({ ok: true, requests: [] });
    return;
  }

  const resp = await fetch(
    `${getFirestoreBaseUrl()}/documents/accountDeletionRequests?pageSize=100`,
    { headers: { Authorization: `Bearer ${caller.idToken}` } }
  );
  if (!resp.ok) {
    res.status(resp.status).json({
      ok: false,
      code: 'DELETION_LIST_FAILED',
      error: 'Unable to load account deletion requests.',
    });
    return;
  }
  const data = (await resp.json()) as {
    documents?: Array<{ name?: string; fields?: Record<string, unknown> }>;
  };
  const requests = (data.documents || [])
    .map(parseFirestoreDoc)
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  res.json({
    ok: true,
    isMainAdmin: caller.isMainAdmin === true,
    requests,
  });
}

export async function handleAdminDecideDeletionRequest(
  req: Request,
  res: Response
): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  const requestId = String(req.params.requestId || '').trim();
  if (!/^[a-zA-Z0-9_-]{4,128}$/.test(requestId)) {
    res.status(400).json({ ok: false, code: 'INVALID_REQUEST_ID', error: 'Invalid request ID.' });
    return;
  }

  const body = (req.body || {}) as { decision?: string; note?: string };
  if (body.decision !== 'approved' && body.decision !== 'rejected') {
    res.status(400).json({
      ok: false,
      code: 'INVALID_DECISION',
      error: 'Decision must be "approved" or "rejected".',
    });
    return;
  }
  const decision = body.decision;
  const note = sanitizeAuditSummary(body.note || '', 300);

  const reqResp = await fetch(
    `${getFirestoreBaseUrl()}/documents/accountDeletionRequests/${encodeURIComponent(requestId)}`,
    { headers: { Authorization: `Bearer ${caller.idToken}` } }
  );
  if (!reqResp.ok) {
    res.status(404).json({
      ok: false,
      code: 'DELETION_REQUEST_NOT_FOUND',
      error: 'Account deletion request not found.',
    });
    return;
  }
  const existingDoc = parseFirestoreDoc(
    (await reqResp.json()) as { name?: string; fields?: Record<string, unknown> }
  );
  if (existingDoc.status !== 'pending') {
    res.status(409).json({
      ok: false,
      code: 'REQUEST_ALREADY_DECIDED',
      error: `Request already has status "${String(existingDoc.status)}".`,
    });
    return;
  }

  const fields = {
    status: toFirestoreValue(decision),
    reviewedByUid: toFirestoreValue(caller.uid),
    reviewedByEmail: toFirestoreValue(caller.email),
    reviewNote: toFirestoreValue(note),
  };

  const commitResp = await fetch(`${getFirestoreBaseUrl()}/documents:commit`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${caller.idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      writes: [
        {
          update: {
            name: getDocName('accountDeletionRequests', requestId),
            fields,
          },
          currentDocument: { exists: true },
          updateMask: { fieldPaths: Object.keys(fields) },
          updateTransforms: [
            { fieldPath: 'reviewedAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        },
      ],
    }),
  });

  if (!commitResp.ok) {
    res.status(500).json({
      ok: false,
      code: 'DECISION_WRITE_FAILED',
      error: 'Unable to save deletion decision right now.',
    });
    return;
  }

  void recordServerAdminAudit({
    idToken: caller.idToken,
    action: 'account_deletion_decision',
    caller,
    targetEmail: String(existingDoc.userEmail || ''),
    targetPath: `accountDeletionRequests/${requestId}`,
    summary: `Admin ${caller.email} marked deletion request ${requestId} as ${decision}.`,
    result: 'success',
  });

  res.json({ ok: true, requestId, status: decision });
}

export async function handleMainAdminExecuteDeletionRequest(
  req: Request,
  res: Response
): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  const requestId = String(req.params.requestId || '').trim();
  if (!/^[a-zA-Z0-9_-]{4,128}$/.test(requestId)) {
    res.status(400).json({ ok: false, code: 'INVALID_REQUEST_ID', error: 'Invalid request ID.' });
    return;
  }

  let existingReq: Record<string, unknown> | null = null;
  if (firebaseConfig.projectId) {
    const reqResp = await fetch(
      `${getFirestoreBaseUrl()}/documents/accountDeletionRequests/${encodeURIComponent(requestId)}`,
      { headers: { Authorization: `Bearer ${caller.idToken}` } }
    );
    if (reqResp.ok) {
      existingReq = parseFirestoreDoc(
        (await reqResp.json()) as { name?: string; fields?: Record<string, unknown> }
      );
    }
  }

  const check = validateDeletionExecutionAuthAndState({
    caller,
    requestDoc: existingReq,
  });
  if (check.ok === false) {
    void recordServerAdminAudit({
      idToken: caller.idToken,
      action: 'account_deletion_execute_denied',
      caller,
      targetPath: `accountDeletionRequests/${requestId}`,
      summary: `Blocked deletion execution for ${requestId}: ${check.code}`,
      result: 'denied',
    });
    res.status(check.status).json({
      ok: false,
      code: check.code,
      error: check.error,
    });
    return;
  }

  const targetUid = String(existingReq!.userId || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
    res.status(400).json({ ok: false, code: 'INVALID_TARGET_UID', error: 'Invalid customer account ID.' });
    return;
  }

  const writes: Array<Record<string, unknown>> = [];

  // 1. Deactivate user directory profile & strip display identity
  const userResp = await fetch(
    `${getFirestoreBaseUrl()}/documents/users/${encodeURIComponent(targetUid)}`,
    { headers: { Authorization: `Bearer ${caller.idToken}` } }
  );
  if (userResp.ok) {
    writes.push({
      update: {
        name: getDocName('users', targetUid),
        fields: {
          displayName: toFirestoreValue('Deleted Customer'),
          photoURL: toFirestoreValue(''),
          accountStatus: toFirestoreValue('deleted'),
          deletedBy: toFirestoreValue(caller.uid),
        },
      },
      currentDocument: { exists: true },
      updateMask: { fieldPaths: ['displayName', 'photoURL', 'accountStatus', 'deletedBy'] },
      updateTransforms: [
        { fieldPath: 'deletedAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    });
  }

  // 2. Clear private profile PII (email, phone, addresses)
  const privResp = await fetch(
    `${getFirestoreBaseUrl()}/documents/users/${encodeURIComponent(targetUid)}/private/profile`,
    { headers: { Authorization: `Bearer ${caller.idToken}` } }
  );
  if (privResp.ok) {
    writes.push({
      update: {
        name: `${getDocName('users', targetUid)}/private/profile`,
        fields: {
          userId: toFirestoreValue(targetUid),
          email: toFirestoreValue(''),
          phone: toFirestoreValue(''),
          addresses: toFirestoreValue([]),
          marketingConsent: toFirestoreValue(false),
          notificationsEnabled: toFirestoreValue(false),
        },
      },
      currentDocument: { exists: true },
      updateMask: {
        fieldPaths: [
          'userId',
          'email',
          'phone',
          'addresses',
          'marketingConsent',
          'notificationsEnabled',
        ],
      },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
    });
  }

  // 3. Delete active cart & wishlist docs if present
  for (const col of ['carts', 'wishlists']) {
    const checkDoc = await fetch(
      `${getFirestoreBaseUrl()}/documents/${col}/${encodeURIComponent(targetUid)}`,
      { headers: { Authorization: `Bearer ${caller.idToken}` } }
    );
    if (checkDoc.ok) {
      writes.push({ delete: getDocName(col, targetUid) });
    }
  }

  // 4. De-identify excess PII on retained historical orders while preserving financial/order integrity & never linking to new accounts
  const userOrders = await queryUserDocsByField('orders', 'userId', targetUid, caller.idToken, 100);
  for (const order of userOrders) {
    const oid = String(order.id || '');
    if (!oid) continue;
    const patch = buildDeidentifiedHistoricalOrderPatch(order);
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(patch)) {
      fields[k] = toFirestoreValue(v);
    }
    writes.push({
      update: {
        name: getDocName('orders', oid),
        fields,
      },
      currentDocument: { exists: true },
      updateMask: { fieldPaths: Object.keys(fields) },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
    });
  }

  // 5. Mark deletion request as executed
  writes.push({
    update: {
      name: getDocName('accountDeletionRequests', requestId),
      fields: {
        status: toFirestoreValue('executed'),
        executedByUid: toFirestoreValue(caller.uid),
        executedByEmail: toFirestoreValue(caller.email),
        historicalOrdersRetainedCount: toFirestoreValue(userOrders.length),
      },
    },
    currentDocument: { exists: true },
    updateMask: {
      fieldPaths: [
        'status',
        'executedByUid',
        'executedByEmail',
        'historicalOrdersRetainedCount',
      ],
    },
    updateTransforms: [
      { fieldPath: 'executedAt', setToServerValue: 'REQUEST_TIME' },
      { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
    ],
  });

  // Execute commit in batches of up to 400 writes cleanly
  for (let i = 0; i < writes.length; i += 400) {
    const chunk = writes.slice(i, i + 400);
    const commitResp = await fetch(`${getFirestoreBaseUrl()}/documents:commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${caller.idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ writes: chunk }),
    });
    if (!commitResp.ok) {
      res.status(500).json({
        ok: false,
        code: 'DELETION_EXECUTION_FAILED',
        error: 'Unable to execute account deletion completely. Please check Firestore permissions.',
      });
      return;
    }
  }

  clearCustomerSessionCookie(req, res);

  void recordServerAdminAudit({
    idToken: caller.idToken,
    action: 'account_deletion_executed',
    caller,
    targetEmail: String(existingReq!.userEmail || ''),
    targetPath: `users/${targetUid}`,
    summary: `Main Admin executed approved deletion request ${requestId} for account ${targetUid}; ${userOrders.length} historical orders de-identified & retained cleanly.`,
    result: 'success',
  });

  res.json({
    ok: true,
    requestId,
    targetUid,
    status: 'executed',
    historicalOrdersRetained: userOrders.length,
  });
}

export async function handleAdminExportCustomers(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  if (!defaultSecurityMonitoring.isFeatureEnabled('customerDataExport')) {
    res.status(503).json({
      ok: false,
      code: 'FEATURE_TEMPORARILY_PAUSED',
      error: 'Customer data export is temporarily paused pending Main Admin review.',
    });
    return;
  }

  const body = (req.body || {}) as { format?: 'json' | 'csv'; scope?: string };
  const format = body.format === 'csv' ? 'csv' : 'json';
  const scope = sanitizeAuditSummary(body.scope || 'all_customers', 60);

  let records: Array<Record<string, unknown>> = [];
  if (firebaseConfig.projectId) {
    const resp = await fetch(`${getFirestoreBaseUrl()}/documents/users?pageSize=250`, {
      headers: { Authorization: `Bearer ${caller.idToken}` },
    });
    if (!resp.ok) {
      res.status(resp.status).json({
        ok: false,
        code: 'EXPORT_READ_FAILED',
        error: 'Unable to load customer records for export.',
      });
      return;
    }
    const data = (await resp.json()) as {
      documents?: Array<{ name?: string; fields?: Record<string, unknown> }>;
    };
    records = (data.documents || [])
      .map(parseFirestoreDoc)
      .map(sanitizeCustomerRecordForExport);

    const exportLogId = generateId('custexp');
    await fetch(`${getFirestoreBaseUrl()}/documents:commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${caller.idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        writes: [
          {
            update: {
              name: getDocName('customerExportLogs', exportLogId),
              fields: {
                actorUid: toFirestoreValue(caller.uid),
                actorEmail: toFirestoreValue(caller.email),
                format: toFirestoreValue(format),
                scope: toFirestoreValue(scope),
                recordCount: toFirestoreValue(records.length),
                result: toFirestoreValue('success'),
              },
            },
            currentDocument: { exists: false },
            updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          },
        ],
      }),
    }).catch(() => undefined);
  }

  void recordServerAdminAudit({
    idToken: caller.idToken,
    action: 'customer_data_export',
    caller,
    targetPath: 'users',
    summary: `Admin exported ${records.length} sanitized customer account records (${format.toUpperCase()}, scope=${scope}).`,
    result: 'success',
  });
  void defaultSecurityMonitoring.raiseAlert({
    triggerType: 'customer_data_export',
    severity: 'medium',
    actorUid: caller.uid,
    actorEmail: caller.email,
    targetPath: 'users',
    clientIp: extractClientIp(req),
    summary: `Customer data export completed by ${caller.email}: ${records.length} records (${format.toUpperCase()}, scope=${scope}).`,
    idToken: caller.idToken,
  });

  if (format === 'csv') {
    const headers = [
      'uid',
      'displayName',
      'accountType',
      'approvalStatus',
      'accountStatus',
      'vipTier',
      'loyaltyPoints',
      'referralCode',
      'createdAt',
    ];
    const escapeCsv = (val: unknown) => {
      let s = String(val ?? '').replace(/[\r\n]+/g, ' ');
      // Prevent CSV spreadsheet formula injection (=, +, -, @)
      if (/^[=+\-@\t]/.test(s)) s = `'${s}`;
      return `"${s.replace(/"/g, '""')}"`;
    };
    const csvRows = [
      headers.join(','),
      ...records.map((r) => headers.map((h) => escapeCsv(r[h])).join(',')),
    ].join('\n');

    res.json({
      ok: true,
      format: 'csv',
      recordCount: records.length,
      csv: csvRows,
    });
    return;
  }

  res.json({
    ok: true,
    format: 'json',
    recordCount: records.length,
    records,
  });
}
