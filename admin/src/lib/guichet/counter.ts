// Counter screen (agent): what the counter allows now, and the queues it serves.
// The server decides (409 answers); this only hides buttons that would surely be refused.
import type { counter, queue_summary, ticket_t } from '$lib/api/types';

export type counter_action = 'open' | 'pause' | 'close' | 'call-next' | 'recall' | 'start' | 'complete' | 'miss' | 'transfer';

/** Actions of the counter in this state, with the ticket it is on (null = none). */
export function actions_of(c: Pick<counter, 'status'>, current: Pick<ticket_t, 'status'> | null): Set<counter_action> {
  const out = new Set<counter_action>();
  if (c.status !== 'open') out.add('open');
  if (c.status === 'open') out.add('pause');
  if (c.status !== 'closed') out.add('close');
  const on = current && (current.status === 'called' || current.status === 'serving') ? current.status : null;
  // A called ticket must be started, missed or transferred first; a serving one is finished by the next call.
  if (c.status === 'open' && on !== 'called') out.add('call-next');
  if (on === 'called') for (const a of ['recall', 'start', 'miss', 'transfer'] as const) out.add(a);
  if (on === 'serving') for (const a of ['complete', 'transfer'] as const) out.add(a);
  return out;
}

/** The queues of the counter's services, in the counter's order (a service without a queue reads as empty). */
export function queues_of(c: Pick<counter, 'service_ids' | 'branch_id'>, queues: readonly queue_summary[]): queue_summary[] {
  return c.service_ids.map(
    (service_id) =>
      queues.find((q) => q.service_id === service_id) ?? {
        branch_id: c.branch_id,
        service_id,
        waiting_count: 0,
        estimated_wait_sec: null,
        next_tickets: [],
        last_call: null,
      },
  );
}

/** Customers waiting for the counter, all its services together. */
export function waiting_total(queues: readonly Pick<queue_summary, 'waiting_count'>[]): number {
  return queues.reduce((n, q) => n + q.waiting_count, 0);
}

/** The counter to show: the one chosen on this screen, else the agent's, else none. */
export function pick_counter<C extends Pick<counter, 'id' | 'active'>>(counters: readonly C[], chosen: number | null, assigned: number | null): C | null {
  const usable = counters.filter((c) => c.active);
  return usable.find((c) => c.id === chosen) ?? usable.find((c) => c.id === assigned) ?? null;
}
