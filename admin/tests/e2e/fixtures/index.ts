// Shared e2e helpers (research R19). The mock is reset before every test; `/_mock/*` is used
// only here, never by the app (FR-039).
import { test as base, expect, type APIResponse, type Page } from '@playwright/test';

/** The mock serves the API at its root, as the Go API does (contracts/README.md §2). */
export const MOCK = 'http://localhost:8080';
export const PASSWORD = 'demo';
/** Where the app keeps its Bearer token (src/lib/auth/token.ts). */
export const TOKEN_KEY = 'bq.admin.token';

/** Seeded users (contracts/mock-server/src/seed.mjs). */
export const USERS = {
  super: { role: 'superadmin', branches: ['br_central', 'br_east'] },
  admin: { role: 'bank_admin', branches: ['br_central', 'br_east'] },
  manager: { role: 'branch_manager', branches: ['br_central'] },
  manager2: { role: 'branch_manager', branches: ['br_east'] },
  viewer: { role: 'viewer', branches: ['br_central'] },
  agent1: { role: 'agent', branches: ['br_central'] },
} as const;
export type Username = keyof typeof USERS;

export async function resetMock(): Promise<void> {
  const res = await fetch(`${MOCK}/_mock/reset`, { method: 'POST' });
  if (!res.ok) throw new Error(`mock reset failed: ${res.status}`);
}

/** POST /auth/login against the mock: the Bearer token and its expiry. */
export async function tokenFor(username: string, password = PASSWORD): Promise<{ token: string; expires_at: string }> {
  const res = await fetch(`${MOCK}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) });
  expect(res.ok, `login ${username}`).toBeTruthy();
  return (await res.json()) as { token: string; expires_at: string };
}

/** `Authorization` header of a user, for requests made outside the browser. */
export async function bearer(username: string): Promise<{ authorization: string }> {
  return { authorization: `Bearer ${(await tokenFor(username)).token}` };
}

/** Put a token in the app's storage, from a blank page of the app's origin (the app does not start). */
async function storeToken(page: Page, value: { token: string; expires_at: string }): Promise<void> {
  const blank = '**/__e2e_blank';
  await page.route(blank, (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>blank</title>' }));
  await page.goto('__e2e_blank');
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [TOKEN_KEY, JSON.stringify({ token: value.token, expiresAt: value.expires_at })] as const);
  await page.unroute(blank);
}

/** Sign in through the API (the token goes where the app keeps it), then open `path`. */
export async function loginAs(page: Page, username: Username | string, path = ''): Promise<void> {
  await storeToken(page, await tokenFor(username));
  await page.goto(path);
}

/** Sign in through the form, as a user would. */
export async function signInWithForm(page: Page, username: string, password = PASSWORD): Promise<void> {
  await page.locator('input[name=username]').fill(username);
  await page.locator('input[name=password]').fill(password);
  await page.locator('form button[type=submit]').click();
}

type RequestOptions = { data?: unknown; headers?: Record<string, string>; multipart?: Record<string, unknown> };
type Method = (url: string, opts?: RequestOptions) => Promise<APIResponse>;

/**
 * REST calls with the session of the page (the token the app holds now), through the dev
 * server's proxy: `apiOf(page).get('/settings?scope=global')`.
 */
export function apiOf(page: Page): { get: Method; post: Method; patch: Method; put: Method; delete: Method } {
  const withToken = (m: 'get' | 'post' | 'patch' | 'put' | 'delete'): Method => async (url, opts = {}) => {
    const stored = await page.evaluate((k) => localStorage.getItem(k), TOKEN_KEY).catch(() => null);
    const token = stored ? (JSON.parse(stored) as { token: string }).token : null;
    const headers = { ...opts.headers, ...(token && { authorization: `Bearer ${token}` }) };
    return page.request[m](url.startsWith('/') ? url : `/${url}`, { ...opts, headers } as never);
  };
  return { get: withToken('get'), post: withToken('post'), patch: withToken('patch'), put: withToken('put'), delete: withToken('delete') };
}

/** What GET /live answers (events.schema.json#/$defs/Live), loosely typed for the tests. */
export interface LiveAnswer {
  settings: Record<string, unknown>;
  texts: Record<string, Record<string, string>>;
  assets: { id: string; name: string }[];
  services: { id: string; code: string; active: boolean; name: Record<string, string>; icon: string | null; color: string | null }[];
  playlist?: { name: string; items: { weight: number }[] } | null;
  commands?: { id: string; command: string }[];
  [k: string]: unknown;
}

export interface LiveClient {
  /** Table names seen on /events, in order. */
  events: string[];
  /** GET /live now. */
  live(): Promise<LiveAnswer>;
  /** Read /live on each event until `match` holds; the matching answer. */
  until(match: (l: LiveAnswer) => boolean, timeoutMs?: number): Promise<LiveAnswer>;
  /** Resolves once /events names this table (after this call, or already seen since `mark`). */
  waitFor(name: string, timeoutMs?: number): Promise<void>;
  /** Forget the events seen so far. */
  mark(): void;
  close(): void;
}

/**
 * A device or dashboard against the mock as the Go API clients work: GET /events (a display
 * streams with ?monitor=<displayKey>, which keeps it online) and GET /live read on demand.
 */
export async function openLive(client: 'display' | 'kiosk' | 'dashboard', branchId = 'br_central', extra: { displayKey?: string; as?: string } = {}): Promise<LiveClient> {
  const headers: Record<string, string> = extra.as ? await bearer(extra.as) : { 'x-device-name': 'e2e', 'x-app-version': '0.0.1' };
  const q = new URLSearchParams({ client, branchId, ...(extra.displayKey && { displayKey: extra.displayKey }) });
  const ac = new AbortController();
  const res = await fetch(`${MOCK}/events${extra.displayKey ? `?monitor=${encodeURIComponent(extra.displayKey)}` : ''}`, { headers, signal: ac.signal });
  expect(res.status).toBe(200);
  const events: string[] = [];
  let from = 0;
  const waiters = new Set<() => void>();
  void (async () => {
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        buffer += decoder.decode(chunk, { stream: true });
        let end;
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          const name = /^event: (.+)$/m.exec(buffer.slice(0, end))?.[1];
          buffer = buffer.slice(end + 2);
          if (name) events.push(name);
          for (const w of [...waiters]) w();
        }
      }
    } catch {
      /* closed */
    }
  })();
  const nextEvent = (timeoutMs: number) => new Promise<boolean>((resolve) => {
    const w = () => (clearTimeout(t), waiters.delete(w), resolve(true));
    const t = setTimeout(() => (waiters.delete(w), resolve(false)), timeoutMs);
    waiters.add(w);
  });
  const c: LiveClient = {
    events,
    async live() {
      const r = await fetch(`${MOCK}/live?${q}`, { headers });
      expect(r.status, `GET /live?${q}`).toBe(200);
      return (await r.json()) as LiveAnswer;
    },
    async until(match, timeoutMs = 3000) {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const l = await c.live();
        if (match(l)) return l;
        const left = deadline - Date.now();
        if (left <= 0 || !(await nextEvent(left))) throw new Error(`/live never matched within ${timeoutMs} ms (events: ${events.join(', ')})`);
      }
    },
    async waitFor(name, timeoutMs = 3000) {
      const deadline = Date.now() + timeoutMs;
      while (!events.slice(from).includes(name)) {
        const left = deadline - Date.now();
        if (left <= 0 || !(await nextEvent(left))) throw new Error(`no ${name} within ${timeoutMs} ms`);
      }
      from = events.lastIndexOf(name) + 1;
    },
    mark() {
      from = events.length;
    },
    close: () => ac.abort(),
  };
  await c.live(); // as a device does on connect (a display registers with this read)
  return c;
}

/** `test` with the mock reset before each test. */
export const test = base.extend<{ resetBefore: void }>({
  resetBefore: [
    async ({}, use) => {
      await resetMock();
      await use();
    },
    { auto: true },
  ],
});

export { expect };
