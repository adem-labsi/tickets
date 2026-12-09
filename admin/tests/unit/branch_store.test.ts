// The branch store (contracts/README.md §2): reads GET /live when /events opens and after the
// tables it names, today's tickets on `tickets`, the agents on `users` and for unknown agents
// (CR-7); pages hear the tables they listen to once the state is read again.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { live_data, ticket } from './helpers/live';
import { branch_store_t, READ_DELAY_MS, type agent_ref } from '../../src/lib/live/branch_store.svelte';
import { api_error } from '../../src/lib/api/errors';
import type { event_source_like } from '../../src/lib/live/events';
import type { display, live } from '../../src/lib/api/types';

type listener = (ev: unknown) => void;
const sources: (event_source_like & { listeners: Map<string, listener> })[] = [];
const fake_source = (): event_source_like => {
  const listeners = new Map<string, listener>();
  const s: event_source_like & { listeners: Map<string, listener> } = { onopen: null, onerror: null, listeners, addEventListener: (t, fn) => void listeners.set(t, fn), close() {} };
  sources.push(s);
  return s;
};
const flush = () => new Promise((r) => setTimeout(r, 0));
const counter = (agent_user_id: string | null) => ({ id: 'ctr_c1', branch_id: 'br_central', number: 1, name: { fr: 'Guichet 1' }, service_ids: [], status: 'open', current_ticket_id: null, agent_user_id, active: true });
const tv = (id: string, over: Partial<display> = {}): display => ({
  id, branch_id: 'br_central', key: id, name: id, location: '', status: 'offline', last_seen_at: null, playlist_id: null, layout_overrides: {}, app_version: null, is_new: false, ...over,
});

function setup(opts: { lives?: live[]; agents?: agent_ref[][] } = {}) {
  const lives = opts.lives ?? [];
  const fetch_live = vi.fn(async () => lives.shift() ?? live_data());
  const fetch_agents = vi.fn(async () => opts.agents?.shift() ?? []);
  const fetch_ticket_page = vi.fn(async () => ({ items: [ticket({ id: 'tk_1' })], next_cursor: null }));
  const store = new branch_store_t({ create_source: fake_source, check_auth: async () => 'ok', fetch_live, fetch_agents, fetch_ticket_page });
  store.select('br_central');
  return { store, fetch_live, fetch_agents, fetch_ticket_page };
}

afterEach(() => {
  vi.useRealTimers();
  sources.length = 0;
});

describe('branch store', () => {
  it('reads /live, today\'s tickets and the agents when /events opens', async () => {
    const { store, fetch_live, fetch_agents, fetch_ticket_page } = setup({ lives: [live_data({ displays: [tv('dsp_hall')] })] });
    expect(store.status).toBe('connecting');
    await store.opened();
    await flush();
    expect(fetch_live).toHaveBeenCalledWith('br_central');
    expect(store.status).toBe('live');
    expect(store.data?.displays.map((d) => d.id)).toEqual(['dsp_hall']);
    expect(fetch_ticket_page).toHaveBeenCalledTimes(1);
    expect(fetch_agents).toHaveBeenCalledTimes(1);
    expect([...(store.data?.tickets.keys() ?? [])]).toEqual(['tk_1']);
    expect(store.data?.tickets_loaded).toBe(true);
  });

  it('a table in /live reads it again; tickets also reads today\'s tickets; ads do not read /live', async () => {
    const { store, fetch_live, fetch_ticket_page } = setup();
    await store.opened();
    await flush();
    await store.receive('counters');
    expect(fetch_live).toHaveBeenCalledTimes(2);
    expect(fetch_ticket_page).toHaveBeenCalledTimes(1);
    await store.receive('tickets');
    await flush();
    expect(fetch_live).toHaveBeenCalledTimes(3);
    expect(fetch_ticket_page).toHaveBeenCalledTimes(2);
    expect(store.data?.tickets_loaded).toBe(true);
    await store.receive('ads', 'playlists', 'display_commands');
    expect(fetch_live).toHaveBeenCalledTimes(3);
  });

  it('events that arrive together lead to one read', async () => {
    vi.useFakeTimers();
    const { store, fetch_live } = setup();
    const s = sources[0]!;
    s.onopen?.({});
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch_live).toHaveBeenCalledTimes(1);
    for (const n of ['tickets', 'counters', 'tickets']) s.listeners.get(n)!({});
    await vi.advanceTimersByTimeAsync(READ_DELAY_MS);
    expect(fetch_live).toHaveBeenCalledTimes(2);
    store.stop();
  });

  it('listeners hear their table after the read, with the new state', async () => {
    const { store } = setup({ lives: [live_data(), live_data({ settings: { 'theme.primary': '#123456' } })] });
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
    const { store, fetch_agents } = setup({
      lives: [live_data(), live_data({ counters: [counter('usr_new')] as live['counters'] }), live_data({ counters: [counter('usr_new')] as live['counters'] }), live_data({ counters: [counter('usr_ghost')] as live['counters'] }), live_data({ counters: [counter('usr_ghost')] as live['counters'] })],
      agents: [[], [{ id: 'usr_new', display_name: 'Nouveau', counter_id: 'ctr_c1' }]],
    });
    await store.opened();
    await store.receive('counters');
    await flush();
    expect(store.agents.get('usr_new')).toBe('Nouveau');
    await store.receive('counters');
    await store.receive('counters');
    await store.receive('counters');
    await flush();
    expect(fetch_agents).toHaveBeenCalledTimes(3); // open, usr_new, usr_ghost once
    await store.receive('users');
    await flush();
    expect(fetch_agents).toHaveBeenCalledTimes(4);
  });

  it('a failed read goes offline and keeps the state; the next read is live again and refreshes the session', async () => {
    const { store, fetch_live } = setup();
    const reconnected = vi.fn();
    store.set_hooks({ on_reconnected: reconnected });
    await store.opened();
    fetch_live.mockRejectedValueOnce(new api_error(0, 'unreachable', 'down'));
    await store.receive('tickets');
    expect(store.status).toBe('offline');
    expect(store.offline_since).not.toBeNull();
    expect(store.data).not.toBeNull();
    await store.opened();
    expect(store.status).toBe('live');
    expect(store.offline_since).toBeNull();
    expect(reconnected).toHaveBeenCalledTimes(1);
  });

  it('a 401 on /live sends the user to sign-in', async () => {
    const { store, fetch_live } = setup();
    const unauthorized = vi.fn();
    store.set_hooks({ on_unauthorized: unauthorized });
    fetch_live.mockRejectedValueOnce(new api_error(401, 'unauthorized', 'gone'));
    await store.opened();
    expect(unauthorized).toHaveBeenCalledTimes(1);
  });

  it('put_display replaces or drops one display; stop forgets everything', async () => {
    const { store } = setup({ lives: [live_data({ displays: [tv('dsp_hall')] })] });
    await store.opened();
    store.put_display('dsp_hall', tv('dsp_hall', { name: 'Hall principal' }));
    expect(store.data?.displays[0]?.name).toBe('Hall principal');
    store.put_display('dsp_hall', null);
    expect(store.data?.displays).toEqual([]);
    store.stop();
    expect([store.data, store.branch_id, store.agents.size]).toEqual([null, null, 0]);
  });
});
