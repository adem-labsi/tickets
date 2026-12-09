import { describe, expect, it } from 'vitest';
import {
  add_days,
  base_params,
  breakdowns_for,
  export_file_name,
  interval_for,
  is_date,
  is_empty,
  period_bounds,
  period_days,
  period_problem,
  pick_breakdown,
  preset_of,
  preset_period,
  start_of_day,
} from '../../src/lib/stats/query';

// 2026-12-08 00:30 in Algiers (UTC+1) is still 2026-12-07 in UTC.
const NOW = Date.parse('2026-12-07T23:30:00Z');

describe('stats query', () => {
  it('reads presets in the branch timezone, not UTC', () => {
    expect(preset_period('today', NOW, 'Africa/Algiers')).toEqual({ from: '2026-12-08', to: '2026-12-08' });
    expect(preset_period('today', NOW, 'UTC')).toEqual({ from: '2026-12-07', to: '2026-12-07' });
    expect(preset_period('yesterday', NOW, 'Africa/Algiers')).toEqual({ from: '2026-12-07', to: '2026-12-07' });
    expect(preset_period('last7', NOW, 'Africa/Algiers')).toEqual({ from: '2026-12-02', to: '2026-12-08' });
    expect(preset_period('last30', NOW, 'Africa/Algiers')).toEqual({ from: '2026-11-09', to: '2026-12-08' });
    expect(preset_of({ from: '2026-12-02', to: '2026-12-08' }, NOW, 'Africa/Algiers')).toBe('last7');
    expect(preset_of({ from: '2026-12-01', to: '2026-12-08' }, NOW, 'Africa/Algiers')).toBeNull();
  });

  it('counts and moves days across months and years', () => {
    expect(add_days('2026-12-31', 1)).toBe('2027-01-01');
    expect(add_days('2026-03-01', -1)).toBe('2026-02-28');
    expect(period_days({ from: '2026-12-02', to: '2026-12-08' })).toBe(7);
    expect(period_days({ from: '2026-12-08', to: '2026-12-08' })).toBe(1);
  });

  it('checks the dates typed', () => {
    expect(is_date('2026-02-29')).toBe(false);
    expect(is_date('2028-02-29')).toBe(true);
    expect(is_date('08/12/2026')).toBe(false);
    expect(period_problem({ from: '2026-12-01', to: '2026-12-08' })).toBeNull();
    expect(period_problem({ from: '', to: '2026-12-08' })).toBe('invalid');
    expect(period_problem({ from: '2026-12-09', to: '2026-12-08' })).toBe('order');
    expect(period_problem({ from: '2024-01-01', to: '2026-12-08' })).toBe('tooLong');
  });

  it('turns a period into server instants at the branch midnight', () => {
    expect(period_bounds({ from: '2026-12-02', to: '2026-12-08' }, 'Africa/Algiers')).toEqual({
      from: '2026-12-01T23:00:00.000Z',
      to: '2026-12-08T23:00:00.000Z',
    });
    expect(period_bounds({ from: '2026-12-08', to: '2026-12-08' }, 'UTC')).toEqual({
      from: '2026-12-08T00:00:00.000Z',
      to: '2026-12-09T00:00:00.000Z',
    });
  });

  it('follows daylight saving changes', () => {
    // Paris moves to summer time on 2026-03-29: that day lasts 23 hours.
    expect(new Date(start_of_day('2026-03-29', 'Europe/Paris')).toISOString()).toBe('2026-03-28T23:00:00.000Z');
    expect(new Date(start_of_day('2026-03-30', 'Europe/Paris')).toISOString()).toBe('2026-03-29T22:00:00.000Z');
    expect(new Date(start_of_day('2026-12-08', 'Asia/Kolkata')).toISOString()).toBe('2026-12-07T18:30:00.000Z');
  });

  it('uses hours for one day and days otherwise', () => {
    expect(interval_for({ from: '2026-12-08', to: '2026-12-08' })).toBe('hour');
    expect(interval_for({ from: '2026-12-07', to: '2026-12-08' })).toBe('day');
  });

  it('offers per-agent figures to bank admins only, and branches only across branches', () => {
    expect(breakdowns_for('branch_manager', false)).toEqual(['service', 'counter', 'hourOfDay']);
    expect(breakdowns_for('viewer', false)).not.toContain('agent');
    expect(breakdowns_for('bank_admin', false)).toEqual(['service', 'counter', 'agent', 'hourOfDay']);
    expect(breakdowns_for('superadmin', true)).toEqual(['branch', 'service', 'counter', 'agent', 'hourOfDay']);
    expect(pick_breakdown('agent', breakdowns_for('branch_manager', false))).toBe('service');
    expect(pick_breakdown('branch', breakdowns_for('bank_admin', true))).toBe('branch');
    expect(pick_breakdown(null, breakdowns_for('bank_admin', true))).toBe('branch');
  });

  it('says "no data" when nothing was issued', () => {
    expect(is_empty({ issued: 0 })).toBe(true);
    expect(is_empty(null)).toBe(true);
    expect(is_empty({ issued: 3 })).toBe(false);
  });

  it('names the export after the period', () => {
    expect(export_file_name({ from: '2026-12-02', to: '2026-12-08' }, 'xlsx')).toBe('tickets-2026-12-02-2026-12-08.xlsx');
    expect(export_file_name({ from: '2026-12-08', to: '2026-12-08' }, 'csv')).toBe('tickets-2026-12-08-2026-12-08.csv');
  });

  it('leaves the branch out for all branches', () => {
    const period = { from: '2026-12-08', to: '2026-12-08' };
    expect(base_params({ period, branch_id: null, time_zone: 'UTC' })).toEqual({ from: '2026-12-08T00:00:00.000Z', to: '2026-12-09T00:00:00.000Z' });
    expect(base_params({ period, branch_id: 'br_central', time_zone: 'UTC' }).branch_id).toBe('br_central');
  });
});
