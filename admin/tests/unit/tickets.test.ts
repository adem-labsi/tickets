import { describe, expect, it, vi } from 'vitest';
import { ticket } from './helpers/live';
import { PAGE_SIZE, read_all_tickets, ticket_loader, type fetch_page, type ticket_page } from '../../src/lib/live/tickets';
import type { ticket_t } from '../../src/lib/api/types';

/** A fetcher whose pages resolve when the test says so. */
function controlled() {
  const pending: { q: Parameters<fetch_page>[0]; resolve: (p: ticket_page) => void; reject: (e: unknown) => void }[] = [];
  const fetch_page: fetch_page = (q) => new Promise((resolve, reject) => pending.push({ q, resolve, reject }));
  return { fetch_page, pending };
}
const ids = (m: Map<number, ticket_t> | null) => [...(m ?? new Map()).keys()].sort((a, b) => a - b);

describe('read_all_tickets', () => {
  it('reads every page with limit=500, following next_cursor', async () => {
    const pages: Record<string, ticket_page> = {
      '': { items: [ticket({ id: 1 })], next_cursor: 'c1' },
      c1: { items: [ticket({ id: 2 })], next_cursor: 'c2' },
      c2: { items: [ticket({ id: 3 })], next_cursor: null },
    };
    const fetch_page = vi.fn<fetch_page>(async (q) => pages[q.cursor ?? '']!);
    const list = await read_all_tickets(1, fetch_page, new AbortController().signal);
    expect(list.map((t) => t.id)).toEqual([1, 2, 3]);
    expect(fetch_page.mock.calls.map(([q]) => q)).toEqual([
      { branch_id: 1, limit: PAGE_SIZE },
      { branch_id: 1, limit: 500, cursor: 'c1' },
      { branch_id: 1, limit: 500, cursor: 'c2' },
    ]);
  });
});

describe('ticket_loader', () => {
  it('reads today\'s tickets into a map by id', async () => {
    const { fetch_page, pending } = controlled();
    const loader = new ticket_loader(fetch_page);
    const result = loader.load(1);
    expect(loader.loading).toBe(true);
    pending[0]!.resolve({ items: [ticket({ id: 1, status: 'called' }), ticket({ id: 2 })], next_cursor: null });
    const map = await result;
    expect(ids(map)).toEqual([1, 2]);
    expect(map?.get(1)?.status).toBe('called');
    expect(loader.loading).toBe(false);
  });

  it('a newer read makes the older one return null', async () => {
    const { fetch_page, pending } = controlled();
    const loader = new ticket_loader(fetch_page);
    const first = loader.load(1);
    const second = loader.load(1);
    pending[1]!.resolve({ items: [ticket({ id: 2 })], next_cursor: null });
    pending[0]!.resolve({ items: [ticket({ id: 1 })], next_cursor: null });
    expect(await first).toBeNull();
    expect(ids(await second)).toEqual([2]);
  });

  it('cancel aborts the request and the read returns null', async () => {
    let signal: AbortSignal | undefined;
    const { pending } = controlled();
    const loader = new ticket_loader((q, s) => {
      signal = s;
      return new Promise((resolve) => pending.push({ q, resolve, reject: () => {} }));
    });
    const result = loader.load(1);
    loader.cancel();
    expect(signal?.aborted).toBe(true);
    pending[0]!.resolve({ items: [ticket()], next_cursor: null });
    expect(await result).toBeNull();
  });

  it('a failed read throws', async () => {
    const { fetch_page, pending } = controlled();
    const loader = new ticket_loader(fetch_page);
    const result = loader.load(1);
    pending[0]!.reject(new Error('down'));
    await expect(result).rejects.toThrow('down');
    expect(loader.loading).toBe(false);
  });
});
