export interface UploadDiagnosticEntry {
  id: string;
  timestamp: string;
  transport: 'xhr' | 'fetch';
  method: string;
  url: string;
  attempt: number;
  requestHeaders: Record<string, string>;
  payloadSummary?: {
    fileName?: string;
    mimeType?: string;
    sizeBytes?: number;
    kind?: string;
  };
  durationMs: number;
  httpStatus: number;
  statusText?: string;
  responseHeaders: Record<string, string>;
  rawResponseHeaders: string;
  contentType: string;
  rawResponseSnippet: string;
  isJsonContentType: boolean;
  isHtmlBody: boolean;
  isValidJson: boolean;
  diagnosis: string;
}

const MAX_DIAGNOSTIC_ENTRIES = 50;
const diagnosticEntries: UploadDiagnosticEntry[] = [];

function redactHeaderValue(name: string, value: string): string {
  const lower = name.toLowerCase();
  if (lower === 'authorization' || lower === 'x-api-key' || lower === 'cookie') {
    const prefix = value.split(' ')[0] || '';
    if (lower === 'authorization' && prefix) {
      return `${prefix} [REDACTED len=${Math.max(0, value.length - prefix.length - 1)}]`;
    }
    return `[REDACTED len=${value.length}]`;
  }
  return value;
}

export function sanitizeHeadersMap(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers || {})) {
    out[k] = redactHeaderValue(k, String(v ?? ''));
  }
  return out;
}

export function parseRawXhrResponseHeaders(raw: string): Record<string, string> {
  const map: Record<string, string> = {};
  if (!raw) return map;
  for (const line of raw.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    if (key) {
      map[key] = map[key] ? `${map[key]}, ${val}` : val;
    }
  }
  return map;
}

export function parseFetchResponseHeaders(headers: Headers): {
  map: Record<string, string>;
  raw: string;
} {
  const map: Record<string, string> = {};
  const lines: string[] = [];
  headers.forEach((val, key) => {
    map[key.toLowerCase()] = val;
    lines.push(`${key}: ${val}`);
  });
  return { map, raw: lines.join('\r\n') };
}

export function diagnoseUploadHttpResponse(params: {
  status: number;
  contentType: string;
  rawText: string;
  responseHeaders: Record<string, string>;
}): {
  isJsonContentType: boolean;
  isHtmlBody: boolean;
  isValidJson: boolean;
  diagnosis: string;
} {
  const ct = (params.contentType || '').toLowerCase();
  const trimmed = (params.rawText || '').trim();
  const isJsonContentType = ct.includes('application/json') || ct.includes('+json');
  const isHtmlBody = ct.includes('text/html') || trimmed.startsWith('<');

  let isValidJson = false;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      JSON.parse(trimmed);
      isValidJson = true;
    } catch {
      isValidJson = false;
    }
  }

  if (params.status === 0) {
    return {
      isJsonContentType,
      isHtmlBody,
      isValidJson,
      diagnosis: 'Network error, request aborted, or blocked before receiving an HTTP response.',
    };
  }

  if (params.status === 404 && !isValidJson) {
    const isVercel = Boolean(params.responseHeaders['x-vercel-error'] || params.responseHeaders['x-vercel-id']);
    return {
      isJsonContentType,
      isHtmlBody,
      isValidJson,
      diagnosis: isVercel
        ? `Vercel returned HTTP 404 (${params.responseHeaders['x-vercel-error'] || 'NOT_FOUND'}) with ${ct || 'text/plain'} — serverless API route is not deployed or missing rewrite.`
        : `Endpoint returned HTTP 404 with non-JSON (${ct || 'unknown content-type'}).`,
    };
  }

  if (params.status === 413 && !isValidJson) {
    return {
      isJsonContentType,
      isHtmlBody,
      isValidJson,
      diagnosis: `Payload rejected with HTTP 413 (${ct || 'text/plain'}) by reverse proxy / serverless gateway before reaching backend handler.`,
    };
  }

  if (params.status === 403 && isHtmlBody) {
    return {
      isJsonContentType,
      isHtmlBody,
      isValidJson,
      diagnosis: 'Reverse proxy intercepted HTTP 403 and returned an HTML error page instead of JSON.',
    };
  }

  if (isHtmlBody) {
    if (trimmed.includes('__cookie_check') || trimmed.includes('_aistudio-iframe')) {
      return {
        isJsonContentType,
        isHtmlBody,
        isValidJson,
        diagnosis: 'Hosting preview auth proxy returned an HTML cookie-check redirect instead of JSON.',
      };
    }
    return {
      isJsonContentType,
      isHtmlBody,
      isValidJson,
      diagnosis: `Server returned HTML (HTTP ${params.status}, likely SPA index.html fallback or gateway error page) instead of JSON.`,
    };
  }

  if (!trimmed) {
    return {
      isJsonContentType,
      isHtmlBody,
      isValidJson: false,
      diagnosis: `Server returned an empty response body for HTTP ${params.status}.`,
    };
  }

  if (!isValidJson) {
    return {
      isJsonContentType,
      isHtmlBody,
      isValidJson: false,
      diagnosis: `Server returned malformed or non-JSON text (HTTP ${params.status}, Content-Type: ${ct || 'none'}).`,
    };
  }

  return {
    isJsonContentType,
    isHtmlBody,
    isValidJson: true,
    diagnosis:
      params.status >= 200 && params.status < 300
        ? 'Valid JSON upload response received.'
        : `Server returned structured JSON error (HTTP ${params.status}).`,
  };
}

export function logUploadDiagnostic(
  entryInput: Omit<
    UploadDiagnosticEntry,
    'id' | 'timestamp' | 'isJsonContentType' | 'isHtmlBody' | 'isValidJson' | 'diagnosis' | 'requestHeaders'
  > & { requestHeaders: Record<string, string> }
): UploadDiagnosticEntry {
  const analysis = diagnoseUploadHttpResponse({
    status: entryInput.httpStatus,
    contentType: entryInput.contentType,
    rawText: entryInput.rawResponseSnippet,
    responseHeaders: entryInput.responseHeaders,
  });

  const entry: UploadDiagnosticEntry = {
    id: `diag_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    transport: entryInput.transport,
    method: entryInput.method,
    url: entryInput.url,
    attempt: entryInput.attempt,
    requestHeaders: sanitizeHeadersMap(entryInput.requestHeaders),
    payloadSummary: entryInput.payloadSummary,
    durationMs: Math.round(entryInput.durationMs),
    httpStatus: entryInput.httpStatus,
    statusText: entryInput.statusText,
    responseHeaders: entryInput.responseHeaders,
    rawResponseHeaders: entryInput.rawResponseHeaders,
    contentType: entryInput.contentType,
    rawResponseSnippet: entryInput.rawResponseSnippet.slice(0, 1200),
    ...analysis,
  };

  diagnosticEntries.unshift(entry);
  if (diagnosticEntries.length > MAX_DIAGNOSTIC_ENTRIES) {
    diagnosticEntries.length = MAX_DIAGNOSTIC_ENTRIES;
  }

  if (typeof console !== 'undefined') {
    const failed = entry.httpStatus === 0 || entry.httpStatus >= 400 || !entry.isValidJson;
    const tag = `[UploadDiagnostics] ${entry.transport.toUpperCase()} ${entry.method} ${entry.url} -> HTTP ${entry.httpStatus} (${entry.contentType || 'no content-type'})`;
    if (failed) {
      console.groupCollapsed?.(tag);
      console.error('Diagnosis:', entry.diagnosis);
      console.info('Payload Summary:', entry.payloadSummary);
      console.info('Request Headers (sanitized):', entry.requestHeaders);
      console.info('Raw Response Headers:\n' + (entry.rawResponseHeaders || '(none)'));
      console.info('Raw Response Body Snippet:\n' + (entry.rawResponseSnippet || '(empty)'));
      console.groupEnd?.();
    } else {
      console.info(tag, {
        durationMs: entry.durationMs,
        requestHeaders: entry.requestHeaders,
        responseHeaders: entry.responseHeaders,
      });
    }
  }

  return entry;
}

export function getUploadDiagnostics(): UploadDiagnosticEntry[] {
  return [...diagnosticEntries];
}

export function getLatestUploadDiagnosticFailure(): UploadDiagnosticEntry | null {
  return (
    diagnosticEntries.find((e) => e.httpStatus === 0 || e.httpStatus >= 400 || !e.isValidJson) ||
    null
  );
}

export function clearUploadDiagnostics(): void {
  diagnosticEntries.length = 0;
}

// Expose safe read-only diagnostic inspector on window for live DevTools debugging
if (typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).__nikzorahUploadDiagnostics = {
    getEntries: getUploadDiagnostics,
    getLatestFailure: getLatestUploadDiagnosticFailure,
    clear: clearUploadDiagnostics,
    exportJson: () => JSON.stringify(diagnosticEntries, null, 2),
  };
}
