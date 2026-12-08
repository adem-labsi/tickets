// Live state of the selected branch (research R4, data-model §3): one socket per branch,
// status connecting / live / offline, last state kept while offline. Switching branch closes
// the socket and opens a new one. Pages subscribe to settings/texts/assets changes (R9).
import { API_BASE, api, call } from '$lib/api/client';
import { ApiError } from '$lib/api/errors';
import type { Display, Schemas, ServerMessage } from '$lib/api/types';
import { serverClock } from '$lib/time/serverClock';
import { reduce, type Effect, type LiveData } from './reducer';
import { TicketLoader, type FetchPage } from './tickets';
import { openSocket, type AuthCheck, type LiveSocket, type SocketOptions } from './socket';

export type LiveStatus = 'connecting' | 'live' | 'offline';
type ChangeKind = 'settings.changed' | 'texts.changed' | 'assets.changed';
type ChangeListener = (keys: string[]) => void;

export interface BranchStoreHooks {
  onUnauthorized?: () => void;
  /** A snapshot arrived after the connection had been lost (refresh the session, R5). */
  onReconnected?: () => void;
  /** Called after each snapshot. */
  onSnapshot?: (store: BranchStore) => void;
}

export type AgentRef = Schemas['AgentRef'];
export type FetchAgents = (branchId: string) => Promise<AgentRef[]>;
export type FetchDisplays = (branchId: string) => Promise<Display[]>;

/** The branch's TVs with their live status (US8). */
export const fetchDisplays: FetchDisplays = async (branchId) =>
  (await call(api.GET('/displays', { params: { query: { branchId } } }), { quiet: true })).items;

/** CR-7: names of the branch's agents, for every staff role. */
export const fetchAgents: FetchAgents = async (branchId) =>
  (await call(api.GET('/agents', { params: { query: { branchId } } }), { quiet: true })).items;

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
  /** Agent id → display name (CR-7), read after each snapshot. */
  agents = $state.raw<ReadonlyMap<string, string>>(new Map());
  /** The last read of today's tickets failed (the page offers to try again). */
  ticketsError = $state.raw<unknown>(null);

  #socket: LiveSocket | null = null;
  #hadSnapshot = false;
  #wasDown = false;
  #listeners = new Map<ChangeKind, Set<ChangeListener>>();
  #hooks: BranchStoreHooks = {};
  #socketFactory: SocketOptions['createSocket'];
  #checkAuth: AuthCheck;
  #tickets: TicketLoader;
  #fetchAgents: FetchAgents;
  #agentsGeneration = 0;
  /** Unknown agent ids already asked for since the last read (one re-read per id). */
  #agentsAsked = new Set<string>();
  #fetchDisplays: FetchDisplays;
  #displaysGeneration = 0;
  /** Unknown display ids already asked for since the last snapshot (one re-read per id). */
  #displaysAsked = new Set<string>();

  constructor(
    opts: {
      createSocket?: SocketOptions['createSocket'];
      checkAuth?: AuthCheck;
      fetchTicketPage?: FetchPage;
      fetchAgents?: FetchAgents;
      fetchDisplays?: FetchDisplays;
    } = {},
  ) {
    this.#socketFactory = opts.createSocket;
    this.#checkAuth = opts.checkAuth ?? checkSession;
    this.#tickets = new TicketLoader(opts.fetchTicketPage);
    this.#fetchAgents = opts.fetchAgents ?? fetchAgents;
    this.#fetchDisplays = opts.fetchDisplays ?? fetchDisplays;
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
    this.#tickets.cancel();
    this.#agentsGeneration++;
    this.#agentsAsked.clear();
    this.#displaysGeneration++;
    this.#displaysAsked.clear();
    this.agents = new Map();
    this.ticketsError = null;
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

  /** Replace the data. */
  update(fn: (d: LiveData) => LiveData): void {
    if (this.data) this.data = fn(this.data);
  }

  /** Read today's tickets again (after each snapshot, or when the user retries). */
  async reloadTickets(): Promise<void> {
    const branchId = this.branchId;
    if (!branchId) return;
    this.ticketsError = null;
    try {
      const tickets = await this.#tickets.load(branchId);
      if (tickets && branchId === this.branchId) this.update((d) => ({ ...d, tickets, ticketsLoaded: true }));
    } catch (e) {
      if (branchId === this.branchId) this.ticketsError = e;
    }
  }

  /** Read the branch's agents again. Names are a convenience: a failure keeps the old ones. */
  async reloadAgents(): Promise<void> {
    const branchId = this.branchId;
    if (!branchId) return;
    const generation = ++this.#agentsGeneration;
    try {
      const items = await this.#fetchAgents(branchId);
      if (generation === this.#agentsGeneration && branchId === this.branchId) this.agents = new Map(items.map((a) => [a.id, a.displayName]));
    } catch {
      /* the counter row still says an agent is there */
    }
  }

  /** Read the branch's displays again (a new TV connected, or a page changed one). */
  async reloadDisplays(): Promise<void> {
    const branchId = this.branchId;
    if (!branchId) return;
    const generation = ++this.#displaysGeneration;
    try {
      const displays = await this.#fetchDisplays(branchId);
      if (generation === this.#displaysGeneration && branchId === this.branchId) this.update((d) => ({ ...d, displays }));
    } catch {
      /* the next status change or snapshot tries again */
    }
  }

  /** Put one display as the server answered it (after a PATCH), or drop it (`null`, after a DELETE). */
  putDisplay(id: string, display: Display | null): void {
    this.update((d) => ({ ...d, displays: display ? d.displays.map((x) => (x.id === id ? display : x)) : d.displays.filter((x) => x.id !== id) }));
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
        void this.reloadTickets();
        this.#agentsAsked.clear();
        void this.reloadAgents();
        this.#displaysGeneration++; // a read started before this snapshot is older than it
        this.#displaysAsked.clear();
        this.#hooks.onSnapshot?.(this);
        break;
      }
      case 'ticket':
        this.#tickets.seen(e.ticket);
        break;
      case 'day.closed':
        this.#tickets.dayClosed();
        break;
      case 'counter':
        if (e.agentUserId && !this.agents.has(e.agentUserId) && !this.#agentsAsked.has(e.agentUserId)) {
          this.#agentsAsked.add(e.agentUserId);
          void this.reloadAgents();
        }
        break;
      case 'displays.unknown':
        if (!this.#displaysAsked.has(e.displayId)) {
          this.#displaysAsked.add(e.displayId);
          void this.reloadDisplays();
        }
        break;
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
