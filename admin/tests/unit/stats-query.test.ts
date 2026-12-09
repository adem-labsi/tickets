import { describe, expect, it } from 'vitest';
import {
  addDays,
  baseParams,
  breakdownsFor,
  exportFileName,
  intervalFor,
  isDate,
  isEmpty,
  periodBounds,
  periodDays,
  periodProblem,
  pickBreakdown,
  presetOf,
  presetPeriod,
  startOfDay,
} from '../../src/lib/stats/query';

// 2026-12-08 00:30 in Algiers (UTC+1) is still 2026-12-07 in UTC.
const NOW = Date.parse('2026-12-07T23:30:00Z');

describe('stats query', () => {
  it('reads presets in the branch timezone, not UTC', () => {
    expect(presetPeriod('today', NOW, 'Africa/Algiers')).toEqual({ from: '2026-12-08', to: '2026-12-08' });
    expect(presetPeriod('today', NOW, 'UTC')).toEqual({ from: '2026-12-07', to: '2026-12-07' });
    expect(presetPeriod('yesterday', NOW, 'Africa/Algiers')).toEqual({ from: '2026-12-07', to: '2026-12-07' });
    expect(presetPeriod('last7', NOW, 'Africa/Algiers')).toEqual({ from: '2026-12-02', to: '2026-12-08' });
    expect(presetPeriod('last30', NOW, 'Africa/Algiers')).toEqual({ from: '2026-11-09', to: '2026-12-08' });
    expect(presetOf({ from: '2026-12-02', to: '2026-12-08' }, NOW, 'Africa/Algiers')).toBe('last7');
    expect(presetOf({ from: '2026-12-01', to: '2026-12-08' }, NOW, 'Africa/Algiers')).toBeNull();
  });

  it('counts and moves days across months and years', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(periodDays({ from: '2026-12-02', to: '2026-12-08' })).toBe(7);
    expect(periodDays({ from: '2026-12-08', to: '2026-12-08' })).toBe(1);
  });

  it('checks the dates typed', () => {
    expect(isDate('2026-02-29')).toBe(false);
    expect(isDate('2028-02-29')).toBe(true);
    expect(isDate('08/12/2026')).toBe(false);
    expect(periodProblem({ from: '2026-12-01', to: '2026-12-08' })).toBeNull();
    expect(periodProblem({ from: '', to: '2026-12-08' })).toBe('invalid');
    expect(periodProblem({ from: '2026-12-09', to: '2026-12-08' })).toBe('order');
    expect(periodProblem({ from: '2024-01-01', to: '2026-12-08' })).toBe('tooLong');
  });

  it('turns a period into server instants at the branch midnight', () => {
    expect(periodBounds({ from: '2026-12-02', to: '2026-12-08' }, 'Africa/Algiers')).toEqual({
      from: '2026-12-01T23:00:00.000Z',
      to: '2026-12-08T23:00:00.000Z',
    });
    expect(periodBounds({ from: '2026-12-08', to: '2026-12-08' }, 'UTC')).toEqual({
      from: '2026-12-08T00:00:00.000Z',
      to: '2026-12-09T00:00:00.000Z',
    });
  });

  it('follows daylight saving changes', () => {
    // Paris moves to summer time on 2026-03-29: that day lasts 23 hours.
    expect(new Date(startOfDay('2026-03-29', 'Europe/Paris')).toISOString()).toBe('2026-03-28T23:00:00.000Z');
    expect(new Date(startOfDay('2026-03-30', 'Europe/Paris')).toISOString()).toBe('2026-03-29T22:00:00.000Z');
    expect(new Date(startOfDay('2026-12-08', 'Asia/Kolkata')).toISOString()).toBe('2026-12-07T18:30:00.000Z');
  });

  it('uses hours for one day and days otherwise', () => {
    expect(intervalFor({ from: '2026-12-08', to: '2026-12-08' })).toBe('hour');
    expect(intervalFor({ from: '2026-12-07', to: '2026-12-08' })).toBe('day');
  });

  it('offers per-agent figures to bank admins only, and branches only across branches', () => {
    expect(breakdownsFor('branch_manager', false)).toEqual(['service', 'counter', 'hourOfDay']);
    expect(breakdownsFor('viewer', false)).not.toContain('agent');
    expect(breakdownsFor('bank_admin', false)).toEqual(['service', 'counter', 'agent', 'hourOfDay']);
    expect(breakdownsFor('superadmin', true)).toEqual(['branch', 'service', 'counter', 'agent', 'hourOfDay']);
    expect(pickBreakdown('agent', breakdownsFor('branch_manager', false))).toBe('service');
    expect(pickBreakdown('branch', breakdownsFor('bank_admin', true))).toBe('branch');
    expect(pickBreakdown(null, breakdownsFor('bank_admin', true))).toBe('branch');
  });

  it('says "no data" when nothing was issued', () => {
    expect(isEmpty({ issued: 0 })).toBe(true);
    expect(isEmpty(null)).toBe(true);
    expect(isEmpty({ issued: 3 })).toBe(false);
  });

  it('names the export after the period', () => {
    expect(exportFileName({ from: '2026-12-02', to: '2026-12-08' }, 'xlsx')).toBe('tickets-2026-12-02-2026-12-08.xlsx');
    expect(exportFileName({ from: '2026-12-08', to: '2026-12-08' }, 'csv')).toBe('tickets-2026-12-08-2026-12-08.csv');
  });

  it('leaves the branch out for all branches', () => {
    const period = { from: '2026-12-08', to: '2026-12-08' };
    expect(baseParams({ period, branchId: null, timeZone: 'UTC' })).toEqual({ from: '2026-12-08T00:00:00.000Z', to: '2026-12-09T00:00:00.000Z' });
    expect(baseParams({ period, branchId: 'br_central', timeZone: 'UTC' }).branchId).toBe('br_central');
  });
});
