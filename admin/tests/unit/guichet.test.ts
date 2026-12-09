import { describe, expect, it } from 'vitest';
import { actions_of, pick_counter, queues_of, waiting_total } from '../../src/lib/guichet/counter';

const sorted = (s: Set<string>) => [...s].sort();

describe('counter actions', () => {
  it('a closed counter can only open', () => {
    expect(sorted(actions_of({ status: 'closed' }, null))).toEqual(['open']);
  });

  it('a paused counter opens again or closes, and calls nobody', () => {
    expect(sorted(actions_of({ status: 'paused' }, null))).toEqual(['close', 'open']);
  });

  it('an open counter with nobody calls the next customer', () => {
    expect(sorted(actions_of({ status: 'open' }, null))).toEqual(['call-next', 'close', 'pause']);
  });

  it('a called customer is called again, started, marked absent or transferred, not skipped', () => {
    const a = actions_of({ status: 'open' }, { status: 'called' });
    expect(sorted(a)).toEqual(['close', 'miss', 'pause', 'recall', 'start', 'transfer']);
  });

  it('a served customer is finished or transferred; the next call finishes it too', () => {
    expect(sorted(actions_of({ status: 'open' }, { status: 'serving' }))).toEqual(['call-next', 'close', 'complete', 'pause', 'transfer']);
  });

  it('a ticket already done counts as none', () => {
    expect(sorted(actions_of({ status: 'open' }, { status: 'done' }))).toEqual(['call-next', 'close', 'pause']);
  });
});

describe('counter queues', () => {
  const q = (service_id: number, waiting_count: number) => ({ branch_id: 1, service_id, waiting_count, estimated_wait_sec: null, next_tickets: [], last_call: null });

  it('follows the counter order and shows a service without a queue as empty', () => {
    const out = queues_of({ branch_id: 1, service_ids: [4, 1, 9] }, [q(1, 3), q(2, 5), q(4, 1)]);
    expect(out.map((x) => [x.service_id, x.waiting_count])).toEqual([[4, 1], [1, 3], [9, 0]]);
    expect(waiting_total(out)).toBe(4);
  });
});

describe('which counter', () => {
  const counters = [
    { id: 1, active: true },
    { id: 2, active: true },
    { id: 3, active: false },
  ];

  it('the one chosen here, else the agent’s, never an inactive one', () => {
    expect(pick_counter(counters, 2, 1)?.id).toBe(2);
    expect(pick_counter(counters, null, 1)?.id).toBe(1);
    expect(pick_counter(counters, 3, 1)?.id).toBe(1);
    expect(pick_counter(counters, 9, null)).toBeNull();
  });
});
