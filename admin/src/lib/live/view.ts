// View models of the live page (data-model §3, "Derived for the live view"). Pure functions
// of the live state, so the page only renders.
import type { counter, queue_summary, service, ticket_t } from '$lib/api/types';
import type { live_data } from './live';

export type ticket_status = ticket_t['status'];
export const TICKET_STATUSES: readonly ticket_status[] = ['waiting', 'called', 'serving', 'done', 'missed', 'cancelled'];

/** Statuses a ticket can be cancelled from (contract: POST /tickets/{id}/cancel). */
export const CANCELLABLE: readonly ticket_status[] = ['waiting', 'called', 'missed'];
export const is_cancellable = (t: Pick<ticket_t, 'status'>): boolean => CANCELLABLE.includes(t.status);

export interface service_row {
  service: service;
  waiting: number;
  /** Estimate for a ticket issued now, in seconds; null = unknown. */
  estimated_wait: number | null;
  last_call: queue_summary['last_call'];
}

/** Active services in their order, with their queue. */
export function service_rows(d: Pick<live_data, 'services' | 'queues'>): service_row[] {
  const queues = new Map(d.queues.map((q) => [q.service_id, q]));
  return d.services
    .filter((s) => s.active)
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((service) => {
      const q = queues.get(service.id);
      return { service, waiting: q?.waiting_count ?? 0, estimated_wait: q?.estimated_wait_sec ?? null, last_call: q?.last_call ?? null };
    });
}

export interface counter_row {
  counter: counter;
  status: counter['status'];
  agent_user_id: string | null;
  /** Display name from GET /agents (CR-7); null until it is known. */
  agent_name: string | null;
  current_ticket: ticket_t | null;
}

/** Active counters by number, with their agent and the ticket they are on. */
export function counter_rows(d: Pick<live_data, 'counters' | 'tickets'>, agent_names: ReadonlyMap<string, string> = new Map()): counter_row[] {
  return d.counters
    .filter((c) => c.active)
    .sort((a, b) => a.number - b.number)
    .map((counter) => ({
      counter,
      status: counter.status,
      agent_user_id: counter.agent_user_id,
      agent_name: counter.agent_user_id ? (agent_names.get(counter.agent_user_id) ?? null) : null,
      current_ticket: counter.current_ticket_id ? (d.tickets.get(counter.current_ticket_id) ?? null) : null,
    }));
}

export interface ticket_filter {
  /** Ticket number: exact or prefix, case and spaces ignored ("a04" finds A045). */
  number?: string;
  service_id?: string;
  status?: ticket_status;
}

export function matches_ticket(t: ticket_t, f: ticket_filter): boolean {
  const n = (f.number ?? '').replace(/\s+/g, '').toUpperCase();
  if (n && !t.number.toUpperCase().startsWith(n)) return false;
  if (f.service_id && t.service_id !== f.service_id) return false;
  if (f.status && t.status !== f.status) return false;
  return true;
}

/** Today's tickets matching the filter, newest first; an exact number match comes first. */
export function filter_tickets(tickets: ReadonlyMap<string, ticket_t>, f: ticket_filter = {}): ticket_t[] {
  const n = (f.number ?? '').replace(/\s+/g, '').toUpperCase();
  return [...tickets.values()]
    .filter((t) => matches_ticket(t, f))
    .sort((a, b) => {
      if (n) {
        const ea = a.number.toUpperCase() === n ? 0 : 1;
        const eb = b.number.toUpperCase() === n ? 0 : 1;
        if (ea !== eb) return ea - eb;
      }
      return b.issued_at.localeCompare(a.issued_at);
    });
}

/** Waiting tickets of a service (named in the reset confirmation). */
export function waiting_of(tickets: ReadonlyMap<string, ticket_t>, service_id: string): ticket_t[] {
  return [...tickets.values()].filter((t) => t.service_id === service_id && t.status === 'waiting');
}
