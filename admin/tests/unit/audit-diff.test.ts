// US11 (T118): before/after of an audit entry, key by key.
import { describe, expect, it } from 'vitest';
import { changes, diff, same_value } from '../../src/lib/audit/diff';

describe('diff', () => {
  it('marks added, removed, changed and unchanged keys', () => {
    expect(diff({ a: 1, b: 'x', c: true }, { a: 2, c: true, d: 'new' })).toEqual([
      { path: 'a', kind: 'changed', before: 1, after: 2 },
      { path: 'b', kind: 'removed', before: 'x', after: undefined },
      { path: 'c', kind: 'same', before: true, after: true },
      { path: 'd', kind: 'added', before: undefined, after: 'new' },
    ]);
  });

  it('walks nested objects to their leaves', () => {
    const before = { name: { fr: 'Caisse', en: 'Cash' }, hours: { mon: { open: '08:00', close: '16:00' } } };
    const after = { name: { fr: 'Caisse', en: 'Cash desk', ar: 'الصندوق' }, hours: { mon: { open: '08:30', close: '16:00' } } };
    expect(changes(diff(before, after))).toEqual([
      { path: 'name.en', kind: 'changed', before: 'Cash', after: 'Cash desk' },
      { path: 'name.ar', kind: 'added', before: undefined, after: 'الصندوق' },
      { path: 'hours.mon.open', kind: 'changed', before: '08:00', after: '08:30' },
    ]);
  });

  it('treats null as no value (a setting reset, a creation, a deletion)', () => {
    // settings.update: before holds the old stored values, null when none was stored.
    expect(diff({ 'missed_call.grace_minutes': null }, { 'missed_call.grace_minutes': 25 })).toEqual([
      { path: 'missed_call.grace_minutes', kind: 'added', before: undefined, after: 25 },
    ]);
    expect(diff({ 'missed_call.grace_minutes': 25 }, { 'missed_call.grace_minutes': null })).toEqual([
      { path: 'missed_call.grace_minutes', kind: 'removed', before: 25, after: undefined },
    ]);
    // service.create: no before; service.delete: no after.
    expect(diff(null, { id: 'svc_x', code: 'X' }).map((r) => [r.path, r.kind])).toEqual([['id', 'added'], ['code', 'added']]);
    expect(diff({ id: 'svc_x', code: 'X' }, null).map((r) => [r.path, r.kind])).toEqual([['id', 'removed'], ['code', 'removed']]);
    // queue.reset: a before without an after.
    expect(diff({ waiting: 4 }, null)).toEqual([{ path: 'waiting', kind: 'removed', before: 4, after: undefined }]);
  });

  it('gives nothing when neither side has a value', () => {
    expect(diff(null, null)).toEqual([]);
    expect(diff(undefined, {})).toEqual([]);
    expect(diff({ a: null }, { a: null })).toEqual([]);
  });

  it('compares arrays and scalars whole', () => {
    expect(diff({ service_ids: ['a', 'b'] }, { service_ids: ['a', 'b', 'c'] })).toEqual([
      { path: 'service_ids', kind: 'changed', before: ['a', 'b'], after: ['a', 'b', 'c'] },
    ]);
    expect(diff({ service_ids: ['a'] }, { service_ids: ['a'] })[0]!.kind).toBe('same');
    expect(diff('fr', 'en')).toEqual([{ path: '', kind: 'changed', before: 'fr', after: 'en' }]);
    expect(diff(3, 3)).toEqual([{ path: '', kind: 'same', before: 3, after: 3 }]);
  });

  it('shows a value that turns into an object, or back, as one change', () => {
    expect(diff({ logo: 'ast_1' }, { logo: { id: 'ast_2' } })).toEqual([
      { path: 'logo', kind: 'changed', before: 'ast_1', after: { id: 'ast_2' } },
    ]);
  });
});

describe('same_value', () => {
  it('ignores key order and null keys', () => {
    expect(same_value({ a: 1, b: { c: [1, 2] } }, { b: { c: [1, 2] }, a: 1 })).toBe(true);
    expect(same_value({ a: 1, b: null }, { a: 1 })).toBe(true);
    expect(same_value([1, 2], [2, 1])).toBe(false);
    expect(same_value({ a: 1 }, { a: '1' })).toBe(false);
  });
});
