import { describe, expect, it } from 'vitest';
import { msg, snap, ticket } from './helpers/live';
import { reduce, type LiveData } from '../../src/lib/live/reducer';

function start(): LiveData {
  return reduce(null, snap()).state!;
}

describe('reducer', () => {
  it('a snapshot replaces the state and sets the clock', () => {
    const r = reduce(null, snap());
    expect(r.state?.lastEventId).toBe(10);
    expect(r.state?.branch.id).toBe('br_central');
    expect(r.effects).toEqual([{ type: 'snapshot' }, { type: 'clock', serverTime: '2026-12-08T09:00:00Z' }]);
    const again = reduce(r.state, snap({ lastEventId: 50, services: [{ id: 's' } as never] }));
    expect(again.state?.lastEventId).toBe(50);
    expect(again.state?.services).toHaveLength(1);
  });

  it('a new snapshot keeps the tickets until they are read again', () => {
    const s = start();
    s.tickets.set('t1', { id: 't1' } as never);
    expect(reduce(s, snap()).state?.tickets.get('t1')).toBeDefined();
  });

  it('drops events with id <= lastEventId', () => {
    const s = start();
    for (const id of [5, 10]) {
      const r = reduce(s, msg({ type: 'settings.changed', id, data: { keys: ['theme.primary'], effective: { 'theme.primary': '#ffffff' } } }));
      expect(r.state).toBe(s);
      expect(r.effects).toEqual([]);
    }
  });

  it('applies newer events and advances lastEventId (ids need not be contiguous)', () => {
    const s = start();
    const r = reduce(s, msg({ type: 'settings.changed', id: 17, data: { keys: ['theme.primary'], effective: { 'theme.primary': '#ffffff' } } }));
    expect(r.state?.lastEventId).toBe(17);
    expect(r.state?.settings['theme.primary']).toBe('#ffffff');
    expect(r.state?.settings['ui.defaultLanguage']).toBe('fr');
    expect(r.effects).toEqual([{ type: 'settings.changed', keys: ['theme.primary'] }]);
    expect(s.settings['theme.primary']).toBe('#000000'); // input untouched
  });

  it('merges texts and replaces assets', () => {
    let s = start();
    s = reduce(s, msg({ type: 'texts.changed', id: 11, data: { keys: ['tv.title'], effective: { 'tv.title': { fr: 'Bienvenue', en: 'Welcome' } } } })).state!;
    expect(s.texts['tv.title']).toEqual({ fr: 'Bienvenue', en: 'Welcome' });
    const r = reduce(s, msg({ type: 'assets.changed', id: 12, data: { assets: [{ id: 'as_1' }] } }));
    expect(r.state?.assets).toEqual([{ id: 'as_1' }]);
    expect(r.effects).toEqual([{ type: 'assets.changed' }]);
  });

  it('applies id-less pong and error without id checks', () => {
    const s = start();
    expect(reduce(s, msg({ type: 'pong', data: { serverTime: '2026-12-08T10:00:00Z' } })).effects).toEqual([
      { type: 'clock', serverTime: '2026-12-08T10:00:00Z' },
    ]);
    expect(reduce(s, msg({ type: 'error', data: { code: 'bad_branch', message: 'x' } })).effects).toEqual([
      { type: 'error', code: 'bad_branch', message: 'x' },
    ]);
  });

  it('ignores events before the first snapshot', () => {
    const r = reduce(null, msg({ type: 'assets.changed', id: 3, data: { assets: [] } }));
    expect(r.state).toBeNull();
  });

  const ticketEvents = [
    ['ticket.created', {}],
    ['ticket.called', { counter: { id: 'ctr_c1', number: 1 } }],
    ['ticket.recalled', { counter: { id: 'ctr_c1', number: 1 }, auto: false }],
    ['ticket.serving', {}],
    ['ticket.done', {}],
    ['ticket.missed', { policy: 'grace', requeued: false, reason: 'noShow' }],
    ['ticket.cancelled', { reason: 'manual' }],
    ['ticket.transferred', { fromServiceId: 'svc_a', toServiceId: 'svc_b' }],
  ] as const;

  it.each(ticketEvents)('%s upserts data.ticket and reports it', (type, extra) => {
    const s = start();
    s.tickets.set('tk_1', ticket({ status: 'waiting' }));
    const t = ticket({ status: 'called', counterId: 'ctr_c1' });
    const r = reduce(s, msg({ type, id: 11, data: { ticket: t, ...extra } }));
    expect(r.state?.tickets.get('tk_1')).toEqual(t);
    expect(r.state?.lastEventId).toBe(11);
    expect(r.effects).toEqual([{ type: 'ticket', ticket: t }]);
    expect(s.tickets.get('tk_1')?.status).toBe('waiting'); // input untouched

    const n = reduce(s, msg({ type, id: 12, data: { ticket: ticket({ id: 'tk_2' }), ...extra } }));
    expect(n.state?.tickets.size).toBe(2); // unknown ticket added
  });

  it('applying the same ticket twice gives the same state', () => {
    const t = ticket({ status: 'serving' });
    const once = reduce(start(), msg({ type: 'ticket.serving', id: 11, data: { ticket: t } })).state!;
    const twice = reduce({ ...once, lastEventId: 10 }, msg({ type: 'ticket.serving', id: 11, data: { ticket: t } })).state!;
    expect([...twice.tickets]).toEqual([...once.tickets]);
  });

  it('queue.updated replaces the summary of that service only', () => {
    const qa = { branchId: 'br_central', serviceId: 'svc_a', waitingCount: 1, estimatedWaitSec: 60, nextTickets: [] as [], lastCall: null };
    const qb = { ...qa, serviceId: 'svc_b', waitingCount: 4 };
    const s = reduce(null, snap({ queues: [qa, qb] })).state!;
    const r = reduce(s, msg({ type: 'queue.updated', id: 11, data: { queue: { ...qa, waitingCount: 2 } } })).state!;
    expect(r.queues.map((q) => q.waitingCount)).toEqual([2, 4]);
    const added = reduce(r, msg({ type: 'queue.updated', id: 12, data: { queue: { ...qa, serviceId: 'svc_c' } } })).state!;
    expect(added.queues).toHaveLength(3);
  });

  it('counter.updated replaces that counter only', () => {
    const c1 = { id: 'ctr_c1', branchId: 'br_central', number: 1, name: { fr: 'Guichet 1' }, serviceIds: [], status: 'open', currentTicketId: null, agentUserId: 'usr_agent1', active: true };
    const c2 = { ...c1, id: 'ctr_c2', number: 2 };
    const s = reduce(null, snap({ counters: [c1, c2] as never })).state!;
    const r = reduce(s, msg({ type: 'counter.updated', id: 11, data: { counter: { ...c1, status: 'paused' } } })).state!;
    expect(r.counters.map((c) => c.status)).toEqual(['paused', 'open']);
    expect(reduce(s, msg({ type: 'counter.updated', id: 11, data: { counter: c1 } })).effects).toEqual([{ type: 'counter', agentUserId: 'usr_agent1' }]);
  });

  it('day.closed clears the tickets', () => {
    const s = start();
    s.tickets.set('tk_1', ticket());
    const r = reduce(s, msg({ type: 'day.closed', id: 11, data: { date: '2026-12-08' } }));
    expect(r.state?.tickets.size).toBe(0);
    expect(r.effects).toEqual([{ type: 'day.closed' }]);
  });

  it('a snapshot starts with the tickets not loaded', () => {
    expect(start().ticketsLoaded).toBe(false);
  });

  describe('display.status (US8)', () => {
    const tv = (over: object = {}) => ({ id: 'dsp_hall', branchId: 'br_central', key: 'k', name: 'Hall', location: '', status: 'online', lastSeenAt: '2026-12-08T08:00:00Z', playlistId: null, layoutOverrides: {}, appVersion: null, isNew: false, ...over });
    const withTv = () => reduce(null, snap({ displays: [tv(), tv({ id: 'dsp_floor', name: 'Étage' })] as never })).state!;

    it('updates status and last seen of that display only, without an id check', () => {
      const s = withTv();
      const r = reduce(s, msg({ type: 'display.status', data: { displayId: 'dsp_hall', status: 'offline', lastSeenAt: '2026-12-08T09:05:00Z' } }));
      expect(r.effects).toEqual([]);
      expect(r.state?.displays[0]).toMatchObject({ id: 'dsp_hall', status: 'offline', lastSeenAt: '2026-12-08T09:05:00Z', name: 'Hall' });
      expect(r.state?.displays[1]).toBe(s.displays[1]);
      expect(r.state?.lastEventId).toBe(s.lastEventId);
      expect(s.displays[0]?.status).toBe('online'); // input untouched
    });

    it('an unknown display asks for GET /displays and changes nothing', () => {
      const s = withTv();
      const r = reduce(s, msg({ type: 'display.status', data: { displayId: 'dsp_new', status: 'online', lastSeenAt: '2026-12-08T09:05:00Z' } }));
      expect(r.state).toBe(s);
      expect(r.effects).toEqual([{ type: 'displays.unknown', displayId: 'dsp_new' }]);
    });
  });
});
