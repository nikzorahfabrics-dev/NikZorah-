import { getOptionalAppCheckHeader } from './firebase';

export async function getAppCheckHeaders(): Promise<Record<string, string>> {
  return getOptionalAppCheckHeader();
}

export async function apiFetch(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  const appCheckHeaders = await getOptionalAppCheckHeader();
  const headers = new Headers(init.headers);
  for (const [k, v] of Object.entries(appCheckHeaders)) {
    if (v && !headers.has(k)) {
      headers.set(k, v);
    }
  }
  return fetch(input, {
    ...init,
    credentials: init.credentials ?? 'same-origin',
    headers,
  });
}
