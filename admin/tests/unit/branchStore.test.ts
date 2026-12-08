// The branch store (contracts/README.md §2): reads GET /live when /events opens and after the
// tables it names, today's tickets on `tickets`, the agents on `users` and for unknown agents
// (CR-7); pages hear the tables they listen to once the state is read again.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { liveData, ticket } from './helpers/live';
import { BranchStore, READ_DELAY_MS, type AgentRef } from '../../src/lib/live/branchStore.svelte';
import { ApiError } from '../../src/lib/api/errors';
import type { EventSourceLike } from '../../src/lib/live/events';
import type { Display, Live } from '../../src/lib/api/types';

type Listener = (ev: unknown) => void;
const sources: (EventSourceLike & { listeners: Map<string, Listener> })[] = [];
const fakeSource = (): EventSourceLike => {
  const listeners = new Map<string, Listener>();
  const s: EventSourceLike & { listeners: Map<string, Listener> } = { onopen: null, onerror: null, listeners, addEventListener: (t, fn) => void listeners.set(t, fn), close() {} };
  sources.push(s);
  return s;
};
const flush = () => new Promise((r) => setTimeout(r, 0));
const counter = (agentUserId: string | null) => ({ id: 'ctr_c1', branchId: 'br_central', number: 1, name: { fr: 'Guichet 1' }, serviceIds: [], status: 'open', currentTicketId: null, agentUserId, active: true });
const tv = (id: string, over: Partial<Display> = {}): Display => ({
  id, branchId: 'br_central', key: id, name: id, location: '', status: 'offline', lastSeenAt: null, playlistId: null, layoutOverrides: {}, appVersion: null, isNew: false, ...over,
});

function setup(opts: { lives?: Live[]; agents?: AgentRef[][] } = {}) {
  const lives = opts.lives ?? [];
  const fetchLive = vi.fn(async () => lives.shift() ?? liveData());
  const fetchAgents = vi.fn(async () => opts.agents?.shift() ?? []);
  const fetchTicketPage = vi.fn(async () => ({ items: [ticket({ id: 'tk_1' })], nextCursor: null }));
  const store = new BranchStore({ createSource: fakeSource, checkAuth: async () => 'ok', fetchLive, fetchAgents, fetchTicketPage });
  store.select('br_central');
  return { store, fetchLive, fetchAgents, fetchTicketPage };
}

afterEach(() => {
  vi.useRealTimers();
  sources.length = 0;
});

describe('branch store', () => {
  it('reads /live, today\'s tickets and the agents when /events opens', async () => {
    const { store, fetchLive, fetchAgents, fetchTicketPage } = setup({ lives: [liveData({ displays: [tv('dsp_hall')] })] });
    expect(store.status).toBe('connecting');
    await store.opened();
    await flush();
    expect(fetchLive).toHaveBeenCalledWith('br_central');
    expect(store.status).toBe('live');
    expect(store.data?.displays.map((d) => d.id)).toEqual(['dsp_hall']);
    expect(fetchTicketPage).toHaveBeenCalledTimes(1);
    expect(fetchAgents).toHaveBeenCalledTimes(1);
    expect([...(store.data?.tickets.keys() ?? [])]).toEqual(['tk_1']);
    expect(store.data?.ticketsLoaded).toBe(true);
  });

  it('a table in /live reads it again; tickets also reads today\'s tickets; ads do not read /live', async () => {
    const { store, fetchLive, fetchTicketPage } = setup();
    await store.opened();
    await flush();
    await store.receive('counters');
    expect(fetchLive).toHaveBeenCalledTimes(2);
    expect(fetchTicketPage).toHaveBeenCalledTimes(1);
    await store.receive('tickets');
    await flush();
    expect(fetchLive).toHaveBeenCalledTimes(3);
    expect(fetchTicketPage).toHaveBeenCalledTimes(2);
    expect(store.data?.ticketsLoaded).toBe(true);
    await store.receive('ads', 'playlists', 'display_commands');
    expect(fetchLive).toHaveBeenCalledTimes(3);
  });

  it('events that arrive together lead to one read', async () => {
    vi.useFakeTimers();
    const { store, fetchLive } = setup();
    const s = sources[0]!;
    s.onopen?.({});
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchLive).toHaveBeenCalledTimes(1);
    for (const n of ['tickets', 'counters', 'tickets']) s.listeners.get(n)!({});
    await vi.advanceTimersByTimeAsync(READ_DELAY_MS);
    expect(fetchLive).toHaveBeenCalledTimes(2);
    store.stop();
  });

  it('listeners hear their table after the read, with the new state', async () => {
    const { store } = setup({ lives: [liveData(), liveData({ settings: { 'theme.primary': '#123456' } })] });
    await store.opened();
    const seen: unknown[] = [];
    const off = store.on('settings', () => seen.push(store.data?.settings['theme.primary']));
    store.on('texts', () => seen.push('texts'));
    await store.receive('settings');
    expect(seen).toEqual(['#123456']);
    off();
    await store.receive('settings');
    expect(seen).toEqual(['#123456']);
  });

  it('users reads the agents; a counter naming an unknown agent reads them once per id', async () => {
    const { store, fetchAgents } = setup({
      lives: [liveData(), liveData({ counters: [counter('usr_new')] as Live['counters'] }), liveData({ counters: [counter('usr_new')] as Live['counters'] }), liveData({ counters: [counter('usr_ghost')] as Live['counters'] }), liveData({ counters: [counter('usr_ghost')] as Live['counters'] })],
      agents: [[], [{ id: 'usr_new', displayName: 'Nouveau', counterId: 'ctr_c1' }]],
    });
    await store.opened();
    await store.receive('counters');
    await flush();
    expect(store.agents.get('usr_new')).toBe('Nouveau');
    await store.receive('counters');
    await store.receive('counters');
    await store.receive('counters');
    await flush();
    expect(fetchAgents).toHaveBeenCalledTimes(3); // open, usr_new, usr_ghost once
    await store.receive('users');
    await flush();
    expect(fetchAgents).toHaveBeenCalledTimes(4);
  });

  it('a failed read goes offline and keeps the state; the next read is live again and refreshes the session', async () => {
    const { store, fetchLive } = setup();
    const reconnected = vi.fn();
    store.setHooks({ onReconnected: reconnected });
    await store.opened();
    fetchLive.mockRejectedValueOnce(new ApiError(0, 'unreachable', 'down'));
    await store.receive('tickets');
    expect(store.status).toBe('offline');
    expect(store.offlineSince).not.toBeNull();
    expect(store.data).not.toBeNull();
    await store.opened();
    expect(store.status).toBe('live');
    expect(store.offlineSince).toBeNull();
    expect(reconnected).toHaveBeenCalledTimes(1);
  });

  it('a 401 on /live sends the user to sign-in', async () => {
    const { store, fetchLive } = setup();
    const unauthorized = vi.fn();
    store.setHooks({ onUnauthorized: unauthorized });
    fetchLive.mockRejectedValueOnce(new ApiError(401, 'unauthorized', 'gone'));
    await store.opened();
    expect(unauthorized).toHaveBeenCalledTimes(1);
  });

  it('putDisplay replaces or drops one display; stop forgets everything', async () => {
    const { store } = setup({ lives: [liveData({ displays: [tv('dsp_hall')] })] });
    await store.opened();
    store.putDisplay('dsp_hall', tv('dsp_hall', { name: 'Hall principal' }));
    expect(store.data?.displays[0]?.name).toBe('Hall principal');
    store.putDisplay('dsp_hall', null);
    expect(store.data?.displays).toEqual([]);
    store.stop();
    expect([store.data, store.branchId, store.agents.size]).toEqual([null, null, 0]);
  });
});
