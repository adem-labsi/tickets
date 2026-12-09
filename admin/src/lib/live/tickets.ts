// Today's tickets of a branch (research R4, data-model §3 `LiveState.tickets`). They are not
// in /live: the store reads every page of GET /tickets when the branch is selected and each
// time /events names `tickets`. A newer read supersedes an older one.
import { api, call } from '$lib/api/client';
import type { ticket_t } from '$lib/api/types';

export const PAGE_SIZE = 500;

export interface ticket_page {
  items: ticket_t[];
  next_cursor: string | null;
}
export type fetch_page = (q: { branch_id: string; limit: number; cursor?: string }, signal: AbortSignal) => Promise<ticket_page>;

export const fetch_ticket_page: fetch_page = (q, signal) =>
  call(api.GET('/tickets', { params: { query: q }, signal }));

/** Read every page of today's tickets. */
export async function read_all_tickets(branch_id: string, fetch_page: fetch_page, signal: AbortSignal): Promise<ticket_t[]> {
  const all: ticket_t[] = [];
  let cursor: string | undefined;
  do {
    const page = await fetch_page({ branch_id, limit: PAGE_SIZE, ...(cursor ? { cursor } : {}) }, signal);
    all.push(...page.items);
    cursor = page.next_cursor ?? undefined;
  } while (cursor);
  return all;
}

/** One read at a time; a newer read (or `cancel`) makes the older one return null. */
export class ticket_loader {
  #fetch_page: fetch_page;
  #generation = 0;
  #abort: AbortController | null = null;

  constructor(fetch_page: fetch_page = fetch_ticket_page) {
    this.#fetch_page = fetch_page;
  }

  get loading(): boolean {
    return this.#abort !== null;
  }

  /** Read the tickets; null if superseded or cancelled. */
  async load(branch_id: string): Promise<Map<string, ticket_t> | null> {
    this.cancel();
    const generation = this.#generation;
    const abort = (this.#abort = new AbortController());
    try {
      const list = await read_all_tickets(branch_id, this.#fetch_page, abort.signal);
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
