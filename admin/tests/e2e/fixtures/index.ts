// Shared e2e helpers (research R19). The mock is reset before every test; `/_mock/*` is used
// only here, never by the app (FR-039).
import { test as base, expect, type Page } from '@playwright/test';
import WebSocket from 'ws';

export const MOCK = 'http://localhost:8080/api/v1';
export const PASSWORD = 'demo';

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

/** Sign in through the API (shares the browser context's cookies), then open `path`. */
export async function loginAs(page: Page, username: Username | string, path = ''): Promise<void> {
  const res = await page.request.post('/api/v1/auth/login', { data: { username, password: PASSWORD } });
  expect(res.ok(), `login ${username}`).toBeTruthy();
  await page.goto(path);
}

/** Sign in through the form, as a user would. */
export async function signInWithForm(page: Page, username: string, password = PASSWORD): Promise<void> {
  await page.locator('input[name=username]').fill(username);
  await page.locator('input[name=password]').fill(password);
  await page.locator('form button[type=submit]').click();
}

export interface WsClient {
  messages: { type: string; data?: unknown; id?: number }[];
  /** Resolves with the first message (already received or coming) of this type that matches. */
  waitFor(type: string, match?: (m: { data?: unknown }) => boolean, timeoutMs?: number): Promise<{ type: string; data?: unknown }>;
  close(): void;
}

/** A device or dashboard WebSocket client against the mock (as a TV, a kiosk…). */
export function openWs(client: 'display' | 'kiosk' | 'dashboard', branchId = 'br_central', extra: Record<string, string> = {}): Promise<WsClient> {
  const q = new URLSearchParams({ client, branchId, ...extra });
  const ws = new WebSocket(`ws://localhost:8080/api/v1/ws?${q}`);
  const messages: WsClient['messages'] = [];
  const waiters = new Set<() => void>();
  ws.on('message', (raw) => {
    messages.push(JSON.parse(String(raw)));
    for (const w of [...waiters]) w();
  });
  const api: WsClient = {
    messages,
    waitFor(type, match = () => true, timeoutMs = 5000) {
      return new Promise((resolve, reject) => {
        const check = () => {
          const m = messages.find((x) => x.type === type && match(x));
          if (m) {
            waiters.delete(check);
            clearTimeout(timer);
            resolve(m);
          }
        };
        const timer = setTimeout(() => {
          waiters.delete(check);
          reject(new Error(`no ${type} within ${timeoutMs} ms`));
        }, timeoutMs);
        waiters.add(check);
        check();
      });
    },
    close: () => ws.close(),
  };
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve(api));
    ws.once('error', reject);
  });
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
