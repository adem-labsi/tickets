import { describe, expect, it, vi } from 'vitest';
import { ticket } from './helpers/live';
import { PAGE_SIZE, readAllTickets, TicketLoader, type FetchPage, type TicketPage } from '../../src/lib/live/tickets';
import type { Ticket } from '../../src/lib/api/types';

/** A fetcher whose pages resolve when the test says so. */
function controlled() {
  const pending: { q: Parameters<FetchPage>[0]; resolve: (p: TicketPage) => void; reject: (e: unknown) => void }[] = [];
  const fetchPage: FetchPage = (q) => new Promise((resolve, reject) => pending.push({ q, resolve, reject }));
  return { fetchPage, pending };
}
const ids = (m: Map<string, Ticket> | null) => [...(m ?? new Map()).keys()].sort();

describe('readAllTickets', () => {
  it('reads every page with limit=500, following nextCursor', async () => {
    const pages: Record<string, TicketPage> = {
      '': { items: [ticket({ id: 'a' })], nextCursor: 'c1' },
      c1: { items: [ticket({ id: 'b' })], nextCursor: 'c2' },
      c2: { items: [ticket({ id: 'c' })], nextCursor: null },
    };
    const fetchPage = vi.fn<FetchPage>(async (q) => pages[q.cursor ?? '']!);
    const list = await readAllTickets('br_central', fetchPage, new AbortController().signal);
    expect(list.map((t) => t.id)).toEqual(['a', 'b', 'c']);
    expect(fetchPage.mock.calls.map(([q]) => q)).toEqual([
      { branchId: 'br_central', limit: PAGE_SIZE },
      { branchId: 'br_central', limit: 500, cursor: 'c1' },
      { branchId: 'br_central', limit: 500, cursor: 'c2' },
    ]);
  });
});

describe('TicketLoader', () => {
  it('reads today\'s tickets into a map by id', async () => {
    const { fetchPage, pending } = controlled();
    const loader = new TicketLoader(fetchPage);
    const result = loader.load('br_central');
    expect(loader.loading).toBe(true);
    pending[0]!.resolve({ items: [ticket({ id: 'a', status: 'called' }), ticket({ id: 'b' })], nextCursor: null });
    const map = await result;
    expect(ids(map)).toEqual(['a', 'b']);
    expect(map?.get('a')?.status).toBe('called');
    expect(loader.loading).toBe(false);
  });

  it('a newer read makes the older one return null', async () => {
    const { fetchPage, pending } = controlled();
    const loader = new TicketLoader(fetchPage);
    const first = loader.load('br_central');
    const second = loader.load('br_central');
    pending[1]!.resolve({ items: [ticket({ id: 'b' })], nextCursor: null });
    pending[0]!.resolve({ items: [ticket({ id: 'a' })], nextCursor: null });
    expect(await first).toBeNull();
    expect(ids(await second)).toEqual(['b']);
  });

  it('cancel aborts the request and the read returns null', async () => {
    let signal: AbortSignal | undefined;
    const { pending } = controlled();
    const loader = new TicketLoader((q, s) => {
      signal = s;
      return new Promise((resolve) => pending.push({ q, resolve, reject: () => {} }));
    });
    const result = loader.load('br_central');
    loader.cancel();
    expect(signal?.aborted).toBe(true);
    pending[0]!.resolve({ items: [ticket()], nextCursor: null });
    expect(await result).toBeNull();
  });

  it('a failed read throws', async () => {
    const { fetchPage, pending } = controlled();
    const loader = new TicketLoader(fetchPage);
    const result = loader.load('br_central');
    pending[0]!.reject(new Error('down'));
    await expect(result).rejects.toThrow('down');
    expect(loader.loading).toBe(false);
  });
});
