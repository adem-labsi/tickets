// View models of the live page (data-model §3, "Derived for the live view"). Pure functions
// of the live state, so the page only renders.
import type { Counter, QueueSummary, Service, Ticket } from '$lib/api/types';
import type { LiveData } from './reducer';

export type TicketStatus = Ticket['status'];
export const TICKET_STATUSES: readonly TicketStatus[] = ['waiting', 'called', 'serving', 'done', 'missed', 'cancelled'];

/** Statuses a ticket can be cancelled from (contract: POST /tickets/{id}/cancel). */
export const CANCELLABLE: readonly TicketStatus[] = ['waiting', 'called', 'missed'];
export const isCancellable = (t: Pick<Ticket, 'status'>): boolean => CANCELLABLE.includes(t.status);

export interface ServiceRow {
  service: Service;
  waiting: number;
  /** Estimate for a ticket issued now, in seconds; null = unknown. */
  estimatedWait: number | null;
  lastCall: QueueSummary['lastCall'];
}

/** Active services in their order, with their queue. */
export function serviceRows(d: Pick<LiveData, 'services' | 'queues'>): ServiceRow[] {
  const queues = new Map(d.queues.map((q) => [q.serviceId, q]));
  return d.services
    .filter((s) => s.active)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((service) => {
      const q = queues.get(service.id);
      return { service, waiting: q?.waitingCount ?? 0, estimatedWait: q?.estimatedWaitSec ?? null, lastCall: q?.lastCall ?? null };
    });
}

export interface CounterRow {
  counter: Counter;
  status: Counter['status'];
  agentUserId: string | null;
  /** Display name when the role may list users; otherwise null (see contract gap note). */
  agentName: string | null;
  currentTicket: Ticket | null;
}

/** Active counters by number, with their agent and the ticket they are on. */
export function counterRows(d: Pick<LiveData, 'counters' | 'tickets'>, agentNames: ReadonlyMap<string, string> = new Map()): CounterRow[] {
  return d.counters
    .filter((c) => c.active)
    .sort((a, b) => a.number - b.number)
    .map((counter) => ({
      counter,
      status: counter.status,
      agentUserId: counter.agentUserId,
      agentName: counter.agentUserId ? (agentNames.get(counter.agentUserId) ?? null) : null,
      currentTicket: counter.currentTicketId ? (d.tickets.get(counter.currentTicketId) ?? null) : null,
    }));
}

export interface TicketFilter {
  /** Ticket number: exact or prefix, case and spaces ignored ("a04" finds A045). */
  number?: string;
  serviceId?: string;
  status?: TicketStatus;
}

export function matchesTicket(t: Ticket, f: TicketFilter): boolean {
  const n = (f.number ?? '').replace(/\s+/g, '').toUpperCase();
  if (n && !t.number.toUpperCase().startsWith(n)) return false;
  if (f.serviceId && t.serviceId !== f.serviceId) return false;
  if (f.status && t.status !== f.status) return false;
  return true;
}

/** Today's tickets matching the filter, newest first; an exact number match comes first. */
export function filterTickets(tickets: ReadonlyMap<string, Ticket>, f: TicketFilter = {}): Ticket[] {
  const n = (f.number ?? '').replace(/\s+/g, '').toUpperCase();
  return [...tickets.values()]
    .filter((t) => matchesTicket(t, f))
    .sort((a, b) => {
      if (n) {
        const ea = a.number.toUpperCase() === n ? 0 : 1;
        const eb = b.number.toUpperCase() === n ? 0 : 1;
        if (ea !== eb) return ea - eb;
      }
      return b.issuedAt.localeCompare(a.issuedAt);
    });
}

/** Waiting tickets of a service (named in the reset confirmation). */
export function waitingOf(tickets: ReadonlyMap<string, Ticket>, serviceId: string): Ticket[] {
  return [...tickets.values()].filter((t) => t.serviceId === serviceId && t.status === 'waiting');
}
