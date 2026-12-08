// Today's tickets of a branch (research R4, data-model §3 `LiveState.tickets`). They are not
// in /live: the store reads every page of GET /tickets when the branch is selected and each
// time /events names `tickets`. A newer read supersedes an older one.
import { api, call } from '$lib/api/client';
import type { Ticket } from '$lib/api/types';

export const PAGE_SIZE = 500;

export interface TicketPage {
  items: Ticket[];
  nextCursor: string | null;
}
export type FetchPage = (q: { branchId: string; limit: number; cursor?: string }, signal: AbortSignal) => Promise<TicketPage>;

export const fetchTicketPage: FetchPage = (q, signal) =>
  call(api.GET('/tickets', { params: { query: q }, signal }));

/** Read every page of today's tickets. */
export async function readAllTickets(branchId: string, fetchPage: FetchPage, signal: AbortSignal): Promise<Ticket[]> {
  const all: Ticket[] = [];
  let cursor: string | undefined;
  do {
    const page = await fetchPage({ branchId, limit: PAGE_SIZE, ...(cursor ? { cursor } : {}) }, signal);
    all.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return all;
}

/** One read at a time; a newer read (or `cancel`) makes the older one return null. */
export class TicketLoader {
  #fetchPage: FetchPage;
  #generation = 0;
  #abort: AbortController | null = null;

  constructor(fetchPage: FetchPage = fetchTicketPage) {
    this.#fetchPage = fetchPage;
  }

  get loading(): boolean {
    return this.#abort !== null;
  }

  /** Read the tickets; null if superseded or cancelled. */
  async load(branchId: string): Promise<Map<string, Ticket> | null> {
    this.cancel();
    const generation = this.#generation;
    const abort = (this.#abort = new AbortController());
    try {
      const list = await readAllTickets(branchId, this.#fetchPage, abort.signal);
      if (generation !== this.#generation) return null;
      return new Map(list.map((t) => [t.id, t]));
    } catch (e) {
      if (generation !== this.#generation) return null;
      throw e;
    } finally {
      if (generation === this.#generation) this.#abort = null;
    }
  }

  cancel(): void {
    this.#generation++;
    this.#abort?.abort();
    this.#abort = null;
  }
}
