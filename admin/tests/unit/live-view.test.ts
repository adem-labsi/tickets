import { describe, expect, it } from 'vitest';
import { ticket } from './helpers/live';
import { counterRows, filterTickets, isCancellable, serviceRows, TICKET_STATUSES, waitingOf } from '../../src/lib/live/view';
import type { Counter, Service, Ticket } from '../../src/lib/api/types';
import type { LiveData } from '../../src/lib/live/reducer';

type QueueSummary = LiveData['queues'][number];

const svc = (id: string, sortOrder: number, active = true): Service => ({ id, code: id.slice(-1).toUpperCase(), name: { fr: id }, active, sortOrder });
const queue = (serviceId: string, waitingCount: number, estimatedWaitSec: number | null = 60): QueueSummary => ({
  branchId: 'br_central',
  serviceId,
  waitingCount,
  estimatedWaitSec,
  nextTickets: [],
  lastCall: null,
});
const counter = (id: string, number: number, over: Partial<Counter> = {}): Counter => ({
  id,
  branchId: 'br_central',
  number,
  name: { fr: `Guichet ${number}` },
  serviceIds: [],
  status: 'open',
  currentTicketId: null,
  agentUserId: null,
  active: true,
  ...over,
});
const map = (...ts: Ticket[]) => new Map(ts.map((t) => [t.id, t]));

describe('serviceRows', () => {
  it('lists active services in order with waiting, estimate and last call', () => {
    const lastCall = { ticketId: 't', number: 'B002', serviceId: 'svc_b', counterId: 'c', counterNumber: 2, calledAt: '2026-12-08T09:00:00Z', recall: false };
    const rows = serviceRows({
      services: [svc('svc_b', 2), svc('svc_a', 1), svc('svc_x', 0, false)],
      queues: [queue('svc_a', 3, 240), { ...queue('svc_b', 0, null), lastCall } as QueueSummary],
    });
    expect(rows.map((r) => [r.service.id, r.waiting, r.estimatedWait, r.lastCall?.number ?? null])).toEqual([
      ['svc_a', 3, 240, null],
      ['svc_b', 0, null, 'B002'],
    ]);
  });

  it('a service without a queue summary shows 0 waiting', () => {
    expect(serviceRows({ services: [svc('svc_a', 1)], queues: [] })[0]).toMatchObject({ waiting: 0, estimatedWait: null });
  });
});

describe('counterRows', () => {
  it('gives status, agent and current ticket, by number, active only', () => {
    const t = ticket({ id: 'tk_9', number: 'A009', status: 'serving' });
    const rows = counterRows(
      {
        counters: [
          counter('c2', 2, { status: 'paused', agentUserId: 'usr_agent2' }),
          counter('c1', 1, { currentTicketId: 'tk_9', agentUserId: 'usr_agent1' }),
          counter('c3', 3, { active: false }),
          counter('c4', 4, { status: 'closed', currentTicketId: 'tk_unknown' }),
        ],
        tickets: map(t),
      },
      new Map([['usr_agent1', 'Amina B.']]),
    );
    expect(rows.map((r) => [r.counter.number, r.status, r.agentName, r.agentUserId, r.currentTicket?.number ?? null])).toEqual([
      [1, 'open', 'Amina B.', 'usr_agent1', 'A009'],
      [2, 'paused', null, 'usr_agent2', null],
      [4, 'closed', null, null, null],
    ]);
  });
});

describe('filterTickets', () => {
  const tickets = map(
    ticket({ id: '1', number: 'A045', serviceId: 'svc_a', status: 'waiting', issuedAt: '2026-12-08T09:01:00Z' }),
    ticket({ id: '2', number: 'A04', serviceId: 'svc_a', status: 'done', issuedAt: '2026-12-08T08:00:00Z' }),
    ticket({ id: '3', number: 'B045', serviceId: 'svc_b', status: 'waiting', issuedAt: '2026-12-08T09:05:00Z' }),
    ticket({ id: '4', number: 'A046', serviceId: 'svc_a', status: 'cancelled', issuedAt: '2026-12-08T09:03:00Z' }),
  );
  const numbers = (ts: Ticket[]) => ts.map((t) => t.number);

  it('without filter: all, newest first', () => {
    expect(numbers(filterTickets(tickets))).toEqual(['B045', 'A046', 'A045', 'A04']);
  });
  it('by number: exact first, then prefix matches; case and spaces ignored', () => {
    expect(numbers(filterTickets(tickets, { number: ' a04 ' }))).toEqual(['A04', 'A046', 'A045']);
    expect(numbers(filterTickets(tickets, { number: 'A045' }))).toEqual(['A045']);
    expect(numbers(filterTickets(tickets, { number: '045' }))).toEqual([]); // prefix, not substring
  });
  it('by service and status, combined', () => {
    expect(numbers(filterTickets(tickets, { serviceId: 'svc_a' }))).toEqual(['A046', 'A045', 'A04']);
    expect(numbers(filterTickets(tickets, { status: 'waiting' }))).toEqual(['B045', 'A045']);
    expect(numbers(filterTickets(tickets, { serviceId: 'svc_a', status: 'waiting', number: 'A' }))).toEqual(['A045']);
  });
  it('waitingOf lists the waiting tickets of one service', () => {
    expect(numbers(waitingOf(tickets, 'svc_a'))).toEqual(['A045']);
  });
});

describe('isCancellable', () => {
  it('only waiting, called and missed tickets', () => {
    expect(TICKET_STATUSES.filter((status) => isCancellable({ status }))).toEqual(['waiting', 'called', 'missed']);
  });
});
