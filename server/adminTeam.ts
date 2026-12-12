import crypto from 'crypto';
import type { Request, Response } from 'express';
import {
  DEFAULT_SECONDARY_ADMIN_PERMISSIONS,
  MAX_ADMINS,
  MAX_SECONDARY_ADMINS,
  PRIMARY_ADMIN_EMAIL,
  isMainAdminEmail,
  isValidAsciiEmail,
  normalizeEmail,
  normalizeSecondaryAdminList,
  normalizeSecondaryAdminPermissions,
  parseAdditionalAdminEmailsFromEnv,
  type SecondaryAdminPermissions,
} from '../shared/businessPolicy.js';
import {
  firebaseConfig,
  fromFirestoreValue,
  requireMainAdminCaller,
  toFirestoreValue,
  verifyProductAdminCaller,
  type VerifiedFirebaseUser,
} from './aiProductAssistant.js';
import { getAdminCredentialRecord } from './adminAuthService.js';
import { revokeAllPersistedAdminSessionsForEmail } from './adminSessionToken.js';
import { FieldValue, getAdminFirebaseServices } from './firebaseAdmin.js';
import { defaultSecurityMonitoring } from './securityMonitoring.js';

function isTestRuntime(): boolean {
  return Boolean(process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV === 'test');
}

export interface AdminRegistryState {
  exists: boolean;
  mainAdminEmail: string;
  secondaryAdminEmails: string[];
  pausedSecondaryAdmins: string[];
  secondaryAdminPermissions: Record<string, SecondaryAdminPermissions>;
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

function normalizeRegistryPayload(parsed: Record<string, unknown>, exists: boolean): AdminRegistryState {
  const secondary = normalizeSecondaryAdminList(
    Array.isArray(parsed.secondaryAdminEmails)
      ? parsed.secondaryAdminEmails.filter((v): v is string => typeof v === 'string')
      : []
  );
  const paused = Array.isArray(parsed.pausedSecondaryAdmins)
    ? parsed.pausedSecondaryAdmins
        .filter((v): v is string => typeof v === 'string')
        .map((e) => normalizeEmail(e))
        .filter((e) => Boolean(e) && secondary.includes(e))
    : [];
  const rawPerms =
    parsed.secondaryAdminPermissions && typeof parsed.secondaryAdminPermissions === 'object'
      ? (parsed.secondaryAdminPermissions as Record<string, unknown>)
      : {};
  const permissions: Record<string, SecondaryAdminPermissions> = {};
  for (const email of secondary) {
    permissions[email] = normalizeSecondaryAdminPermissions(rawPerms[email]);
  }
  return {
    exists,
    mainAdminEmail: PRIMARY_ADMIN_EMAIL,
    secondaryAdminEmails: secondary,
    pausedSecondaryAdmins: paused,
    secondaryAdminPermissions: permissions,
    maxAdmins: MAX_ADMINS,
    updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : undefined,
    updatedBy: typeof parsed.updatedBy === 'string' ? parsed.updatedBy : undefined,
  };
}

export async function readAdminRegistry(idToken: string): Promise<AdminRegistryState> {
  const empty = normalizeRegistryPayload({}, false);
  if (!isTestRuntime()) {
    const services = getAdminFirebaseServices();
    if (services.ok) {
      try {
        const snap = await services.firestore.collection('adminConfig').doc('registry').get();
        if (!snap.exists) return empty;
        return normalizeRegistryPayload((snap.data() || {}) as Record<string, unknown>, true);
      } catch {
        // Fallback to REST
      }
    }
  }
  if (!firebaseConfig.projectId || !idToken) {
    return empty;
  }
  const url = `${getFirestoreBaseUrl()}/documents/adminConfig/registry`;
  try {
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (resp.status === 404 || !resp.ok) {
      return empty;
    }
    const raw = (await resp.json()) as { fields?: Record<string, unknown> };
    const parsed = parseFirestoreDoc(raw);
    return normalizeRegistryPayload(parsed, true);
  } catch {
    return empty;
  }
}

async function listCollectionDocs(
  collectionName: string,
  idToken: string,
  pageSize = 50
): Promise<Array<Record<string, unknown>>> {
  if (!isTestRuntime()) {
    const services = getAdminFirebaseServices();
    if (services.ok) {
      try {
        const snap = await services.firestore.collection(collectionName).limit(pageSize).get();
        return snap.docs.map((d) => {
          const raw = (d.data() || {}) as Record<string, unknown>;
          const created =
            raw.createdAt && typeof (raw.createdAt as { toDate?: () => Date }).toDate === 'function'
              ? (raw.createdAt as { toDate: () => Date }).toDate().toISOString()
              : raw.createdAt;
          return { id: d.id, ...raw, createdAt: created || '' };
        });
      } catch {
        // Fallback to REST
      }
    }
  }
  if (!firebaseConfig.projectId || !idToken) return [];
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

async function persistRegistryState(
  caller: VerifiedFirebaseUser,
  nextState: {
    secondaryAdminEmails: string[];
    pausedSecondaryAdmins: string[];
    secondaryAdminPermissions: Record<string, SecondaryAdminPermissions>;
  },
  audit: { action: string; targetEmail?: string; summary: string }
): Promise<{ ok: boolean; status: number }> {
  if (!isTestRuntime()) {
    const services = getAdminFirebaseServices();
    if (services.ok) {
      try {
        const logId = generateId('admaudit');
        const batch = services.firestore.batch();
        batch.set(
          services.firestore.collection('adminConfig').doc('registry'),
          {
            mainAdminEmail: PRIMARY_ADMIN_EMAIL,
            secondaryAdminEmails: nextState.secondaryAdminEmails,
            pausedSecondaryAdmins: nextState.pausedSecondaryAdmins,
            secondaryAdminPermissions: nextState.secondaryAdminPermissions,
            maxAdmins: MAX_ADMINS,
            updatedBy: caller.email,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
        batch.set(services.firestore.collection('adminAuditLogs').doc(logId), {
          action: audit.action,
          actorEmail: caller.email,
          actorUid: caller.uid,
          targetEmail: audit.targetEmail || '',
          summary: audit.summary.slice(0, 500),
          createdAt: FieldValue.serverTimestamp(),
        });
        await batch.commit();
        return { ok: true, status: 200 };
      } catch {
        // Fallback to REST commit below
      }
    }
  }

  return commitFirestoreWrite(caller.idToken, [
    {
      update: {
        name: getDocName('adminConfig', 'registry'),
        fields: {
          mainAdminEmail: toFirestoreValue(PRIMARY_ADMIN_EMAIL),
          secondaryAdminEmails: toFirestoreValue(nextState.secondaryAdminEmails),
          pausedSecondaryAdmins: toFirestoreValue(nextState.pausedSecondaryAdmins),
          secondaryAdminPermissions: toFirestoreValue(nextState.secondaryAdminPermissions),
          maxAdmins: toFirestoreValue(MAX_ADMINS),
          updatedBy: toFirestoreValue(caller.email),
        },
      },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
    },
    buildAuditLogWrite({
      action: audit.action,
      caller,
      targetEmail: audit.targetEmail,
      summary: audit.summary,
    }),
  ]);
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
  const caller = await requireMainAdminCaller(req, res);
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

  const hasSeparatePasswordByEmail: Record<string, boolean> = {};
  for (const em of [PRIMARY_ADMIN_EMAIL, ...registry.secondaryAdminEmails]) {
    hasSeparatePasswordByEmail[em] = Boolean(await getAdminCredentialRecord(em));
  }

  res.json({
    success: true,
    maxAdmins: MAX_ADMINS,
    maxSecondaryAdmins: MAX_SECONDARY_ADMINS,
    activeAdminsCount: 1 + registry.secondaryAdminEmails.length,
    remainingSecondarySlots: Math.max(
      0,
      MAX_SECONDARY_ADMINS - registry.secondaryAdminEmails.length
    ),
    callerIsMainAdmin: true,
    callerRole: 'main_admin',
    callerPermissions: DEFAULT_SECONDARY_ADMIN_PERMISSIONS,
    slots: buildAdminSlotsSummary(registry.secondaryAdminEmails),
    secondaryAdminEmails: registry.secondaryAdminEmails,
    pausedSecondaryAdmins: registry.pausedSecondaryAdmins,
    secondaryAdminPermissions: registry.secondaryAdminPermissions,
    hasSeparatePasswordByEmail,
    envSecondaryEmailsConfigured: envParsed.emails,
    unsyncedEnvAdmins,
    requests,
    auditLogs,
  });
}

export async function handleCreateAdminRequest(req: Request, res: Response): Promise<void> {
  const caller = await requireMainAdminCaller(req, res);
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

  let savedOk = false;
  let saveStatus = 500;

  if (!isTestRuntime()) {
    const services = getAdminFirebaseServices();
    if (services.ok) {
      try {
        const logId = generateId('admaudit');
        const batch = services.firestore.batch();
        batch.set(services.firestore.collection('adminAccessRequests').doc(requestId), {
          candidateEmail: check.candidateEmail,
          requestedByEmail: caller.email,
          requestedByUid: caller.uid,
          note,
          status: 'pending',
          createdAt: FieldValue.serverTimestamp(),
        });
        batch.set(services.firestore.collection('adminAuditLogs').doc(logId), {
          action: 'ADMIN_ACCESS_REQUESTED',
          actorEmail: caller.email,
          actorUid: caller.uid,
          targetEmail: check.candidateEmail,
          summary: `Main Admin created Secondary Admin request for ${check.candidateEmail}.`,
          createdAt: FieldValue.serverTimestamp(),
        });
        await batch.commit();
        savedOk = true;
        saveStatus = 200;
      } catch {
        // Fall through to REST
      }
    }
  }

  if (!savedOk) {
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
    savedOk = commit.ok;
    saveStatus = commit.status;
  }

  if (!savedOk) {
    res.status(saveStatus === 403 ? 403 : 500).json({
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
    summary: `New Secondary Admin access request submitted for ${check.candidateEmail} by ${caller.email}.`,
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

  const body = (req.body || {}) as {
    decision?: unknown;
    decisionNote?: unknown;
    permissions?: Partial<SecondaryAdminPermissions>;
  };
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

  let rawReq: Record<string, unknown> | null = null;
  let existingCreatedAtField: unknown;
  let loadedViaSdk = false;

  if (!isTestRuntime()) {
    const services = getAdminFirebaseServices();
    if (services.ok) {
      loadedViaSdk = true;
      const snap = await services.firestore.collection('adminAccessRequests').doc(requestId).get();
      if (!snap.exists) {
        res.status(404).json({ success: false, code: 'REQUEST_NOT_FOUND', error: 'Admin access request not found.' });
        return;
      }
      rawReq = { id: snap.id, ...(snap.data() || {}) };
    }
  }

  if (!loadedViaSdk) {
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
    rawReq = parseFirestoreDoc(rawDocJson);
    existingCreatedAtField = rawDocJson.fields?.createdAt;
  }

  if (!rawReq || rawReq.status !== 'pending') {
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
  let updatedSecondary = [...registry.secondaryAdminEmails];
  const updatedPermissions = { ...registry.secondaryAdminPermissions };
  const updatedPaused = registry.pausedSecondaryAdmins.filter((e) => e !== candidateEmail);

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
    updatedSecondary = normalizeSecondaryAdminList([
      ...registry.secondaryAdminEmails,
      candidateEmail,
    ]);
    updatedPermissions[candidateEmail] = normalizeSecondaryAdminPermissions(body.permissions);
  }

  let committed = false;
  let commitStatus = 500;

  if (!isTestRuntime()) {
    const services = getAdminFirebaseServices();
    if (services.ok) {
      try {
        const logId = generateId('admaudit');
        const batch = services.firestore.batch();
        if (decision === 'approved') {
          batch.set(
            services.firestore.collection('adminConfig').doc('registry'),
            {
              mainAdminEmail: PRIMARY_ADMIN_EMAIL,
              secondaryAdminEmails: updatedSecondary,
              pausedSecondaryAdmins: updatedPaused,
              secondaryAdminPermissions: updatedPermissions,
              maxAdmins: MAX_ADMINS,
              updatedBy: caller.email,
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
        }
        batch.set(
          services.firestore.collection('adminAccessRequests').doc(requestId),
          {
            status: decision,
            decidedByEmail: caller.email,
            decidedByUid: caller.uid,
            decisionNote,
            decidedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
        batch.set(services.firestore.collection('adminAuditLogs').doc(logId), {
          action: decision === 'approved' ? 'ADMIN_ACCESS_APPROVED' : 'ADMIN_ACCESS_REJECTED',
          actorEmail: caller.email,
          actorUid: caller.uid,
          targetEmail: candidateEmail,
          summary: `Main Admin ${caller.email} ${decision} Secondary Admin access for ${candidateEmail}.`,
          createdAt: FieldValue.serverTimestamp(),
        });
        await batch.commit();
        committed = true;
        commitStatus = 200;
      } catch {
        committed = false;
      }
    }
  }

  if (!committed) {
    const writes: Array<Record<string, unknown>> = [];
    if (decision === 'approved') {
      writes.push({
        update: {
          name: getDocName('adminConfig', 'registry'),
          fields: {
            mainAdminEmail: toFirestoreValue(PRIMARY_ADMIN_EMAIL),
            secondaryAdminEmails: toFirestoreValue(updatedSecondary),
            pausedSecondaryAdmins: toFirestoreValue(updatedPaused),
            secondaryAdminPermissions: toFirestoreValue(updatedPermissions),
            maxAdmins: toFirestoreValue(MAX_ADMINS),
            updatedBy: toFirestoreValue(caller.email),
          },
        },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      });
    }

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

    const restCommit = await commitFirestoreWrite(caller.idToken, writes);
    committed = restCommit.ok;
    commitStatus = restCommit.status;
  }

  if (!committed) {
    res.status(commitStatus === 403 ? 403 : 500).json({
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
  const updatedPaused = registry.pausedSecondaryAdmins.filter((e) => e !== targetEmail);
  const updatedPermissions = { ...registry.secondaryAdminPermissions };
  delete updatedPermissions[targetEmail];

  const commit = await persistRegistryState(
    caller,
    {
      secondaryAdminEmails: updatedSecondary,
      pausedSecondaryAdmins: updatedPaused,
      secondaryAdminPermissions: updatedPermissions,
    },
    {
      action: actionType === 'deactivate' ? 'SECONDARY_ADMIN_DEACTIVATED' : 'SECONDARY_ADMIN_REMOVED',
      targetEmail,
      summary: `Main Admin ${caller.email} ${actionType}d Secondary Admin ${targetEmail}.`,
    }
  );

  if (!commit.ok) {
    res.status(commit.status === 403 ? 403 : 500).json({
      success: false,
      code: 'SECONDARY_ADMIN_REMOVE_FAILED',
      error: 'Unable to update Secondary Admin registry.',
    });
    return;
  }

  await revokeAllPersistedAdminSessionsForEmail(targetEmail, caller.email);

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

export async function handleUpdateSecondaryAdminPermissions(
  req: Request,
  res: Response
): Promise<void> {
  const caller = await requireMainAdminCaller(req, res);
  if (!caller) return;

  const body = (req.body || {}) as {
    email?: string;
    permissions?: Partial<SecondaryAdminPermissions>;
  };
  const targetEmail = normalizeEmail(typeof body.email === 'string' ? body.email : '');
  if (!targetEmail || isMainAdminEmail(targetEmail)) {
    res.status(400).json({
      success: false,
      code: 'INVALID_TARGET_ADMIN',
      error: 'Provide an approved Secondary Admin email.',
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

  const nextPerms = normalizeSecondaryAdminPermissions({
    ...(registry.secondaryAdminPermissions[targetEmail] || DEFAULT_SECONDARY_ADMIN_PERMISSIONS),
    ...(body.permissions || {}),
  });
  const updatedPermsMap = {
    ...registry.secondaryAdminPermissions,
    [targetEmail]: nextPerms,
  };

  const commit = await persistRegistryState(
    caller,
    {
      secondaryAdminEmails: registry.secondaryAdminEmails,
      pausedSecondaryAdmins: registry.pausedSecondaryAdmins,
      secondaryAdminPermissions: updatedPermsMap,
    },
    {
      action: 'SECONDARY_ADMIN_PERMISSIONS_UPDATED',
      targetEmail,
      summary: `Main Admin updated Secondary Admin permissions for ${targetEmail}.`,
    }
  );

  if (!commit.ok) {
    res.status(500).json({
      success: false,
      code: 'PERMISSIONS_UPDATE_FAILED',
      error: 'Unable to update Secondary Admin permissions.',
    });
    return;
  }

  res.json({
    success: true,
    email: targetEmail,
    permissions: nextPerms,
  });
}

export async function handleToggleSecondaryAdminPause(
  req: Request,
  res: Response
): Promise<void> {
  const caller = await requireMainAdminCaller(req, res);
  if (!caller) return;

  const body = (req.body || {}) as { email?: string; paused?: boolean };
  const targetEmail = normalizeEmail(typeof body.email === 'string' ? body.email : '');
  const paused = Boolean(body.paused);

  if (!targetEmail || isMainAdminEmail(targetEmail)) {
    res.status(400).json({
      success: false,
      code: 'CANNOT_MODIFY_MAIN_ADMIN',
      error: 'Provide an approved Secondary Admin email.',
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

  const nextPaused = paused
    ? Array.from(new Set([...registry.pausedSecondaryAdmins, targetEmail]))
    : registry.pausedSecondaryAdmins.filter((e) => e !== targetEmail);

  const commit = await persistRegistryState(
    caller,
    {
      secondaryAdminEmails: registry.secondaryAdminEmails,
      pausedSecondaryAdmins: nextPaused,
      secondaryAdminPermissions: registry.secondaryAdminPermissions,
    },
    {
      action: paused ? 'SECONDARY_ADMIN_PAUSED' : 'SECONDARY_ADMIN_RESUMED',
      targetEmail,
      summary: `Main Admin ${paused ? 'paused' : 'resumed'} Secondary Admin ${targetEmail}.`,
    }
  );

  if (!commit.ok) {
    res.status(500).json({
      success: false,
      code: 'PAUSE_UPDATE_FAILED',
      error: 'Unable to update Secondary Admin status.',
    });
    return;
  }

  if (paused) {
    await revokeAllPersistedAdminSessionsForEmail(targetEmail, caller.email);
  }

  res.json({
    success: true,
    email: targetEmail,
    paused,
    pausedSecondaryAdmins: nextPaused,
  });
}
