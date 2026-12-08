// Today's tickets of a branch (research R4, data-model §3 `LiveState.tickets`). They are not
// in the snapshot: after each snapshot the store reads every page of GET /tickets. Ticket
// events that arrive during the read are buffered and applied after it, upserting by id. A
// ticket event carries the whole Ticket, so applying one twice is harmless.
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
  /** Ticket events seen since the read started; null when no read is running. */
  #buffer: Ticket[] | null = null;
  /** The day closed during the read: what the read returns may be yesterday's. */
  #dayClosed = false;

  constructor(fetchPage: FetchPage = fetchTicketPage) {
    this.#fetchPage = fetchPage;
  }

  get loading(): boolean {
    return this.#buffer !== null;
  }

  /** Read the tickets and merge the buffered events; null if superseded or cancelled. */
  async load(branchId: string): Promise<Map<string, Ticket> | null> {
    this.cancel();
    const generation = this.#generation;
    const abort = (this.#abort = new AbortController());
    this.#buffer = [];
    this.#dayClosed = false;
    let list: Ticket[];
    try {
      list = await readAllTickets(branchId, this.#fetchPage, abort.signal);
    } catch (e) {
      if (generation !== this.#generation) return null;
      this.#buffer = null;
      throw e;
    }
    if (generation !== this.#generation) return null;
    const tickets = new Map<string, Ticket>(this.#dayClosed ? [] : list.map((t) => [t.id, t]));
    for (const t of this.#buffer ?? []) tickets.set(t.id, t);
    this.#buffer = null;
    this.#abort = null;
    return tickets;
  }

  /** A ticket event was applied to the live state. */
  seen(ticket: Ticket): void {
    this.#buffer?.push(ticket);
  }

  /** `day.closed` arrived: drop what was buffered and what the read returns. */
  dayClosed(): void {
    if (!this.#buffer) return;
    this.#buffer = [];
    this.#dayClosed = true;
  }

  cancel(): void {
    this.#generation++;
    this.#abort?.abort();
    this.#abort = null;
    this.#buffer = null;
  }
}
