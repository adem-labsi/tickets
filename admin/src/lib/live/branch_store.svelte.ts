// Live state of the selected branch (research R4, data-model §3, contracts/README.md §2).
// One GET /events stream; when it opens, and shortly after each event it names, the store
// reads GET /live for the branch and replaces its state. `tickets` also reads today's tickets
// again, `users` and unknown agents the agents. Status connecting / live / offline; the last
// state is kept while offline. Pages listen to the tables they show (R9).
import { api, call } from '$lib/api/client';
import { api_error } from '$lib/api/errors';
import type { display, event_name, live, schemas } from '$lib/api/types';
import { server_clock } from '$lib/time/server_clock';
import { from_live, type live_data } from './live';
import { ticket_loader, type fetch_page } from './tickets';
import { open_events, type auth_check, type events_options, type live_events } from './events';

export type live_status = 'connecting' | 'live' | 'offline';
type listener = () => void;

/** Tables whose rows are in GET /live: an event naming one reads it again. */
export const LIVE_TABLES: ReadonlySet<event_name> = new Set<event_name>([
  'tickets', 'counters', 'services', 'priority_categories', 'branches', 'settings', 'texts', 'assets', 'displays',
]);

/** Events that arrive together (one change touches several tables) lead to one read. */
export const READ_DELAY_MS = 100;

export interface branch_store_hooks {
  on_unauthorized?: () => void;
  /** /live was read again after the connection had been lost (refresh the session, R5). */
  on_reconnected?: () => void;
  /** Called after each read of /live. */
  on_live?: (store: branch_store_t) => void;
}

export type agent_ref = schemas['agent_ref'];
export type fetch_agents = (branch_id: number) => Promise<agent_ref[]>;
export type fetch_live = (branch_id: number) => Promise<live>;

/** What the dashboard shows of a branch (GET /live?client=dashboard). */
export const fetch_live: fetch_live = (branch_id) =>
  call(api.GET('/live', { params: { query: { client: 'dashboard', branch_id } } }), { quiet: true }) as Promise<live>;

/** CR-7: names of the branch's agents, for every staff role. */
export const fetch_agents: fetch_agents = async (branch_id) =>
  (await call(api.GET('/agents', { params: { query: { branch_id } } }), { quiet: true })).items;

export const EVENTS_URL = '/events';

export const check_session: auth_check = async () => {
  try {
    await call(api.GET('/auth/me'), { quiet: true });
    return 'ok';
  } catch (e) {
    return e instanceof api_error && e.status === 401 ? 'unauthorized' : 'unreachable';
  }
};

export class branch_store_t {
  branch_id = $state<number | null>(null);
  status = $state<live_status>('connecting');
  /** Server time (ms) when the connection was lost. */
  offline_since = $state<number | null>(null);
  /** Replaced, never mutated: `$state.raw` keeps big lists out of deep proxies. */
  data = $state.raw<live_data | null>(null);
  /** Agent id → display name (CR-7). */
  agents = $state.raw<ReadonlyMap<number, string>>(new Map());
  /** The last read of today's tickets failed (the page offers to try again). */
  tickets_error = $state.raw<unknown>(null);

  #events: live_events | null = null;
  #had_live = false;
  #was_down = false;
  #listeners = new Map<event_name, Set<listener>>();
  #hooks: branch_store_hooks = {};
  #create_source: events_options['create_source'];
  #check_auth: auth_check;
  #fetch_live: fetch_live;
  #tickets: ticket_loader;
  #fetch_agents: fetch_agents;
  #agents_generation = 0;
  /** Unknown agent ids already asked for since the last read (one re-read per id). */
  #agents_asked = new Set<number>();
  #live_generation = 0;
  /** Events named since the last read, and whether the stream (re)opened. */
  #pending = new Set<event_name>();
  #opened = false;
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    opts: {
      create_source?: events_options['create_source'];
      check_auth?: auth_check;
      fetch_live?: fetch_live;
      fetch_ticket_page?: fetch_page;
      fetch_agents?: fetch_agents;
    } = {},
  ) {
    this.#create_source = opts.create_source;
    this.#check_auth = opts.check_auth ?? check_session;
    this.#fetch_live = opts.fetch_live ?? fetch_live;
    this.#tickets = new ticket_loader(opts.fetch_ticket_page);
    this.#fetch_agents = opts.fetch_agents ?? fetch_agents;
  }

  set_hooks(hooks: branch_store_hooks): void {
    this.#hooks = hooks;
  }

  /** Follow this branch (no-op if already followed); `null` stops. */
  select(branch_id: number | null): void {
    if (branch_id === this.branch_id && (this.#events || branch_id === null)) return;
    this.stop();
    this.branch_id = branch_id;
    if (!branch_id) return;
    this.status = 'connecting';
    this.#had_live = false;
    this.#was_down = false;
    this.#events = open_events({
      url: EVENTS_URL,
      create_source: this.#create_source,
      check_auth: this.#check_auth,
      on_open: () => {
        this.#opened = true;
        this.#schedule(0);
      },
      on_event: (name) => {
        this.#pending.add(name);
        this.#schedule(READ_DELAY_MS);
      },
      on_down: () => {
        this.#was_down = true;
        this.status = 'offline';
        this.offline_since ??= server_clock.now();
      },
      on_unauthorized: () => this.#hooks.on_unauthorized?.(),
    });
  }

  stop(): void {
    this.#tickets.cancel();
    this.#agents_generation++;
    this.#agents_asked.clear();
    this.#live_generation++;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    this.#pending.clear();
    this.#opened = false;
    this.agents = new Map();
    this.tickets_error = null;
    this.#events?.close();
    this.#events = null;
    this.branch_id = null;
    this.data = null;
    this.status = 'connecting';
    this.offline_since = null;
  }

  /** Read /live again now (after this page changed something /events will also name). */
  resync(): void {
    if (this.#events) this.#schedule(0);
  }

  /** Replace the data. */
  update(fn: (d: live_data) => live_data): void {
    if (this.data) this.data = fn(this.data);
  }

  /** Read today's tickets again (on `tickets`, or when the user retries). */
  async reload_tickets(): Promise<void> {
    const branch_id = this.branch_id;
    if (!branch_id) return;
    this.tickets_error = null;
    try {
      const tickets = await this.#tickets.load(branch_id);
      if (tickets && branch_id === this.branch_id) this.update((d) => ({ ...d, tickets, tickets_loaded: true }));
    } catch (e) {
      if (branch_id === this.branch_id) this.tickets_error = e;
    }
  }

  /** Read the branch's agents again. Names are a convenience: a failure keeps the old ones. */
  async reload_agents(): Promise<void> {
    const branch_id = this.branch_id;
    if (!branch_id) return;
    const generation = ++this.#agents_generation;
    try {
      const items = await this.#fetch_agents(branch_id);
      if (generation === this.#agents_generation && branch_id === this.branch_id) this.agents = new Map(items.map((a) => [a.id, a.display_name]));
    } catch {
      /* the counter row still says an agent is there */
    }
  }

  /** Put one display as the server answered it (after a PATCH), or drop it (`null`, after a DELETE). */
  put_display(id: number, display: display | null): void {
    this.update((d) => ({ ...d, displays: display ? d.displays.map((x) => (x.id === id ? display : x)) : d.displays.filter((x) => x.id !== id) }));
  }

  /** Listen to a table named on /events, called once /live has been read again; returns the unsubscribe function. */
  on(name: event_name, fn: listener): () => void {
    let set = this.#listeners.get(name);
    if (!set) this.#listeners.set(name, (set = new Set()));
    set.add(fn);
    return () => set.delete(fn);
  }

  /** As if /events had named these tables (tests). */
  receive(...names: event_name[]): Promise<void> {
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
    if (!this.branch_id) return;
    const read = opened || names.some((n) => LIVE_TABLES.has(n));
    if (read && !(await this.#read_live(opened))) return;
    if (!opened && names.includes('tickets')) void this.reload_tickets();
    if (names.includes('users')) {
      this.#agents_asked.clear();
      void this.reload_agents();
    }
    for (const n of names) for (const fn of this.#listeners.get(n) ?? []) fn();
  }

  /** Read /live and replace the state; false when it failed or was superseded. */
  async #read_live(opened: boolean): Promise<boolean> {
    const branch_id = this.branch_id!;
    const generation = ++this.#live_generation;
    const sent_at = Date.now();
    let live: live;
    try {
      live = await this.#fetch_live(branch_id);
    } catch (e) {
      if (generation !== this.#live_generation) return false;
      if (e instanceof api_error && e.status === 401) {
        this.#events?.close();
        this.#hooks.on_unauthorized?.();
      } else {
        this.#events?.fail();
      }
      return false;
    }
    if (generation !== this.#live_generation || branch_id !== this.branch_id) return false;
    server_clock.update(live.server_time, Date.now(), sent_at);
    this.data = from_live(live, this.data);
    this.#events?.healthy();
    const reconnected = this.#had_live && this.#was_down;
    this.#had_live = true;
    this.#was_down = false;
    this.status = 'live';
    this.offline_since = null;
    if (reconnected) this.#hooks.on_reconnected?.();
    if (opened) {
      void this.reload_tickets();
      this.#agents_asked.clear();
      void this.reload_agents();
    } else {
      this.#ask_unknown_agents();
    }
    this.#hooks.on_live?.(this);
    return true;
  }

  /** A counter names an agent the store does not know: read the agents (once per id). */
  #ask_unknown_agents(): void {
    const unknown = (this.data?.counters ?? []).map((c) => c.agent_user_id).filter((id): id is number => id !== null && !this.agents.has(id) && !this.#agents_asked.has(id));
    if (!unknown.length) return;
    for (const id of unknown) this.#agents_asked.add(id);
    void this.reload_agents();
  }
}

/** The app-wide store of the selected branch. */
export const branch_store = new branch_store_t();
