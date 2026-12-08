// US8: a `display.status` for a TV the store does not know makes it read GET /displays again,
// once per id; PATCH and DELETE answers replace or drop one display.
import { describe, expect, it, vi } from 'vitest';
import { msg, snap } from './helpers/live';
import { BranchStore } from '../../src/lib/live/branchStore.svelte';
import type { Display } from '../../src/lib/api/types';
import type { WebSocketLike } from '../../src/lib/live/socket';

const fakeSocket = (): WebSocketLike => ({ readyState: 0, onopen: null, onmessage: null, onclose: null, onerror: null, send() {}, close() {} });
const flush = () => new Promise((r) => setTimeout(r, 0));
const tv = (id: string, over: Partial<Display> = {}): Display => ({
  id, branchId: 'br_central', key: id, name: id, location: '', status: 'offline', lastSeenAt: null, playlistId: null, layoutOverrides: {}, appVersion: null, isNew: false, ...over,
});

function setup(lists: Display[][]) {
  const fetchDisplays = vi.fn(async () => lists.shift() ?? []);
  const store = new BranchStore({
    createSocket: fakeSocket,
    checkAuth: async () => 'ok',
    fetchTicketPage: async () => ({ items: [], nextCursor: null }),
    fetchAgents: async () => [],
    fetchDisplays,
  });
  store.select('br_central', () => 'ws://test');
  store.receive(snap({ displays: [tv('dsp_hall')] }));
  return { store, fetchDisplays };
}

const status = (displayId: string, s: 'online' | 'offline') => msg({ type: 'display.status', data: { displayId, status: s, lastSeenAt: '2026-12-08T09:05:00Z' } });

describe('branch store displays', () => {
  it('a new TV is read once, then its status applies', async () => {
    const { store, fetchDisplays } = setup([[tv('dsp_hall'), tv('dsp_new', { isNew: true, status: 'online' })]]);
    expect(fetchDisplays).not.toHaveBeenCalled();
    store.receive(status('dsp_new', 'online'));
    store.receive(status('dsp_new', 'online'));
    await flush();
    expect(fetchDisplays).toHaveBeenCalledTimes(1);
    expect(fetchDisplays).toHaveBeenCalledWith('br_central');
    expect(store.data?.displays.map((d) => d.id)).toEqual(['dsp_hall', 'dsp_new']);
    store.receive(status('dsp_new', 'offline'));
    expect(store.data?.displays[1]?.status).toBe('offline');
    expect(fetchDisplays).toHaveBeenCalledTimes(1);
  });

  it('a failed read keeps the list', async () => {
    const { store, fetchDisplays } = setup([]);
    fetchDisplays.mockRejectedValueOnce(new Error('down'));
    store.receive(status('dsp_ghost', 'online'));
    await flush();
    expect(store.data?.displays.map((d) => d.id)).toEqual(['dsp_hall']);
  });

  it('putDisplay replaces or drops one display', () => {
    const { store } = setup([]);
    store.putDisplay('dsp_hall', tv('dsp_hall', { name: 'Hall principal' }));
    expect(store.data?.displays[0]?.name).toBe('Hall principal');
    store.putDisplay('dsp_hall', null);
    expect(store.data?.displays).toEqual([]);
  });
});
