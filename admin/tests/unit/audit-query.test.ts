// US11: audit filters → GET /audit parameters, in the branch timezone.
import { describe, expect, it } from 'vitest';
import { action_key, audit_params, filter_problem, KNOWN_ACTIONS, PAGE_SIZE, user_options, type audit_filters } from '../../src/lib/audit/query';
import { add_days, is_date, last_days, period_bounds, start_of_day } from '../../src/lib/time/period';
import { DICTIONARIES } from '../../src/lib/i18n/index.svelte';

const f = (over: Partial<audit_filters> = {}): audit_filters => ({ period: { from: '2026-12-01', to: '2026-12-08' }, user_id: '', action: '', branch_id: '', ...over });

describe('period', () => {
  it('starts a day at local midnight, daylight saving included', () => {
    expect(new Date(start_of_day('2026-12-08', 'Africa/Algiers')).toISOString()).toBe('2026-12-07T23:00:00.000Z');
    expect(new Date(start_of_day('2026-07-01', 'Europe/Paris')).toISOString()).toBe('2026-06-30T22:00:00.000Z');
    expect(new Date(start_of_day('2026-03-29', 'Europe/Paris')).toISOString()).toBe('2026-03-28T23:00:00.000Z');
    expect(new Date(start_of_day('2026-12-08', 'UTC')).toISOString()).toBe('2026-12-08T00:00:00.000Z');
  });

  it('covers whole days, the end day included', () => {
    expect(period_bounds({ from: '2026-12-01', to: '2026-12-08' }, 'Africa/Algiers')).toEqual({
      from: '2026-11-30T23:00:00.000Z',
      to: '2026-12-08T23:00:00.000Z',
    });
  });

  it('counts the last days from the server day in the branch timezone', () => {
    // 23:30 UTC on Dec 8 is already Dec 9 in Algiers.
    expect(last_days(30, Date.parse('2026-12-08T23:30:00Z'), 'Africa/Algiers')).toEqual({ from: '2026-11-10', to: '2026-12-09' });
    expect(last_days(1, Date.parse('2026-12-08T10:00:00Z'), 'UTC')).toEqual({ from: '2026-12-08', to: '2026-12-08' });
  });

  it('checks dates', () => {
    expect(is_date('2026-02-29')).toBe(false);
    expect(is_date('2028-02-29')).toBe(true);
    expect(is_date('')).toBe(false);
    expect(add_days('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('audit_params', () => {
  it('sends the period and leaves empty filters out', () => {
    expect(audit_params(f(), 'UTC')).toEqual({ from: '2026-12-01T00:00:00.000Z', to: '2026-12-09T00:00:00.000Z', limit: PAGE_SIZE });
  });

  it('adds user, action, branch and the cursor of the next page', () => {
    expect(audit_params(f({ user_id: 'usr_admin', action: 'queue.reset', branch_id: 'br_east' }), 'UTC', '50')).toEqual({
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-09T00:00:00.000Z',
      limit: PAGE_SIZE,
      user_id: 'usr_admin',
      action: 'queue.reset',
      branch_id: 'br_east',
      cursor: '50',
    });
  });

  it('points out a wrong period', () => {
    expect(filter_problem(f())).toBeNull();
    expect(filter_problem(f({ period: { from: '2026-12-08', to: '2026-12-08' } }))).toBeNull();
    expect(filter_problem(f({ period: { from: '2026-12-09', to: '2026-12-08' } }))).toBe('order');
    expect(filter_problem(f({ period: { from: '', to: '2026-12-08' } }))).toBe('invalid');
  });
});

describe('actions', () => {
  it('labels known actions and leaves others raw', () => {
    expect(action_key('queue.reset')).toBe('audit.action.queue.reset');
    expect(action_key('something.new')).toBeNull();
  });

  it('has a label for every known action', () => {
    const missing = KNOWN_ACTIONS.filter((a) => !(`audit.action.${a}` in DICTIONARIES.fr));
    expect(missing).toEqual([]);
  });
});

describe('user_options', () => {
  const collator = new Intl.Collator('fr');
  const seen = [
    { user_id: 'usr_manager2', username: 'manager2' },
    { user_id: null, username: 'system' },
    { user_id: 'usr_admin', username: 'admin' },
    { user_id: 'usr_manager2', username: 'manager2' },
  ];

  it('uses the user list when there is one', () => {
    const listed = [{ id: 'usr_b', name: 'Bob' }, { id: 'usr_a', name: 'alice' }];
    expect(user_options(listed, seen, null, collator)).toEqual([{ id: 'usr_a', name: 'alice' }, { id: 'usr_b', name: 'Bob' }]);
  });

  it('falls back to the users met in the log, once each, without the system', () => {
    expect(user_options(null, seen, null, collator).map((u) => u.id)).toEqual(['usr_admin', 'usr_manager2']);
  });

  it('keeps the chosen user offered', () => {
    expect(user_options(null, [], { id: 'usr_x', name: 'x' }, collator)).toEqual([{ id: 'usr_x', name: 'x' }]);
  });
});
