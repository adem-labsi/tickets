// CR-7: the branch store reads GET /agents after each snapshot, and again (once per id) when a
// counter names an agent it does not know.
import { describe, expect, it, vi } from 'vitest';
import { msg, snap } from './helpers/live';
import { BranchStore, type AgentRef } from '../../src/lib/live/branchStore.svelte';
import type { WebSocketLike } from '../../src/lib/live/socket';

const fakeSocket = (): WebSocketLike => ({ readyState: 0, onopen: null, onmessage: null, onclose: null, onerror: null, send() {}, close() {} });
const flush = () => new Promise((r) => setTimeout(r, 0));
const counter = (agentUserId: string | null) => ({ id: 'ctr_c1', branchId: 'br_central', number: 1, name: { fr: 'Guichet 1' }, serviceIds: [], status: 'open', currentTicketId: null, agentUserId, active: true });

function setup(lists: AgentRef[][]) {
  const fetchAgents = vi.fn(async () => lists.shift() ?? []);
  const store = new BranchStore({
    createSocket: fakeSocket,
    checkAuth: async () => 'ok',
    fetchTicketPage: async () => ({ items: [], nextCursor: null }),
    fetchAgents,
  });
  store.select('br_central', () => 'ws://test');
  return { store, fetchAgents };
}

describe('branch store agents', () => {
  it('reads the agents after each snapshot', async () => {
    const { store, fetchAgents } = setup([[{ id: 'usr_agent1', displayName: 'Amina B.', counterId: 'ctr_c1' }], [{ id: 'usr_agent1', displayName: 'Amina Ben.', counterId: 'ctr_c1' }]]);
    store.receive(snap());
    await flush();
    expect(fetchAgents).toHaveBeenCalledWith('br_central');
    expect(store.agents.get('usr_agent1')).toBe('Amina B.');
    store.receive(snap());
    await flush();
    expect(store.agents.get('usr_agent1')).toBe('Amina Ben.');
  });

  it('a counter naming an unknown agent makes it read again, once per id', async () => {
    const { store, fetchAgents } = setup([[], [{ id: 'usr_new', displayName: 'Nouveau', counterId: 'ctr_c1' }]]);
    store.receive(snap());
    await flush();
    store.receive(msg({ type: 'counter.updated', id: 11, data: { counter: counter('usr_new') } }));
    await flush();
    expect(store.agents.get('usr_new')).toBe('Nouveau');
    store.receive(msg({ type: 'counter.updated', id: 12, data: { counter: counter('usr_new') } }));
    store.receive(msg({ type: 'counter.updated', id: 13, data: { counter: counter('usr_ghost') } }));
    store.receive(msg({ type: 'counter.updated', id: 14, data: { counter: counter('usr_ghost') } }));
    store.receive(msg({ type: 'counter.updated', id: 15, data: { counter: counter(null) } }));
    await flush();
    expect(fetchAgents).toHaveBeenCalledTimes(3); // snapshot, usr_new, usr_ghost once
  });

  it('a failed read keeps the names; stopping forgets them', async () => {
    const { store, fetchAgents } = setup([[{ id: 'usr_agent1', displayName: 'Amina B.', counterId: null }]]);
    store.receive(snap());
    await flush();
    fetchAgents.mockRejectedValueOnce(new Error('down'));
    await store.reloadAgents();
    expect(store.agents.get('usr_agent1')).toBe('Amina B.');
    store.stop();
    expect(store.agents.size).toBe(0);
  });
});
