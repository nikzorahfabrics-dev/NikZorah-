import crypto from 'crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { FirestoreCustomerPersistenceStore } from '../../server/customerAuthSecurity.js';

interface StoredRecord {
  version: number;
  fields: Record<string, unknown>;
}

export interface MockFirestoreServerHandle {
  baseUrl: string;
  projectId: string;
  databaseId: string;
  setInjectedErrorStatus: (status: number | null) => void;
  getCommittedCount: (collection: string) => number;
  createStore: () => FirestoreCustomerPersistenceStore;
  close: () => Promise<void>;
}

export async function startMockFirestoreServer(
  projectId = 'test-project',
  databaseId = '(default)'
): Promise<MockFirestoreServerHandle> {
  const docs = new Map<string, StoredRecord>();
  const activeTx = new Map<string, { readVersions: Map<string, number> }>();
  let injectedErrorStatus: number | null = null;

  const prefix = `/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents`;

  const extractDocKey = (docName: string): string => {
    const marker = '/documents/';
    const idx = docName.indexOf(marker);
    return idx >= 0 ? docName.slice(idx + marker.length) : docName;
  };

  const server = http.createServer(async (req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    res.setHeader('Content-Type', 'application/json');

    if (injectedErrorStatus !== null) {
      res.statusCode = injectedErrorStatus;
      res.end(
        JSON.stringify({
          error: {
            code: injectedErrorStatus,
            message: 'Simulated Firestore error',
          },
        })
      );
      return;
    }

    const auth = req.headers.authorization || '';
    if (!auth.startsWith('Bearer ')) {
      res.statusCode = 401;
      res.end(JSON.stringify({ error: { code: 401, message: 'Missing bearer token' } }));
      return;
    }

    let rawBody = '';
    for await (const chunk of req) {
      rawBody += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
    }
    const body = rawBody ? (JSON.parse(rawBody) as Record<string, any>) : {};

    if (req.method === 'GET' && urlPath.startsWith(`${prefix}/`)) {
      const docKey = decodeURIComponent(urlPath.slice(prefix.length + 1));
      const rec = docs.get(docKey);
      if (!rec) {
        res.statusCode = 404;
        res.end(JSON.stringify({ error: { code: 404, message: 'Not found' } }));
        return;
      }
      res.statusCode = 200;
      res.end(
        JSON.stringify({
          name: `projects/${projectId}/databases/${databaseId}/documents/${docKey}`,
          fields: structuredClone(rec.fields),
        })
      );
      return;
    }

    if (req.method === 'POST' && urlPath === `${prefix}:beginTransaction`) {
      const txId = `tx_${crypto.randomBytes(8).toString('hex')}`;
      activeTx.set(txId, { readVersions: new Map() });
      res.statusCode = 200;
      res.end(JSON.stringify({ transaction: txId }));
      return;
    }

    if (req.method === 'POST' && urlPath === `${prefix}:batchGet`) {
      const txId = String(body.transaction || '');
      const txState = activeTx.get(txId);
      if (!txState) {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: { code: 400, message: 'Invalid transaction' } }));
        return;
      }
      const requestedDocs = Array.isArray(body.documents) ? (body.documents as string[]) : [];
      const rows = requestedDocs.map((docName) => {
        const docKey = extractDocKey(String(docName));
        const rec = docs.get(docKey);
        if (!txState.readVersions.has(docKey)) {
          txState.readVersions.set(docKey, rec ? rec.version : 0);
        }
        if (!rec) {
          return { missing: docName };
        }
        return {
          found: {
            name: docName,
            fields: structuredClone(rec.fields),
          },
        };
      });
      res.statusCode = 200;
      res.end(JSON.stringify(rows));
      return;
    }

    if (req.method === 'POST' && urlPath === `${prefix}:rollback`) {
      const txId = String(body.transaction || '');
      activeTx.delete(txId);
      res.statusCode = 200;
      res.end(JSON.stringify({}));
      return;
    }

    if (req.method === 'POST' && urlPath === `${prefix}:commit`) {
      const txId = String(body.transaction || '');
      const txState = activeTx.get(txId);
      if (!txState) {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: { code: 400, message: 'Invalid transaction' } }));
        return;
      }
      activeTx.delete(txId);

      for (const [docKey, seenVersion] of txState.readVersions.entries()) {
        const current = docs.get(docKey)?.version ?? 0;
        if (current !== seenVersion) {
          res.statusCode = 409;
          res.end(
            JSON.stringify({
              error: {
                code: 409,
                status: 'ABORTED',
                message: 'Concurrent transaction conflict',
              },
            })
          );
          return;
        }
      }

      const writes = Array.isArray(body.writes) ? body.writes : [];
      for (const w of writes) {
        const docName = String(w?.update?.name || '');
        const docKey = extractDocKey(docName);
        const prevVersion = docs.get(docKey)?.version ?? 0;
        docs.set(docKey, {
          version: prevVersion + 1,
          fields: structuredClone((w?.update?.fields || {}) as Record<string, unknown>),
        });
      }

      res.statusCode = 200;
      res.end(JSON.stringify({ writeResults: writes.map(() => ({})) }));
      return;
    }

    res.statusCode = 404;
    res.end(JSON.stringify({ error: { code: 404, message: 'Unknown endpoint' } }));
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId)}`;

  return {
    baseUrl,
    projectId,
    databaseId,
    setInjectedErrorStatus: (status: number | null) => {
      injectedErrorStatus = status;
    },
    getCommittedCount: (collection: string) => {
      let count = 0;
      const prefixKey = `${collection}/`;
      for (const key of docs.keys()) {
        if (key.startsWith(prefixKey)) count += 1;
      }
      return count;
    },
    createStore: () =>
      new FirestoreCustomerPersistenceStore({
        projectId,
        databaseId,
        baseUrl,
        tokenProvider: async () => 'mock-server-oauth-token',
      }),
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}
