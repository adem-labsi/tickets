// US11: audit filters → GET /audit parameters, in the branch timezone.
import { describe, expect, it } from 'vitest';
import { actionKey, auditParams, filterProblem, KNOWN_ACTIONS, PAGE_SIZE, userOptions, type AuditFilters } from '../../src/lib/audit/query';
import { addDays, isDate, lastDays, periodBounds, startOfDay } from '../../src/lib/time/period';
import { DICTIONARIES } from '../../src/lib/i18n/index.svelte';

const f = (over: Partial<AuditFilters> = {}): AuditFilters => ({ period: { from: '2026-12-01', to: '2026-12-08' }, userId: '', action: '', branchId: '', ...over });

describe('period', () => {
  it('starts a day at local midnight, daylight saving included', () => {
    expect(new Date(startOfDay('2026-12-08', 'Africa/Algiers')).toISOString()).toBe('2026-12-07T23:00:00.000Z');
    expect(new Date(startOfDay('2026-07-01', 'Europe/Paris')).toISOString()).toBe('2026-06-30T22:00:00.000Z');
    expect(new Date(startOfDay('2026-03-29', 'Europe/Paris')).toISOString()).toBe('2026-03-28T23:00:00.000Z');
    expect(new Date(startOfDay('2026-12-08', 'UTC')).toISOString()).toBe('2026-12-08T00:00:00.000Z');
  });

  it('covers whole days, the end day included', () => {
    expect(periodBounds({ from: '2026-12-01', to: '2026-12-08' }, 'Africa/Algiers')).toEqual({
      from: '2026-11-30T23:00:00.000Z',
      to: '2026-12-08T23:00:00.000Z',
    });
  });

  it('counts the last days from the server day in the branch timezone', () => {
    // 23:30 UTC on Dec 8 is already Dec 9 in Algiers.
    expect(lastDays(30, Date.parse('2026-12-08T23:30:00Z'), 'Africa/Algiers')).toEqual({ from: '2026-11-10', to: '2026-12-09' });
    expect(lastDays(1, Date.parse('2026-12-08T10:00:00Z'), 'UTC')).toEqual({ from: '2026-12-08', to: '2026-12-08' });
  });

  it('checks dates', () => {
    expect(isDate('2026-02-29')).toBe(false);
    expect(isDate('2028-02-29')).toBe(true);
    expect(isDate('')).toBe(false);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('auditParams', () => {
  it('sends the period and leaves empty filters out', () => {
    expect(auditParams(f(), 'UTC')).toEqual({ from: '2026-12-01T00:00:00.000Z', to: '2026-12-09T00:00:00.000Z', limit: PAGE_SIZE });
  });

  it('adds user, action, branch and the cursor of the next page', () => {
    expect(auditParams(f({ userId: 'usr_admin', action: 'queue.reset', branchId: 'br_east' }), 'UTC', '50')).toEqual({
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-09T00:00:00.000Z',
      limit: PAGE_SIZE,
      userId: 'usr_admin',
      action: 'queue.reset',
      branchId: 'br_east',
      cursor: '50',
    });
  });

  it('points out a wrong period', () => {
    expect(filterProblem(f())).toBeNull();
    expect(filterProblem(f({ period: { from: '2026-12-08', to: '2026-12-08' } }))).toBeNull();
    expect(filterProblem(f({ period: { from: '2026-12-09', to: '2026-12-08' } }))).toBe('order');
    expect(filterProblem(f({ period: { from: '', to: '2026-12-08' } }))).toBe('invalid');
  });
});

describe('actions', () => {
  it('labels known actions and leaves others raw', () => {
    expect(actionKey('queue.reset')).toBe('audit.action.queue.reset');
    expect(actionKey('something.new')).toBeNull();
  });

  it('has a label for every known action', () => {
    const missing = KNOWN_ACTIONS.filter((a) => !(`audit.action.${a}` in DICTIONARIES.fr));
    expect(missing).toEqual([]);
  });
});

describe('userOptions', () => {
  const collator = new Intl.Collator('fr');
  const seen = [
    { userId: 'usr_manager2', username: 'manager2' },
    { userId: null, username: 'system' },
    { userId: 'usr_admin', username: 'admin' },
    { userId: 'usr_manager2', username: 'manager2' },
  ];

  it('uses the user list when there is one', () => {
    const listed = [{ id: 'usr_b', name: 'Bob' }, { id: 'usr_a', name: 'alice' }];
    expect(userOptions(listed, seen, null, collator)).toEqual([{ id: 'usr_a', name: 'alice' }, { id: 'usr_b', name: 'Bob' }]);
  });

  it('falls back to the users met in the log, once each, without the system', () => {
    expect(userOptions(null, seen, null, collator).map((u) => u.id)).toEqual(['usr_admin', 'usr_manager2']);
  });

  it('keeps the chosen user offered', () => {
    expect(userOptions(null, [], { id: 'usr_x', name: 'x' }, collator)).toEqual([{ id: 'usr_x', name: 'x' }]);
  });
});
