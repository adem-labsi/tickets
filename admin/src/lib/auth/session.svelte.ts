// Who is signed in, which branches they reach and which one is selected (data-model §1,
// research R5). Boot reads GET /auth/me and GET /branches. A 401 anywhere sends the user to
// sign-in and brings them back afterwards; a 403 refreshes the session.
import { goto } from '$app/navigation';
import { base } from '$app/paths';
import { api, call, setAuthHooks } from '$lib/api/client';
import { ApiError } from '$lib/api/errors';
import type { Branch, User } from '$lib/api/types';
import { applyDefaultLanguage, t } from '$lib/i18n/index.svelte';
import { branchStore } from '$lib/live/branchStore.svelte';
import { serverClock } from '$lib/time/serverClock';
import { toasts } from '$lib/ui/toast.svelte';
import { canOpen, routeOf } from './permissions';
import { clearToken, getToken, setToken } from './token';

export const BRANCH_STORAGE_KEY = 'bq.admin.branch';

// ------------------------------------------------------------------ pure rules (tested)

/** URL `?branch=`, then the last one used on this browser, then the first; null when none. */
export function pickBranch(branches: readonly Pick<Branch, 'id'>[], fromUrl: string | null, stored: string | null): string | null {
  const ids = branches.map((b) => b.id);
  if (fromUrl && ids.includes(fromUrl)) return fromUrl;
  if (stored && ids.includes(stored)) return stored;
  return ids[0] ?? null;
}

/** The current branch is gone from the user's access: the next one in the list, else null. */
export function branchAfterLoss(before: readonly Pick<Branch, 'id'>[], after: readonly Pick<Branch, 'id'>[], current: string | null): string | null {
  const ids = after.map((b) => b.id);
  if (current && ids.includes(current)) return current;
  const i = current ? before.findIndex((b) => b.id === current) : -1;
  const next = before.slice(i + 1).find((b) => ids.includes(b.id));
  return next?.id ?? ids[0] ?? null;
}

/** A `next` value is followed only if it is a path inside the dashboard. */
export function safeNext(next: string | null | undefined): string | null {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return null;
  if (next === '/login' || next.startsWith('/login?')) return null;
  return next;
}

/** Where to go after signing in. */
export function landing(user: Pick<User, 'role'>, next: string | null, branchId: string | null): string {
  if (user.role === 'agent') return '/agent';
  const n = safeNext(next);
  if (n && canOpen(user.role, n.split('?')[0]!)) return n;
  return branchId ? `/live?branch=${encodeURIComponent(branchId)}` : '/no-branch';
}

/** The current location without the base path, e.g. `/live?branch=br_central`. */
export function currentPath(loc: Pick<Location, 'pathname' | 'search'> = location): string {
  const p = loc.pathname.startsWith(base) ? loc.pathname.slice(base.length) : loc.pathname;
  return (p || '/') + loc.search;
}

// ------------------------------------------------------------------ state

class SessionState {
  user = $state<User | null>(null);
  branches = $state<Branch[]>([]);
  selectedBranchId = $state<string | null>(null);
  /** Set when a 401 sent the user to sign-in. */
  returnTo = $state<string | null>(null);
  booted = $state(false);

  get selectedBranch(): Branch | null {
    return this.branches.find((b) => b.id === this.selectedBranchId) ?? null;
  }
}

export const session = new SessionState();

function storedBranch(): string | null {
  try {
    return localStorage.getItem(BRANCH_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** SvelteKit's `fetch` when called from a load function. */
type Fetch = typeof globalThis.fetch;

async function loadBranches(fetch?: Fetch): Promise<Branch[]> {
  const list = await call(api.GET('/branches', { fetch }), { quiet: true });
  return list.items;
}

let booting: Promise<void> | null = null;

/** Server time before the first read of /live: GET /health, round trip split in two (R7). */
async function readServerClock(fetch?: Fetch): Promise<void> {
  const sentAt = Date.now();
  try {
    const h = await call(api.GET('/health', { fetch }), { quiet: true });
    serverClock.update(h.serverTime, Date.now(), sentAt);
  } catch {
    /* /live will set it */
  }
}

/** Read the session once at start-up (called by the root layout). */
export function boot(fetch?: Fetch): Promise<void> {
  booting ??= (async () => {
    wireHooks();
    void readServerClock(fetch);
    try {
      if (!getToken()) throw new ApiError(401, 'unauthorized', 'no token');
      session.user = await call(api.GET('/auth/me', { fetch }), { quiet: true });
      session.branches = await loadBranches(fetch);
      verifiedAt = Date.now();
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 401)) console.warn('session boot', e);
      else clearToken();
      session.user = null;
      session.branches = [];
    }
    session.booted = true;
  })();
  return booting;
}

/**
 * Check the session is still alive before a navigation (US1 AS6: "when they do anything").
 * Returns false when it is gone; an unreachable server keeps the last known session.
 */
let verifiedAt = 0;

export async function verify(fetch?: Fetch): Promise<boolean> {
  if (!session.user) return false;
  if (Date.now() - verifiedAt < 1000) return true;
  try {
    session.user = await call(api.GET('/auth/me', { fetch }), { quiet: true });
    verifiedAt = Date.now();
    return true;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      forget();
      return false;
    }
    return true;
  }
}

/** Re-read the user and branches (after a 403 and after each reconnect of /events, R5). */
export async function refresh(): Promise<void> {
  if (!session.user) return;
  try {
    const user = await call(api.GET('/auth/me'), { quiet: true });
    const branches = await loadBranches();
    const before = session.branches;
    session.user = user;
    session.branches = branches;
    const next = branchAfterLoss(before, branches, session.selectedBranchId);
    const path = location.pathname.slice(base.length) || '/';
    if (next !== session.selectedBranchId) {
      if (!next) await goto(`${base}/no-branch`);
      else await goto(`${base}${routeOf(path)?.branchScoped ? path : '/live'}?branch=${encodeURIComponent(next)}`);
    } else if (!canOpen(user.role, path)) {
      await goto(`${base}/`);
    }
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) unauthorized();
  }
}

/** Follow a branch: URL is the caller's job; this keeps it on this browser and opens its live updates. */
export function selectBranch(id: string | null): void {
  session.selectedBranchId = id;
  if (id) {
    try {
      localStorage.setItem(BRANCH_STORAGE_KEY, id);
    } catch {
      /* private mode */
    }
  }
  branchStore.select(id);
}

export function branchFor(fromUrl: string | null): string | null {
  return pickBranch(session.branches, fromUrl, storedBranch());
}

export async function signIn(username: string, password: string): Promise<User> {
  const { token, expires_at, user } = await call(api.POST('/auth/login', { body: { username, password } }), { quiet: true });
  setToken(token, expires_at);
  session.user = user;
  session.branches = user.role === 'agent' ? [] : await loadBranches();
  verifiedAt = Date.now();
  return user;
}

export async function signOut(): Promise<void> {
  try {
    await call(api.POST('/auth/logout'), { quiet: true });
  } catch {
    /* the session is dropped locally anyway */
  }
  forget();
  session.returnTo = null;
  await goto(`${base}/login`);
}

function forget(): void {
  clearToken();
  session.user = null;
  session.branches = [];
  session.selectedBranchId = null;
  branchStore.stop();
}

/** The session is gone (401): sign-in, then back to this page. */
export function unauthorized(): void {
  if (!session.user && location.pathname.startsWith(`${base}/login`)) return;
  const here = currentPath();
  forget();
  session.returnTo = safeNext(here);
  void goto(`${base}/login${session.returnTo ? `?next=${encodeURIComponent(session.returnTo)}` : ''}`);
}

function wireHooks(): void {
  setAuthHooks({
    onUnauthorized: unauthorized,
    onForbidden: () => {
      toasts.push('error', t('error.forbidden'));
      void refresh();
    },
  });
  branchStore.setHooks({
    onUnauthorized: unauthorized,
    onReconnected: () => void refresh(),
    onLive: (store) => applyDefaultLanguage(store.data?.settings['ui.defaultLanguage']),
  });
}
