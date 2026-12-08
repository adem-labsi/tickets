// Pure live-state reducer (Principle III, data-model §3). A snapshot replaces the state; an
// event with `id <= lastEventId` is dropped; id-less messages (pong, error, display.status)
// are applied without id checks. Side effects are returned, never performed here.
import type { Asset, Display, EffectiveSettings, EffectiveTexts, ServerMessage, Snapshot, Ticket } from '$lib/api/types';

export interface LiveData {
  lastEventId: number;
  serverTime: string;
  branch: Snapshot['branch'];
  services: Snapshot['services'];
  priorityCategories: Snapshot['priorityCategories'];
  counters: Snapshot['counters'];
  queues: Snapshot['queues'];
  recentCalls: Snapshot['recentCalls'];
  settings: EffectiveSettings;
  texts: EffectiveTexts;
  assets: Asset[];
  displays: Display[];
  /** Today's tickets by id: not in the snapshot, read from GET /tickets then kept by events. */
  tickets: Map<string, Ticket>;
  /** The tickets read after the last snapshot has finished (data-model §3). */
  ticketsLoaded: boolean;
}

export type Effect =
  | { type: 'snapshot' }
  | { type: 'clock'; serverTime: string }
  | { type: 'settings.changed'; keys: string[] }
  | { type: 'texts.changed'; keys: string[] }
  | { type: 'assets.changed' }
  /** A ticket event was applied: the tickets loader buffers it while it reads (R4). */
  | { type: 'ticket'; ticket: Ticket }
  | { type: 'day.closed' }
  /** A counter changed: the store reads the agents again if it names one it does not know. */
  | { type: 'counter'; agentUserId: string | null }
  /** A `display.status` named a display the state does not know: read `GET /displays` again (CR-3). */
  | { type: 'displays.unknown'; displayId: string }
  | { type: 'error'; code: string; message: string };

export interface Result {
  state: LiveData | null;
  effects: Effect[];
}

export function fromSnapshot(s: Snapshot, previousTickets?: Map<string, Ticket>): LiveData {
  return {
    lastEventId: s.lastEventId,
    serverTime: s.serverTime,
    branch: s.branch,
    services: s.services,
    priorityCategories: s.priorityCategories,
    counters: s.counters,
    queues: s.queues,
    recentCalls: s.recentCalls,
    settings: s.settings as EffectiveSettings,
    texts: s.texts as EffectiveTexts,
    assets: s.assets,
    displays: s.displays ?? [],
    tickets: previousTickets ?? new Map(),
    ticketsLoaded: false,
  };
}

export function reduce(state: LiveData | null, msg: ServerMessage): Result {
  switch (msg.type) {
    case 'snapshot':
      // Tickets of the previous state stay until the store has read them again.
      return {
        state: fromSnapshot(msg.data, state?.tickets),
        effects: [{ type: 'snapshot' }, { type: 'clock', serverTime: msg.data.serverTime }],
      };
    case 'pong':
      return { state, effects: [{ type: 'clock', serverTime: msg.data.serverTime }] };
    case 'error':
      return { state, effects: [{ type: 'error', code: msg.data.code, message: msg.data.message }] };
  }

  if (!state) return { state, effects: [] }; // nothing to apply an event to before the snapshot

  if ('id' in msg && typeof msg.id === 'number') {
    if (msg.id <= state.lastEventId) return { state, effects: [] };
    const next = applyEvent(state, msg);
    next.state.lastEventId = msg.id;
    return next;
  }
  return applyEvent(state, msg);
}

/** Apply one message to a copy of the state. */
function applyEvent(state: LiveData, msg: ServerMessage): { state: LiveData; effects: Effect[] } {
  const s: LiveData = { ...state };
  switch (msg.type) {
    case 'settings.changed':
      s.settings = { ...state.settings, ...msg.data.effective } as EffectiveSettings;
      return { state: s, effects: [{ type: 'settings.changed', keys: msg.data.keys }] };
    case 'texts.changed':
      s.texts = { ...state.texts, ...msg.data.effective } as EffectiveTexts;
      return { state: s, effects: [{ type: 'texts.changed', keys: msg.data.keys }] };
    case 'assets.changed':
      s.assets = msg.data.assets;
      return { state: s, effects: [{ type: 'assets.changed' }] };
    case 'ticket.created':
    case 'ticket.called':
    case 'ticket.recalled':
    case 'ticket.serving':
    case 'ticket.done':
    case 'ticket.missed':
    case 'ticket.cancelled':
    case 'ticket.transferred': {
      // Every ticket event carries the whole Ticket: upsert, so applying it twice is harmless.
      const ticket = msg.data.ticket;
      s.tickets = new Map(state.tickets).set(ticket.id, ticket);
      return { state: s, effects: [{ type: 'ticket', ticket }] };
    }
    case 'queue.updated': {
      const q = msg.data.queue;
      s.queues = replaceOrAdd(state.queues, q, (x) => x.serviceId === q.serviceId);
      return { state: s, effects: [] };
    }
    case 'counter.updated': {
      const c = msg.data.counter;
      s.counters = replaceOrAdd(state.counters, c, (x) => x.id === c.id);
      return { state: s, effects: [{ type: 'counter', agentUserId: c.agentUserId }] };
    }
    case 'day.closed':
      s.tickets = new Map();
      return { state: s, effects: [{ type: 'day.closed' }] };
    case 'display.status': {
      // Presence of a TV (id-less): only status and last seen change.
      const { displayId, status, lastSeenAt } = msg.data;
      if (!state.displays.some((d) => d.id === displayId)) return { state, effects: [{ type: 'displays.unknown', displayId }] };
      s.displays = state.displays.map((d) => (d.id === displayId ? { ...d, status, lastSeenAt } : d));
      return { state: s, effects: [] };
    }
    default:
      return { state: s, effects: [] };
  }
}

function replaceOrAdd<T>(list: T[], item: T, same: (x: T) => boolean): T[] {
  return list.some(same) ? list.map((x) => (same(x) ? item : x)) : [...list, item];
}
