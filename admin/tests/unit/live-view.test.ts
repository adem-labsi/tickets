import { describe, expect, it } from 'vitest';
import { ticket } from './helpers/live';
import { counter_rows, filter_tickets, is_cancellable, service_rows, TICKET_STATUSES, waiting_of } from '../../src/lib/live/view';
import type { counter, service, ticket_t } from '../../src/lib/api/types';
import type { live_data } from '../../src/lib/live/live';

type queue_summary = live_data['queues'][number];

const svc = (id: string, sort_order: number, active = true): service => ({ id, code: id.slice(-1).toUpperCase(), name: { fr: id }, active, sort_order });
const queue = (service_id: string, waiting_count: number, estimated_wait_sec: number | null = 60): queue_summary => ({
  branch_id: 'br_central',
  service_id,
  waiting_count,
  estimated_wait_sec,
  next_tickets: [],
  last_call: null,
});
const counter = (id: string, number: number, over: Partial<counter> = {}): counter => ({
  id,
  branch_id: 'br_central',
  number,
  name: { fr: `Guichet ${number}` },
  service_ids: [],
  status: 'open',
  current_ticket_id: null,
  agent_user_id: null,
  active: true,
  ...over,
});
const map = (...ts: ticket_t[]) => new Map(ts.map((t) => [t.id, t]));

describe('service_rows', () => {
  it('lists active services in order with waiting, estimate and last call', () => {
    const last_call = { ticket_id: 't', number: 'B002', service_id: 'svc_b', counter_id: 'c', counter_number: 2, called_at: '2026-12-08T09:00:00Z', recall: false };
    const rows = service_rows({
      services: [svc('svc_b', 2), svc('svc_a', 1), svc('svc_x', 0, false)],
      queues: [queue('svc_a', 3, 240), { ...queue('svc_b', 0, null), last_call } as queue_summary],
    });
    expect(rows.map((r) => [r.service.id, r.waiting, r.estimated_wait, r.last_call?.number ?? null])).toEqual([
      ['svc_a', 3, 240, null],
      ['svc_b', 0, null, 'B002'],
    ]);
  });

  it('a service without a queue summary shows 0 waiting', () => {
    expect(service_rows({ services: [svc('svc_a', 1)], queues: [] })[0]).toMatchObject({ waiting: 0, estimated_wait: null });
  });
});

describe('counter_rows', () => {
  it('gives status, agent and current ticket, by number, active only', () => {
    const t = ticket({ id: 'tk_9', number: 'A009', status: 'serving' });
    const rows = counter_rows(
      {
        counters: [
          counter('c2', 2, { status: 'paused', agent_user_id: 'usr_agent2' }),
          counter('c1', 1, { current_ticket_id: 'tk_9', agent_user_id: 'usr_agent1' }),
          counter('c3', 3, { active: false }),
          counter('c4', 4, { status: 'closed', current_ticket_id: 'tk_unknown' }),
        ],
        tickets: map(t),
      },
      new Map([['usr_agent1', 'Amina B.']]),
    );
    expect(rows.map((r) => [r.counter.number, r.status, r.agent_name, r.agent_user_id, r.current_ticket?.number ?? null])).toEqual([
      [1, 'open', 'Amina B.', 'usr_agent1', 'A009'],
      [2, 'paused', null, 'usr_agent2', null],
      [4, 'closed', null, null, null],
    ]);
  });
});

describe('filter_tickets', () => {
  const tickets = map(
    ticket({ id: '1', number: 'A045', service_id: 'svc_a', status: 'waiting', issued_at: '2026-12-08T09:01:00Z' }),
    ticket({ id: '2', number: 'A04', service_id: 'svc_a', status: 'done', issued_at: '2026-12-08T08:00:00Z' }),
    ticket({ id: '3', number: 'B045', service_id: 'svc_b', status: 'waiting', issued_at: '2026-12-08T09:05:00Z' }),
    ticket({ id: '4', number: 'A046', service_id: 'svc_a', status: 'cancelled', issued_at: '2026-12-08T09:03:00Z' }),
  );
  const numbers = (ts: ticket_t[]) => ts.map((t) => t.number);

  it('without filter: all, newest first', () => {
    expect(numbers(filter_tickets(tickets))).toEqual(['B045', 'A046', 'A045', 'A04']);
  });
  it('by number: exact first, then prefix matches; case and spaces ignored', () => {
    expect(numbers(filter_tickets(tickets, { number: ' a04 ' }))).toEqual(['A04', 'A046', 'A045']);
    expect(numbers(filter_tickets(tickets, { number: 'A045' }))).toEqual(['A045']);
    expect(numbers(filter_tickets(tickets, { number: '045' }))).toEqual([]); // prefix, not substring
  });
  it('by service and status, combined', () => {
    expect(numbers(filter_tickets(tickets, { service_id: 'svc_a' }))).toEqual(['A046', 'A045', 'A04']);
    expect(numbers(filter_tickets(tickets, { status: 'waiting' }))).toEqual(['B045', 'A045']);
    expect(numbers(filter_tickets(tickets, { service_id: 'svc_a', status: 'waiting', number: 'A' }))).toEqual(['A045']);
  });
  it('waiting_of lists the waiting tickets of one service', () => {
    expect(numbers(waiting_of(tickets, 'svc_a'))).toEqual(['A045']);
  });
});

describe('is_cancellable', () => {
  it('only waiting, called and missed tickets', () => {
    expect(TICKET_STATUSES.filter((status) => is_cancellable({ status }))).toEqual(['waiting', 'called', 'missed']);
  });
});
