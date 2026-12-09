// Who is signed in, which branches they reach and which one is selected (data-model §1,
// research R5). Boot reads GET /auth/me and GET /branches. A 401 anywhere sends the user to
// sign-in and brings them back afterwards; a 403 refreshes the session.
import { goto } from '$app/navigation';
import { base } from '$app/paths';
import { api, call, set_auth_hooks } from '$lib/api/client';
import { api_error } from '$lib/api/errors';
import type { branch_t, user } from '$lib/api/types';
import { apply_default_language, t } from '$lib/i18n/index.svelte';
import { branch_store } from '$lib/live/branch_store.svelte';
import { server_clock } from '$lib/time/server_clock';
import { toasts } from '$lib/ui/toast.svelte';
import { can_open, route_of } from './permissions';
import { clear_token, get_token, set_token } from './token';

export const BRANCH_STORAGE_KEY = 'bq.admin.branch';

// ------------------------------------------------------------------ pure rules (tested)

/** A branch id from a URL or localStorage (`"3"`), or null when it is not one. */
export function id_of(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** URL `?branch=`, then the last one used on this browser, then the first; null when none. */
export function pick_branch(branches: readonly Pick<branch_t, 'id'>[], from_url: string | null, stored: string | null): number | null {
  const ids = branches.map((b) => b.id);
  const from = id_of(from_url);
  if (from !== null && ids.includes(from)) return from;
  const kept = id_of(stored);
  if (kept !== null && ids.includes(kept)) return kept;
  return ids[0] ?? null;
}

/** The current branch is gone from the user's access: the next one in the list, else null. */
export function branch_after_loss(before: readonly Pick<branch_t, 'id'>[], after: readonly Pick<branch_t, 'id'>[], current: number | null): number | null {
  const ids = after.map((b) => b.id);
  if (current && ids.includes(current)) return current;
  const i = current ? before.findIndex((b) => b.id === current) : -1;
  const next = before.slice(i + 1).find((b) => ids.includes(b.id));
  return next?.id ?? ids[0] ?? null;
}

/** A `next` value is followed only if it is a path inside the dashboard. */
export function safe_next(next: string | null | undefined): string | null {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return null;
  if (next === '/login' || next.startsWith('/login?')) return null;
  return next;
}

/** Where to go after signing in. */
export function landing(user: Pick<user, 'role'>, next: string | null, branch_id: number | null): string {
  if (user.role === 'agent') return '/agent';
  const n = safe_next(next);
  if (n && can_open(user.role, n.split('?')[0]!)) return n;
  return branch_id ? `/live?branch=${encodeURIComponent(branch_id)}` : '/no-branch';
}

/** The current location without the base path, e.g. `/live?branch=br_central`. */
export function current_path(loc: Pick<Location, 'pathname' | 'search'> = location): string {
  const p = loc.pathname.startsWith(base) ? loc.pathname.slice(base.length) : loc.pathname;
  return (p || '/') + loc.search;
}

// ------------------------------------------------------------------ state

class session_state {
  user = $state<user | null>(null);
  branches = $state<branch_t[]>([]);
  selected_branch_id = $state<number | null>(null);
  /** Set when a 401 sent the user to sign-in. */
  return_to = $state<string | null>(null);
  booted = $state(false);

  get selected_branch(): branch_t | null {
    return this.branches.find((b) => b.id === this.selected_branch_id) ?? null;
  }
}

export const session = new session_state();

function stored_branch(): string | null {
  try {
    return localStorage.getItem(BRANCH_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** SvelteKit's `fetch` when called from a load function. */
type fetch = typeof globalThis.fetch;

async function load_branches(fetch?: fetch): Promise<branch_t[]> {
  const list = await call(api.GET('/branches', { fetch }), { quiet: true });
  return list.items;
}

let booting: Promise<void> | null = null;

/** Server time before the first read of /live: GET /health, round trip split in two (R7). */
async function read_server_clock(fetch?: fetch): Promise<void> {
  const sent_at = Date.now();
  try {
    const h = await call(api.GET('/health', { fetch }), { quiet: true });
    server_clock.update(h.server_time, Date.now(), sent_at);
  } catch {
    /* /live will set it */
  }
}

/** Read the session once at start-up (called by the root layout). */
export function boot(fetch?: fetch): Promise<void> {
  booting ??= (async () => {
    wire_hooks();
    void read_server_clock(fetch);
    try {
      if (!get_token()) throw new api_error(401, 'unauthorized', 'no token');
      session.user = await call(api.GET('/auth/me', { fetch }), { quiet: true });
      session.branches = await load_branches(fetch);
      verified_at = Date.now();
    } catch (e) {
      if (!(e instanceof api_error && e.status === 401)) console.warn('session boot', e);
      else clear_token();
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
let verified_at = 0;

export async function verify(fetch?: fetch): Promise<boolean> {
  if (!session.user) return false;
  if (Date.now() - verified_at < 1000) return true;
  try {
    session.user = await call(api.GET('/auth/me', { fetch }), { quiet: true });
    verified_at = Date.now();
    return true;
  } catch (e) {
    if (e instanceof api_error && e.status === 401) {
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
    const branches = await load_branches();
    const before = session.branches;
    session.user = user;
    session.branches = branches;
    const next = branch_after_loss(before, branches, session.selected_branch_id);
    const path = location.pathname.slice(base.length) || '/';
    if (next !== session.selected_branch_id) {
      if (!next) await goto(`${base}/no-branch`);
      else await goto(`${base}${route_of(path)?.branch_scoped ? path : '/live'}?branch=${encodeURIComponent(next)}`);
    } else if (!can_open(user.role, path)) {
      await goto(`${base}/`);
    }
  } catch (e) {
    if (e instanceof api_error && e.status === 401) unauthorized();
  }
}

/** Follow a branch: URL is the caller's job; this keeps it on this browser and opens its live updates. */
export function select_branch(id: number | null): void {
  session.selected_branch_id = id;
  if (id !== null) {
    try {
      localStorage.setItem(BRANCH_STORAGE_KEY, String(id));
    } catch {
      /* private mode */
    }
  }
  branch_store.select(id);
}

export function branch_for(from_url: string | null): number | null {
  return pick_branch(session.branches, from_url, stored_branch());
}

export async function sign_in(username: string, password: string): Promise<user> {
  const { token, expires_at, user } = await call(api.POST('/auth/login', { body: { username, password } }), { quiet: true });
  set_token(token, expires_at);
  session.user = user;
  session.branches = await load_branches(); // agents too: the counter screen follows their branch
  verified_at = Date.now();
  return user;
}

export async function sign_out(): Promise<void> {
  try {
    await call(api.POST('/auth/logout'), { quiet: true });
  } catch {
    /* the session is dropped locally anyway */
  }
  forget();
  session.return_to = null;
  await goto(`${base}/login`);
}

function forget(): void {
  clear_token();
  session.user = null;
  session.branches = [];
  session.selected_branch_id = null;
  branch_store.stop();
}

/** The session is gone (401): sign-in, then back to this page. */
export function unauthorized(): void {
  if (!session.user && location.pathname.startsWith(`${base}/login`)) return;
  const here = current_path();
  forget();
  session.return_to = safe_next(here);
  void goto(`${base}/login${session.return_to ? `?next=${encodeURIComponent(session.return_to)}` : ''}`);
}

function wire_hooks(): void {
  set_auth_hooks({
    on_unauthorized: unauthorized,
    on_forbidden: () => {
      toasts.push('error', t('error.forbidden'));
      void refresh();
    },
  });
  branch_store.set_hooks({
    on_unauthorized: unauthorized,
    on_reconnected: () => void refresh(),
    on_live: (store) => apply_default_language(store.data?.settings['ui.default_language']),
  });
}
