// Live state of the selected branch (research R4, data-model §3, contracts/README.md §2).
// One GET /events stream; when it opens, and shortly after each event it names, the store
// reads GET /live for the branch and replaces its state. `tickets` also reads today's tickets
// again, `users` and unknown agents the agents. Status connecting / live / offline; the last
// state is kept while offline. Pages listen to the tables they show (R9).
import { api, call } from '$lib/api/client';
import { ApiError } from '$lib/api/errors';
import type { Display, EventName, Live, Schemas } from '$lib/api/types';
import { serverClock } from '$lib/time/serverClock';
import { fromLive, type LiveData } from './live';
import { TicketLoader, type FetchPage } from './tickets';
import { openEvents, type AuthCheck, type EventsOptions, type LiveEvents } from './events';

export type LiveStatus = 'connecting' | 'live' | 'offline';
type Listener = () => void;

/** Tables whose rows are in GET /live: an event naming one reads it again. */
export const LIVE_TABLES: ReadonlySet<EventName> = new Set<EventName>([
  'tickets', 'counters', 'services', 'priority_categories', 'branches', 'settings', 'texts', 'assets', 'displays',
]);

/** Events that arrive together (one change touches several tables) lead to one read. */
export const READ_DELAY_MS = 100;

export interface BranchStoreHooks {
  onUnauthorized?: () => void;
  /** /live was read again after the connection had been lost (refresh the session, R5). */
  onReconnected?: () => void;
  /** Called after each read of /live. */
  onLive?: (store: BranchStore) => void;
}

export type AgentRef = Schemas['AgentRef'];
export type FetchAgents = (branchId: string) => Promise<AgentRef[]>;
export type FetchLive = (branchId: string) => Promise<Live>;

/** What the dashboard shows of a branch (GET /live?client=dashboard). */
export const fetchLive: FetchLive = (branchId) =>
  call(api.GET('/live', { params: { query: { client: 'dashboard', branchId } } }), { quiet: true }) as Promise<Live>;

/** CR-7: names of the branch's agents, for every staff role. */
export const fetchAgents: FetchAgents = async (branchId) =>
  (await call(api.GET('/agents', { params: { query: { branchId } } }), { quiet: true })).items;

export const EVENTS_URL = '/events';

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
  /** Agent id → display name (CR-7). */
  agents = $state.raw<ReadonlyMap<string, string>>(new Map());
  /** The last read of today's tickets failed (the page offers to try again). */
  ticketsError = $state.raw<unknown>(null);

  #events: LiveEvents | null = null;
  #hadLive = false;
  #wasDown = false;
  #listeners = new Map<EventName, Set<Listener>>();
  #hooks: BranchStoreHooks = {};
  #createSource: EventsOptions['createSource'];
  #checkAuth: AuthCheck;
  #fetchLive: FetchLive;
  #tickets: TicketLoader;
  #fetchAgents: FetchAgents;
  #agentsGeneration = 0;
  /** Unknown agent ids already asked for since the last read (one re-read per id). */
  #agentsAsked = new Set<string>();
  #liveGeneration = 0;
  /** Events named since the last read, and whether the stream (re)opened. */
  #pending = new Set<EventName>();
  #opened = false;
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    opts: {
      createSource?: EventsOptions['createSource'];
      checkAuth?: AuthCheck;
      fetchLive?: FetchLive;
      fetchTicketPage?: FetchPage;
      fetchAgents?: FetchAgents;
    } = {},
  ) {
    this.#createSource = opts.createSource;
    this.#checkAuth = opts.checkAuth ?? checkSession;
    this.#fetchLive = opts.fetchLive ?? fetchLive;
    this.#tickets = new TicketLoader(opts.fetchTicketPage);
    this.#fetchAgents = opts.fetchAgents ?? fetchAgents;
  }

  setHooks(hooks: BranchStoreHooks): void {
    this.#hooks = hooks;
  }

  /** Follow this branch (no-op if already followed); `null` stops. */
  select(branchId: string | null): void {
    if (branchId === this.branchId && (this.#events || branchId === null)) return;
    this.stop();
    this.branchId = branchId;
    if (!branchId) return;
    this.status = 'connecting';
    this.#hadLive = false;
    this.#wasDown = false;
    this.#events = openEvents({
      url: EVENTS_URL,
      createSource: this.#createSource,
      checkAuth: this.#checkAuth,
      onOpen: () => {
        this.#opened = true;
        this.#schedule(0);
      },
      onEvent: (name) => {
        this.#pending.add(name);
        this.#schedule(READ_DELAY_MS);
      },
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
    this.#liveGeneration++;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    this.#pending.clear();
    this.#opened = false;
    this.agents = new Map();
    this.ticketsError = null;
    this.#events?.close();
    this.#events = null;
    this.branchId = null;
    this.data = null;
    this.status = 'connecting';
    this.offlineSince = null;
  }

  /** Read /live again now (after this page changed something /events will also name). */
  resync(): void {
    if (this.#events) this.#schedule(0);
  }

  /** Replace the data. */
  update(fn: (d: LiveData) => LiveData): void {
    if (this.data) this.data = fn(this.data);
  }

  /** Read today's tickets again (on `tickets`, or when the user retries). */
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

  /** Put one display as the server answered it (after a PATCH), or drop it (`null`, after a DELETE). */
  putDisplay(id: string, display: Display | null): void {
    this.update((d) => ({ ...d, displays: display ? d.displays.map((x) => (x.id === id ? display : x)) : d.displays.filter((x) => x.id !== id) }));
  }

  /** Listen to a table named on /events, called once /live has been read again; returns the unsubscribe function. */
  on(name: EventName, fn: Listener): () => void {
    let set = this.#listeners.get(name);
    if (!set) this.#listeners.set(name, (set = new Set()));
    set.add(fn);
    return () => set.delete(fn);
  }

  /** As if /events had named these tables (tests). */
  receive(...names: EventName[]): Promise<void> {
    for (const n of names) this.#pending.add(n);
    return this.#flush();
  }

  /** As if the stream had (re)opened (tests). */
  opened(): Promise<void> {
    this.#opened = true;
    return this.#flush();
  }

  #schedule(delay: number): void {
    if (this.#timer && delay > 0) return; // a read is already due
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => void this.#flush(), delay);
  }

  async #flush(): Promise<void> {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    const names = [...this.#pending];
    const opened = this.#opened;
    this.#pending.clear();
    this.#opened = false;
    if (!this.branchId) return;
    const read = opened || names.some((n) => LIVE_TABLES.has(n));
    if (read && !(await this.#readLive(opened))) return;
    if (!opened && names.includes('tickets')) void this.reloadTickets();
    if (names.includes('users')) {
      this.#agentsAsked.clear();
      void this.reloadAgents();
    }
    for (const n of names) for (const fn of this.#listeners.get(n) ?? []) fn();
  }

  /** Read /live and replace the state; false when it failed or was superseded. */
  async #readLive(opened: boolean): Promise<boolean> {
    const branchId = this.branchId!;
    const generation = ++this.#liveGeneration;
    const sentAt = Date.now();
    let live: Live;
    try {
      live = await this.#fetchLive(branchId);
    } catch (e) {
      if (generation !== this.#liveGeneration) return false;
      if (e instanceof ApiError && e.status === 401) {
        this.#events?.close();
        this.#hooks.onUnauthorized?.();
      } else {
        this.#events?.fail();
      }
      return false;
    }
    if (generation !== this.#liveGeneration || branchId !== this.branchId) return false;
    serverClock.update(live.serverTime, Date.now(), sentAt);
    this.data = fromLive(live, this.data);
    this.#events?.healthy();
    const reconnected = this.#hadLive && this.#wasDown;
    this.#hadLive = true;
    this.#wasDown = false;
    this.status = 'live';
    this.offlineSince = null;
    if (reconnected) this.#hooks.onReconnected?.();
    if (opened) {
      void this.reloadTickets();
      this.#agentsAsked.clear();
      void this.reloadAgents();
    } else {
      this.#askUnknownAgents();
    }
    this.#hooks.onLive?.(this);
    return true;
  }

  /** A counter names an agent the store does not know: read the agents (once per id). */
  #askUnknownAgents(): void {
    const unknown = (this.data?.counters ?? []).map((c) => c.agentUserId).filter((id): id is string => !!id && !this.agents.has(id) && !this.#agentsAsked.has(id));
    if (!unknown.length) return;
    for (const id of unknown) this.#agentsAsked.add(id);
    void this.reloadAgents();
  }
}

/** The app-wide store of the selected branch. */
export const branchStore = new BranchStore();
