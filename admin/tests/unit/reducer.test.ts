import { describe, expect, it } from 'vitest';
import { msg, snap } from './helpers/live';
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
});
