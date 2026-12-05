import crypto from 'crypto';
import type { Request, Response } from 'express';
import {
  MAX_ADMINS,
  MAX_SECONDARY_ADMINS,
  PRIMARY_ADMIN_EMAIL,
  isMainAdminEmail,
  isValidAsciiEmail,
  normalizeEmail,
  normalizeSecondaryAdminList,
  parseAdditionalAdminEmailsFromEnv,
} from '../shared/businessPolicy.js';
import {
  firebaseConfig,
  fromFirestoreValue,
  toFirestoreValue,
  verifyProductAdminCaller,
  type VerifiedFirebaseUser,
} from './aiProductAssistant.js';
import { defaultSecurityMonitoring } from './securityMonitoring.js';

export interface AdminRegistryState {
  exists: boolean;
  mainAdminEmail: string;
  secondaryAdminEmails: string[];
  maxAdmins: number;
  updatedAt?: string;
  updatedBy?: string;
}

export interface AdminAccessRequestDoc {
  id: string;
  candidateEmail: string;
  requestedByEmail: string;
  requestedByUid: string;
  note: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  decidedByEmail?: string;
  decidedByUid?: string;
  decidedAt?: string;
  decisionNote?: string;
}

export interface AdminAuditLogDoc {
  id: string;
  action: string;
  actorEmail: string;
  actorUid: string;
  targetEmail?: string;
  summary: string;
  createdAt: string;
}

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

function parseFirestoreDoc(docJson: { name?: string; fields?: Record<string, unknown> }): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (docJson.name) {
    out.id = docJson.name.split('/').pop() || '';
  }
  for (const [k, v] of Object.entries(docJson.fields || {})) {
    out[k] = fromFirestoreValue(v);
  }
  return out;
}

export async function readAdminRegistry(idToken: string): Promise<AdminRegistryState> {
  if (!firebaseConfig.projectId) {
    return {
      exists: false,
      mainAdminEmail: PRIMARY_ADMIN_EMAIL,
      secondaryAdminEmails: [],
      maxAdmins: MAX_ADMINS,
    };
  }
  const url = `${getFirestoreBaseUrl()}/documents/adminConfig/registry`;
  try {
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (resp.status === 404 || !resp.ok) {
      return {
        exists: false,
        mainAdminEmail: PRIMARY_ADMIN_EMAIL,
        secondaryAdminEmails: [],
        maxAdmins: MAX_ADMINS,
      };
    }
    const raw = (await resp.json()) as { fields?: Record<string, unknown> };
    const parsed = parseFirestoreDoc(raw);
    const secondary = normalizeSecondaryAdminList(
      Array.isArray(parsed.secondaryAdminEmails)
        ? parsed.secondaryAdminEmails.filter((v): v is string => typeof v === 'string')
        : []
    );
    return {
      exists: true,
      mainAdminEmail: PRIMARY_ADMIN_EMAIL,
      secondaryAdminEmails: secondary,
      maxAdmins: MAX_ADMINS,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : undefined,
      updatedBy: typeof parsed.updatedBy === 'string' ? parsed.updatedBy : undefined,
    };
  } catch {
    return {
      exists: false,
      mainAdminEmail: PRIMARY_ADMIN_EMAIL,
      secondaryAdminEmails: [],
      maxAdmins: MAX_ADMINS,
    };
  }
}

async function listCollectionDocs(
  collectionName: string,
  idToken: string,
  pageSize = 50
): Promise<Array<Record<string, unknown>>> {
  if (!firebaseConfig.projectId) return [];
  const url = `${getFirestoreBaseUrl()}/documents/${encodeURIComponent(collectionName)}?pageSize=${pageSize}`;
  try {
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      documents?: Array<{ name?: string; fields?: Record<string, unknown> }>;
    };
    return Array.isArray(data.documents) ? data.documents.map(parseFirestoreDoc) : [];
  } catch {
    return [];
  }
}

async function commitFirestoreWrite(
  idToken: string,
  writes: Array<Record<string, unknown>>
): Promise<{ ok: boolean; status: number }> {
  if (!firebaseConfig.projectId) return { ok: false, status: 500 };
  const url = `${getFirestoreBaseUrl()}/documents:commit`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ writes }),
  });
  return { ok: resp.ok, status: resp.status };
}

function buildAuditLogWrite(params: {
  action: string;
  caller: VerifiedFirebaseUser;
  targetEmail?: string;
  summary: string;
}): Record<string, unknown> {
  const logId = generateId('admaudit');
  const fields: Record<string, unknown> = {
    action: toFirestoreValue(params.action),
    actorEmail: toFirestoreValue(params.caller.email),
    actorUid: toFirestoreValue(params.caller.uid),
    targetEmail: toFirestoreValue(params.targetEmail || ''),
    summary: toFirestoreValue(params.summary.slice(0, 500)),
  };
  return {
    update: {
      name: getDocName('adminAuditLogs', logId),
      fields,
    },
    currentDocument: { exists: false },
    updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
  };
}

export function buildAdminSlotsSummary(secondaryEmails: readonly string[]) {
  const cleanSecondary = normalizeSecondaryAdminList(secondaryEmails);
  const slots: Array<{
    slot: number;
    role: 'main_admin' | 'secondary_admin';
    email: string | null;
    status: 'active' | 'empty';
    immutable: boolean;
  }> = [
    {
      slot: 1,
      role: 'main_admin',
      email: PRIMARY_ADMIN_EMAIL,
      status: 'active',
      immutable: true,
    },
  ];
  for (let i = 0; i < MAX_SECONDARY_ADMINS; i++) {
    const email = cleanSecondary[i] || null;
    slots.push({
      slot: i + 2,
      role: 'secondary_admin',
      email,
      status: email ? 'active' : 'empty',
      immutable: false,
    });
  }
  return slots;
}

/**
 * Pure validation helper for creating an admin access request (used by route & security tests).
 */
export function validateNewAdminCandidate(params: {
  candidateEmailRaw: unknown;
  existingSecondaryEmails: readonly string[];
  pendingEmails?: readonly string[];
}):
  | { ok: true; candidateEmail: string }
  | { ok: false; status: 400 | 409; code: string; error: string } {
  if (typeof params.candidateEmailRaw !== 'string' || !isValidAsciiEmail(params.candidateEmailRaw)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_EMAIL',
      error: 'Enter a valid ASCII email address.',
    };
  }
  const candidateEmail = normalizeEmail(params.candidateEmailRaw);
  if (isMainAdminEmail(candidateEmail)) {
    return {
      ok: false,
      status: 400,
      code: 'CANNOT_REQUEST_MAIN_ADMIN',
      error: 'The Main Admin account is already permanently assigned to Slot 1.',
    };
  }
  const currentSecondary = normalizeSecondaryAdminList(params.existingSecondaryEmails);
  if (currentSecondary.includes(candidateEmail)) {
    return {
      ok: false,
      status: 409,
      code: 'ALREADY_AUTHORIZED_ADMIN',
      error: 'This email is already an active Secondary Admin.',
    };
  }
  if (1 + currentSecondary.length >= MAX_ADMINS) {
    return {
      ok: false,
      status: 409,
      code: 'MAX_ADMIN_LIMIT_REACHED',
      error: `Maximum limit of ${MAX_ADMINS} Admins reached (1 Main Admin + ${MAX_SECONDARY_ADMINS} Secondary Admins). Remove an existing Secondary Admin before adding another.`,
    };
  }
  if (Array.isArray(params.pendingEmails) && params.pendingEmails.includes(candidateEmail)) {
    return {
      ok: false,
      status: 409,
      code: 'PENDING_REQUEST_EXISTS',
      error: 'An active pending request already exists for this email.',
    };
  }
  return { ok: true, candidateEmail };
}

export async function handleGetAdminTeam(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  const registry = await readAdminRegistry(caller.idToken);
  const envParsed = parseAdditionalAdminEmailsFromEnv(process.env.ADDITIONAL_ADMIN_EMAILS);
  const rawRequests = await listCollectionDocs('adminAccessRequests', caller.idToken, 50);
  const rawLogs = await listCollectionDocs('adminAuditLogs', caller.idToken, 50);

  const requests: AdminAccessRequestDoc[] = rawRequests
    .map((d): AdminAccessRequestDoc => {
      const status: AdminAccessRequestDoc['status'] =
        d.status === 'approved' ? 'approved' : d.status === 'rejected' ? 'rejected' : 'pending';
      return {
        id: String(d.id || ''),
        candidateEmail: String(d.candidateEmail || ''),
        requestedByEmail: String(d.requestedByEmail || ''),
        requestedByUid: String(d.requestedByUid || ''),
        note: String(d.note || ''),
        status,
        createdAt: String(d.createdAt || ''),
        decidedByEmail: typeof d.decidedByEmail === 'string' ? d.decidedByEmail : undefined,
        decidedByUid: typeof d.decidedByUid === 'string' ? d.decidedByUid : undefined,
        decidedAt: typeof d.decidedAt === 'string' ? d.decidedAt : undefined,
        decisionNote: typeof d.decisionNote === 'string' ? d.decisionNote : undefined,
      };
    })
    .sort((a, b) => (b.createdAt > a.createdAt ? 1 : -1));

  const auditLogs: AdminAuditLogDoc[] = rawLogs
    .map((d) => ({
      id: String(d.id || ''),
      action: String(d.action || ''),
      actorEmail: String(d.actorEmail || ''),
      actorUid: String(d.actorUid || ''),
      targetEmail: typeof d.targetEmail === 'string' ? d.targetEmail : undefined,
      summary: String(d.summary || ''),
      createdAt: String(d.createdAt || ''),
    }))
    .sort((a, b) => (b.createdAt > a.createdAt ? 1 : -1));

  const unsyncedEnvAdmins = envParsed.emails.filter(
    (email) => !registry.secondaryAdminEmails.includes(email)
  );

  res.json({
    success: true,
    maxAdmins: MAX_ADMINS,
    maxSecondaryAdmins: MAX_SECONDARY_ADMINS,
    activeAdminsCount: 1 + registry.secondaryAdminEmails.length,
    remainingSecondarySlots: Math.max(
      0,
      MAX_SECONDARY_ADMINS - registry.secondaryAdminEmails.length
    ),
    callerIsMainAdmin: caller.isMainAdmin === true,
    callerRole: caller.adminRole || (caller.isMainAdmin ? 'main_admin' : 'secondary_admin'),
    slots: buildAdminSlotsSummary(registry.secondaryAdminEmails),
    secondaryAdminEmails: registry.secondaryAdminEmails,
    envSecondaryEmailsConfigured: envParsed.emails,
    unsyncedEnvAdmins,
    requests,
    auditLogs,
  });
}

export async function handleCreateAdminRequest(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  const body = (req.body || {}) as { candidateEmail?: unknown; note?: unknown };
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '';

  const registry = await readAdminRegistry(caller.idToken);
  const existingRequests = await listCollectionDocs('adminAccessRequests', caller.idToken, 50);
  const pendingEmails = existingRequests
    .filter((r) => r.status === 'pending' && typeof r.candidateEmail === 'string')
    .map((r) => normalizeEmail(String(r.candidateEmail)))
    .filter(Boolean);

  const check = validateNewAdminCandidate({
    candidateEmailRaw: body.candidateEmail,
    existingSecondaryEmails: registry.secondaryAdminEmails,
    pendingEmails,
  });

  if (check.ok === false) {
    const failed = check as { ok: false; status: 400 | 409; code: string; error: string };
    res.status(failed.status).json({
      success: false,
      code: failed.code,
      error: failed.error,
    });
    return;
  }

  const requestId = generateId('admreq');
  const nowIso = new Date().toISOString();
  const reqFields: Record<string, unknown> = {
    candidateEmail: toFirestoreValue(check.candidateEmail),
    requestedByEmail: toFirestoreValue(caller.email),
    requestedByUid: toFirestoreValue(caller.uid),
    note: toFirestoreValue(note),
    status: toFirestoreValue('pending'),
  };

  const commit = await commitFirestoreWrite(caller.idToken, [
    {
      update: {
        name: getDocName('adminAccessRequests', requestId),
        fields: reqFields,
      },
      currentDocument: { exists: false },
      updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
    },
    buildAuditLogWrite({
      action: 'ADMIN_ACCESS_REQUESTED',
      caller,
      targetEmail: check.candidateEmail,
      summary: `Admin access requested for ${check.candidateEmail} by ${caller.email}.`,
    }),
  ]);

  if (!commit.ok) {
    res.status(commit.status === 403 ? 403 : 500).json({
      success: false,
      code: 'ADMIN_REQUEST_SAVE_FAILED',
      error: 'Unable to record admin access request.',
    });
    return;
  }

  void defaultSecurityMonitoring.raiseAlert({
    triggerType: 'admin_request_created',
    severity: 'medium',
    actorUid: caller.uid,
    actorEmail: caller.email,
    targetPath: `adminAccessRequests/${requestId}`,
    summary: `New Secondary Admin access request submitted for ${check.candidateEmail} by ${caller.email}. Main Admin approval required.`,
    idToken: caller.idToken,
    secondaryAdminEmails: registry.secondaryAdminEmails,
  });

  res.status(201).json({
    success: true,
    request: {
      id: requestId,
      candidateEmail: check.candidateEmail,
      requestedByEmail: caller.email,
      requestedByUid: caller.uid,
      note,
      status: 'pending',
      createdAt: nowIso,
    },
  });
}

export async function handleDecideAdminRequest(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  if (caller.isMainAdmin !== true) {
    res.status(403).json({
      success: false,
      code: 'MAIN_ADMIN_ONLY',
      error: 'Only the Main Admin may approve or reject Admin access requests.',
    });
    return;
  }

  const requestId = String(req.params.requestId || '').trim();
  if (!/^[a-zA-Z0-9_-]{3,128}$/.test(requestId)) {
    res.status(400).json({ success: false, code: 'INVALID_REQUEST_ID', error: 'Invalid request ID.' });
    return;
  }

  const body = (req.body || {}) as { decision?: unknown; decisionNote?: unknown };
  const decision = body.decision === 'approved' ? 'approved' : body.decision === 'rejected' ? 'rejected' : '';
  if (!decision) {
    res.status(400).json({
      success: false,
      code: 'INVALID_DECISION',
      error: 'Decision must be either "approved" or "rejected".',
    });
    return;
  }
  const decisionNote = typeof body.decisionNote === 'string' ? body.decisionNote.trim().slice(0, 300) : '';

  const reqUrl = `${getFirestoreBaseUrl()}/documents/adminAccessRequests/${encodeURIComponent(requestId)}`;
  const reqResp = await fetch(reqUrl, {
    headers: { Authorization: `Bearer ${caller.idToken}` },
  });
  if (reqResp.status === 404) {
    res.status(404).json({ success: false, code: 'REQUEST_NOT_FOUND', error: 'Admin access request not found.' });
    return;
  }
  if (!reqResp.ok) {
    res.status(500).json({ success: false, code: 'REQUEST_READ_FAILED', error: 'Unable to load admin access request.' });
    return;
  }
  const rawDocJson = (await reqResp.json()) as { name?: string; fields?: Record<string, unknown> };
  const rawReq = parseFirestoreDoc(rawDocJson);
  if (rawReq.status !== 'pending') {
    res.status(409).json({
      success: false,
      code: 'REQUEST_ALREADY_DECIDED',
      error: 'This Admin access request has already been processed.',
    });
    return;
  }

  const candidateEmail = normalizeEmail(String(rawReq.candidateEmail || ''));
  if (!candidateEmail || isMainAdminEmail(candidateEmail)) {
    res.status(400).json({
      success: false,
      code: 'INVALID_CANDIDATE_EMAIL',
      error: 'Invalid candidate email in request.',
    });
    return;
  }

  const registry = await readAdminRegistry(caller.idToken);
  const writes: Array<Record<string, unknown>> = [];

  if (decision === 'approved') {
    if (registry.secondaryAdminEmails.includes(candidateEmail)) {
      res.status(409).json({
        success: false,
        code: 'ALREADY_AUTHORIZED_ADMIN',
        error: 'Candidate is already an active Secondary Admin.',
      });
      return;
    }
    if (1 + registry.secondaryAdminEmails.length >= MAX_ADMINS) {
      res.status(409).json({
        success: false,
        code: 'MAX_ADMIN_LIMIT_REACHED',
        error: `Maximum limit of ${MAX_ADMINS} Admins reached. Cannot approve a 5th Admin.`,
      });
      return;
    }

    const updatedSecondary = normalizeSecondaryAdminList([
      ...registry.secondaryAdminEmails,
      candidateEmail,
    ]);

    writes.push({
      update: {
        name: getDocName('adminConfig', 'registry'),
        fields: {
          mainAdminEmail: toFirestoreValue(PRIMARY_ADMIN_EMAIL),
          secondaryAdminEmails: toFirestoreValue(updatedSecondary),
          maxAdmins: toFirestoreValue(MAX_ADMINS),
          updatedBy: toFirestoreValue(caller.email),
        },
      },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
    });
  }

  const existingCreatedAtField = rawDocJson.fields?.createdAt;
  const updatedReqFields: Record<string, unknown> = {
    candidateEmail: toFirestoreValue(candidateEmail),
    requestedByEmail: toFirestoreValue(String(rawReq.requestedByEmail || '')),
    requestedByUid: toFirestoreValue(String(rawReq.requestedByUid || '')),
    note: toFirestoreValue(String(rawReq.note || '')),
    status: toFirestoreValue(decision),
    ...(existingCreatedAtField ? { createdAt: existingCreatedAtField } : {}),
    decidedByEmail: toFirestoreValue(caller.email),
    decidedByUid: toFirestoreValue(caller.uid),
    decisionNote: toFirestoreValue(decisionNote),
  };

  writes.push({
    update: {
      name: getDocName('adminAccessRequests', requestId),
      fields: updatedReqFields,
    },
    currentDocument: { exists: true },
    updateTransforms: [
      { fieldPath: 'decidedAt', setToServerValue: 'REQUEST_TIME' },
      ...(!existingCreatedAtField
        ? [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }]
        : []),
    ],
  });

  writes.push(
    buildAuditLogWrite({
      action: decision === 'approved' ? 'ADMIN_ACCESS_APPROVED' : 'ADMIN_ACCESS_REJECTED',
      caller,
      targetEmail: candidateEmail,
      summary: `Main Admin ${caller.email} ${decision} Secondary Admin access for ${candidateEmail}.`,
    })
  );

  const commit = await commitFirestoreWrite(caller.idToken, writes);
  if (!commit.ok) {
    res.status(commit.status === 403 ? 403 : 500).json({
      success: false,
      code: 'ADMIN_DECISION_FAILED',
      error: 'Unable to apply Admin access decision.',
    });
    return;
  }

  res.json({
    success: true,
    decision,
    candidateEmail,
  });
}

export async function handleRemoveSecondaryAdmin(req: Request, res: Response): Promise<void> {
  const caller = await verifyProductAdminCaller(req, res);
  if (!caller) return;

  if (caller.isMainAdmin !== true) {
    res.status(403).json({
      success: false,
      code: 'MAIN_ADMIN_ONLY',
      error: 'Only the Main Admin may deactivate or remove a Secondary Admin.',
    });
    return;
  }

  const body = (req.body || {}) as { email?: unknown; action?: unknown };
  const targetEmail = normalizeEmail(typeof body.email === 'string' ? body.email : '');
  const actionType = body.action === 'deactivate' ? 'deactivate' : 'remove';

  if (!targetEmail) {
    res.status(400).json({ success: false, code: 'INVALID_EMAIL', error: 'Provide a valid Secondary Admin email.' });
    return;
  }

  if (isMainAdminEmail(targetEmail)) {
    res.status(403).json({
      success: false,
      code: 'CANNOT_MODIFY_MAIN_ADMIN',
      error: 'The Main Admin account is permanent and cannot be deactivated or removed.',
    });
    return;
  }

  const registry = await readAdminRegistry(caller.idToken);
  if (!registry.secondaryAdminEmails.includes(targetEmail)) {
    res.status(404).json({
      success: false,
      code: 'SECONDARY_ADMIN_NOT_FOUND',
      error: 'Target email is not an active Secondary Admin.',
    });
    return;
  }

  const updatedSecondary = registry.secondaryAdminEmails.filter((e) => e !== targetEmail);

  const commit = await commitFirestoreWrite(caller.idToken, [
    {
      update: {
        name: getDocName('adminConfig', 'registry'),
        fields: {
          mainAdminEmail: toFirestoreValue(PRIMARY_ADMIN_EMAIL),
          secondaryAdminEmails: toFirestoreValue(updatedSecondary),
          maxAdmins: toFirestoreValue(MAX_ADMINS),
          updatedBy: toFirestoreValue(caller.email),
        },
      },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
    },
    buildAuditLogWrite({
      action: actionType === 'deactivate' ? 'SECONDARY_ADMIN_DEACTIVATED' : 'SECONDARY_ADMIN_REMOVED',
      caller,
      targetEmail,
      summary: `Main Admin ${caller.email} ${actionType}d Secondary Admin ${targetEmail}.`,
    }),
  ]);

  if (!commit.ok) {
    res.status(commit.status === 403 ? 403 : 500).json({
      success: false,
      code: 'SECONDARY_ADMIN_REMOVE_FAILED',
      error: 'Unable to update Secondary Admin registry.',
    });
    return;
  }

  void defaultSecurityMonitoring.raiseAlert({
    triggerType: 'admin_removed',
    severity: 'high',
    actorUid: caller.uid,
    actorEmail: caller.email,
    targetPath: 'adminConfig/registry',
    summary: `Main Admin ${caller.email} ${actionType}d Secondary Admin ${targetEmail}. Active Admins: ${1 + updatedSecondary.length}/${MAX_ADMINS}.`,
    idToken: caller.idToken,
    secondaryAdminEmails: updatedSecondary,
  });

  res.json({
    success: true,
    removedEmail: targetEmail,
    secondaryAdminEmails: updatedSecondary,
    activeAdminsCount: 1 + updatedSecondary.length,
  });
}
