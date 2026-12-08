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
const tick = () => new Promise((r) => setTimeout(r, 0));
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
  it('buffers ticket events during the read and applies them after it', async () => {
    const { fetchPage, pending } = controlled();
    const loader = new TicketLoader(fetchPage);
    const result = loader.load('br_central');
    expect(loader.loading).toBe(true);
    loader.seen(ticket({ id: 'a', status: 'called' })); // newer than the read
    loader.seen(ticket({ id: 'n', status: 'waiting' })); // issued during the read
    pending[0]!.resolve({ items: [ticket({ id: 'a', status: 'waiting' }), ticket({ id: 'b' })], nextCursor: null });
    const map = await result;
    expect(ids(map)).toEqual(['a', 'b', 'n']);
    expect(map?.get('a')?.status).toBe('called');
    expect(loader.loading).toBe(false);
  });

  it('applying an event the read already contains is harmless', async () => {
    const { fetchPage, pending } = controlled();
    const loader = new TicketLoader(fetchPage);
    const result = loader.load('br_central');
    const same = ticket({ id: 'a', status: 'serving' });
    loader.seen(same);
    loader.seen(same);
    pending[0]!.resolve({ items: [same], nextCursor: null });
    const map = await result;
    expect(map?.size).toBe(1);
    expect(map?.get('a')).toEqual(same);
  });

  it('does not buffer when no read is running', async () => {
    const loader = new TicketLoader(async () => ({ items: [], nextCursor: null }));
    loader.seen(ticket({ id: 'x' }));
    expect(ids(await loader.load('br_central'))).toEqual([]);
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

  it('a failed read throws and stops buffering', async () => {
    const { fetchPage, pending } = controlled();
    const loader = new TicketLoader(fetchPage);
    const result = loader.load('br_central');
    pending[0]!.reject(new Error('down'));
    await expect(result).rejects.toThrow('down');
    expect(loader.loading).toBe(false);
  });

  it('day.closed during the read drops the read and the earlier events', async () => {
    const { fetchPage, pending } = controlled();
    const loader = new TicketLoader(fetchPage);
    const result = loader.load('br_central');
    loader.seen(ticket({ id: 'old' }));
    loader.dayClosed();
    loader.seen(ticket({ id: 'new' }));
    await tick();
    pending[0]!.resolve({ items: [ticket({ id: 'old' }), ticket({ id: 'older' })], nextCursor: null });
    expect(ids(await result)).toEqual(['new']);
  });
});
