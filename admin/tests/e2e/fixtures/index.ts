// Shared e2e helpers (research R19). The Go API is reset before every test; `/_test/*` is used
// only here, never by the app (FR-039).
import { test as base, expect, type APIResponse, type Page } from '@playwright/test';

/** The Go API, started with BQ_DEV_ENDPOINTS=1 for the /_test/ endpoints (golang/internal/handler/dev.go). */
export const MOCK = process.env.BQ_API_URL ?? 'http://localhost:8080';
export const PASSWORD = 'demo';
/** Where the app keeps its Bearer token (src/lib/auth/token.ts). */
export const TOKEN_KEY = 'bq.admin.token';

/** Seeded users (golang/internal/handler/dev.go): branch 1 central, 2 east. */
export const USERS = {
  super: { role: 'superadmin', branches: [1, 2] },
  admin: { role: 'bank_admin', branches: [1, 2] },
  manager: { role: 'branch_manager', branches: [1] },
  manager2: { role: 'branch_manager', branches: [2] },
  viewer: { role: 'viewer', branches: [1] },
  agent1: { role: 'agent', branches: [1] },
} as const;
export type username = keyof typeof USERS;

/** Empty the database and load the demo data (POST /_test/reset). */
export async function reset_mock(): Promise<void> {
  const res = await fetch(`${MOCK}/_test/reset`, { method: 'POST' });
  if (!res.ok) throw new Error(`reset failed: ${res.status} (is the Go API running with BQ_DEV_ENDPOINTS=1?)`);
}

/** POST /auth/login against the mock: the Bearer token and its expiry. */
export async function token_for(username: string, password = PASSWORD): Promise<{ token: string; expires_at: string }> {
  const res = await fetch(`${MOCK}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) });
  expect(res.ok, `login ${username}`).toBeTruthy();
  return (await res.json()) as { token: string; expires_at: string };
}

/** `Authorization` header of a user, for requests made outside the browser. */
export async function bearer(username: string): Promise<{ authorization: string }> {
  return { authorization: `Bearer ${(await token_for(username)).token}` };
}

/** Put a token in the app's storage, from a blank page of the app's origin (the app does not start). */
async function store_token(page: Page, value: { token: string; expires_at: string }): Promise<void> {
  const blank = '**/__e2e_blank';
  await page.route(blank, (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>blank</title>' }));
  await page.goto('__e2e_blank');
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [TOKEN_KEY, JSON.stringify({ token: value.token, expires_at: value.expires_at })] as const);
  await page.unroute(blank);
}

/** Sign in through the API (the token goes where the app keeps it), then open `path`. */
export async function login_as(page: Page, username: username | string, path = ''): Promise<void> {
  await store_token(page, await token_for(username));
  await page.goto(path);
}

/** Sign in through the form, as a user would. */
export async function sign_in_with_form(page: Page, username: string, password = PASSWORD): Promise<void> {
  await page.locator('input[name=username]').fill(username);
  await page.locator('input[name=password]').fill(password);
  await page.locator('form button[type=submit]').click();
}

type request_options = { data?: unknown; headers?: Record<string, string>; multipart?: Record<string, unknown> };
type method = (url: string, opts?: request_options) => Promise<APIResponse>;

/**
 * REST calls with the session of the page (the token the app holds now), through the dev
 * server's proxy: `api_of(page).get('/settings?scope=global')`.
 */
export function api_of(page: Page): { get: method; post: method; patch: method; put: method; delete: method } {
  const with_token = (m: 'get' | 'post' | 'patch' | 'put' | 'delete'): method => async (url, opts = {}) => {
    const stored = await page.evaluate((k) => localStorage.getItem(k), TOKEN_KEY).catch(() => null);
    const token = stored ? (JSON.parse(stored) as { token: string }).token : null;
    const headers = { ...opts.headers, ...(token && { authorization: `Bearer ${token}` }) };
    return page.request[m](url.startsWith('/') ? url : `/${url}`, { ...opts, headers } as never);
  };
  return { get: with_token('get'), post: with_token('post'), patch: with_token('patch'), put: with_token('put'), delete: with_token('delete') };
}

/** What GET /live answers (events.schema.json#/$defs/Live), loosely typed for the tests. */
export interface live_answer {
  settings: Record<string, unknown>;
  texts: Record<string, Record<string, string>>;
  assets: { id: string; name: string }[];
  services: { id: string; code: string; active: boolean; name: Record<string, string>; icon: string | null; color: string | null }[];
  playlist?: { name: string; items: { weight: number }[] } | null;
  commands?: { id: string; command: string }[];
  [k: string]: unknown;
}

export interface live_client {
  /** Table names seen on /events, in order. */
  events: string[];
  /** GET /live now. */
  live(): Promise<live_answer>;
  /** Read /live on each event until `match` holds; the matching answer. */
  until(match: (l: live_answer) => boolean, timeout_ms?: number): Promise<live_answer>;
  /** Resolves once /events names this table (after this call, or already seen since `mark`). */
  wait_for(name: string, timeout_ms?: number): Promise<void>;
  /** Forget the events seen so far. */
  mark(): void;
  close(): void;
}

/**
 * A device or dashboard against the mock as the Go API clients work: GET /events (a display
 * streams with ?monitor=<display_key>, which keeps it online) and GET /live read on demand.
 */
export async function open_live(client: 'display' | 'kiosk' | 'dashboard', branch_id = 1, extra: { display_key?: string; as?: string } = {}): Promise<live_client> {
  const headers: Record<string, string> = extra.as ? await bearer(extra.as) : { 'x-device-name': 'e2e', 'x-app-version': '0.0.1' };
  const q = new URLSearchParams({ client, branch_id: String(branch_id), ...(extra.display_key && { display_key: extra.display_key }) });
  const ac = new AbortController();
  const res = await fetch(`${MOCK}/events${extra.display_key ? `?monitor=${encodeURIComponent(extra.display_key)}` : ''}`, { headers, signal: ac.signal });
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
  const next_event = (timeout_ms: number) => new Promise<boolean>((resolve) => {
    const w = () => (clearTimeout(t), waiters.delete(w), resolve(true));
    const t = setTimeout(() => (waiters.delete(w), resolve(false)), timeout_ms);
    waiters.add(w);
  });
  const c: live_client = {
    events,
    async live() {
      const r = await fetch(`${MOCK}/live?${q}`, { headers });
      expect(r.status, `GET /live?${q}`).toBe(200);
      return (await r.json()) as live_answer;
    },
    async until(match, timeout_ms = 3000) {
      const deadline = Date.now() + timeout_ms;
      for (;;) {
        const seen = events.length;
        const l = await c.live();
        if (match(l)) return l;
        // An event that came during the read may be about a change the read missed: read again.
        if (events.length > seen) continue;
        const left = deadline - Date.now();
        if (left <= 0 || !(await next_event(left))) throw new Error(`/live never matched within ${timeout_ms} ms (events: ${events.join(', ')})`);
      }
    },
    async wait_for(name, timeout_ms = 3000) {
      const deadline = Date.now() + timeout_ms;
      while (!events.slice(from).includes(name)) {
        const left = deadline - Date.now();
        if (left <= 0 || !(await next_event(left))) throw new Error(`no ${name} within ${timeout_ms} ms`);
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
export const test = base.extend<{ reset_before: void }>({
  reset_before: [
    async ({}, use) => {
      await reset_mock();
      await use();
    },
    { auto: true },
  ],
});

export { expect };
