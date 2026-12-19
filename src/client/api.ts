export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public body: Record<string, unknown>,
  ) {
    super(message);
  }
}

export async function api<T = any>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers: init.body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    credentials: 'same-origin',
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiError(String(body.error ?? `Request failed (${res.status})`), res.status, body);
  return body as T;
}

const NO_TEST_KEY = 'noTestAfterCreate';

function localFlag(key: string) {
  return {
    get: () => localStorage.getItem(key) === 'true',
    set: (on: boolean) => (on ? localStorage.setItem(key, 'true') : localStorage.removeItem(key)),
  };
}

/** Skip the test sign-in after account creation. */
export const noTestAfterCreate = localFlag(NO_TEST_KEY);

/** Set by the refresh flow so My Account can confirm success and signal the accepted credentials. */
export const REFRESHED_KEY = 'passkeyRefreshed';

/** Refresh every ES256 passkey on sign-in, even if its provider isn't on the refresh AAGUID list. */
export const alwaysRefreshEs256 = localFlag('alwaysRefreshES256');

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}
