// Live state of the selected branch (research R4, data-model §3): one socket per branch,
// status connecting / live / offline, last state kept while offline. Switching branch closes
// the socket and opens a new one. Pages subscribe to settings/texts/assets changes (R9).
import { API_BASE, api, call } from '$lib/api/client';
import { ApiError } from '$lib/api/errors';
import type { ServerMessage } from '$lib/api/types';
import { serverClock } from '$lib/time/serverClock';
import { reduce, type Effect, type LiveData } from './reducer';
import { openSocket, type AuthCheck, type LiveSocket, type SocketOptions } from './socket';

export type LiveStatus = 'connecting' | 'live' | 'offline';
type ChangeKind = 'settings.changed' | 'texts.changed' | 'assets.changed';
type ChangeListener = (keys: string[]) => void;

export interface BranchStoreHooks {
  onUnauthorized?: () => void;
  /** A snapshot arrived after the connection had been lost (refresh the session, R5). */
  onReconnected?: () => void;
  /** Called after each snapshot (today's tickets are read here, US2). */
  onSnapshot?: (store: BranchStore) => void;
}

export function socketUrl(branchId: string, loc: Pick<Location, 'protocol' | 'host'> = location): string {
  const proto = loc.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${loc.host}${API_BASE}/ws?client=dashboard&branchId=${encodeURIComponent(branchId)}`;
}

export const checkSession: AuthCheck = async () => {
  try {
    await call(api.GET('/auth/me'), { quiet: true });
    return 'ok';
  } catch (e) {
    return e instanceof ApiError && e.status === 401 ? 'unauthorized' : 'unreachable';
  }
};

export class BranchStore {
  branchId = $state<string | null>(null);
  status = $state<LiveStatus>('connecting');
  /** Server time (ms) when the connection was lost. */
  offlineSince = $state<number | null>(null);
  /** Replaced, never mutated: `$state.raw` keeps big lists out of deep proxies. */
  data = $state.raw<LiveData | null>(null);

  #socket: LiveSocket | null = null;
  #hadSnapshot = false;
  #wasDown = false;
  #listeners = new Map<ChangeKind, Set<ChangeListener>>();
  #hooks: BranchStoreHooks = {};
  #socketFactory: SocketOptions['createSocket'];
  #checkAuth: AuthCheck;

  constructor(opts: { createSocket?: SocketOptions['createSocket']; checkAuth?: AuthCheck } = {}) {
    this.#socketFactory = opts.createSocket;
    this.#checkAuth = opts.checkAuth ?? checkSession;
  }

  setHooks(hooks: BranchStoreHooks): void {
    this.#hooks = hooks;
  }

  /** Follow this branch (no-op if already followed); `null` stops. */
  select(branchId: string | null, url: (id: string) => string = socketUrl): void {
    if (branchId === this.branchId && (this.#socket || branchId === null)) return;
    this.stop();
    this.branchId = branchId;
    if (!branchId) return;
    this.status = 'connecting';
    this.#hadSnapshot = false;
    this.#wasDown = false;
    this.#socket = openSocket({
      url: url(branchId),
      createSocket: this.#socketFactory,
      checkAuth: this.#checkAuth,
      onMessage: (m) => this.#receive(m),
      onDown: () => {
        this.#wasDown = true;
        this.status = 'offline';
        this.offlineSince ??= serverClock.now();
      },
      onUnauthorized: () => this.#hooks.onUnauthorized?.(),
    });
  }

  stop(): void {
    this.#socket?.close();
    this.#socket = null;
    this.branchId = null;
    this.data = null;
    this.status = 'connecting';
    this.offlineSince = null;
  }

  resync(): void {
    this.#socket?.resync();
  }

  /** Replace the data (ticket loader, US2). */
  update(fn: (d: LiveData) => LiveData): void {
    if (this.data) this.data = fn(this.data);
  }

  /** Listen to a kind of change; returns the unsubscribe function. */
  on(kind: ChangeKind, fn: ChangeListener): () => void {
    let set = this.#listeners.get(kind);
    if (!set) this.#listeners.set(kind, (set = new Set()));
    set.add(fn);
    return () => set.delete(fn);
  }

  /** Apply one server message (also used by tests). */
  receive(msg: ServerMessage): void {
    this.#receive(msg);
  }

  #receive(msg: ServerMessage): void {
    const { state, effects } = reduce(this.data, msg);
    if (state !== this.data) this.data = state;
    for (const e of effects) this.#effect(e);
  }

  #effect(e: Effect): void {
    switch (e.type) {
      case 'clock':
        serverClock.update(e.serverTime);
        break;
      case 'snapshot': {
        const reconnected = this.#hadSnapshot && this.#wasDown;
        this.#hadSnapshot = true;
        this.#wasDown = false;
        this.status = 'live';
        this.offlineSince = null;
        if (reconnected) this.#hooks.onReconnected?.();
        this.#hooks.onSnapshot?.(this);
        break;
      }
      case 'settings.changed':
      case 'texts.changed':
        for (const fn of this.#listeners.get(e.type) ?? []) fn(e.keys);
        break;
      case 'assets.changed':
        for (const fn of this.#listeners.get(e.type) ?? []) fn([]);
        break;
      case 'error':
        console.warn('live: server error', e.code, e.message);
        break;
    }
  }
}

/** The app-wide store of the selected branch. */
export const branchStore = new BranchStore();
