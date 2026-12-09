// Statistics query (US10, data-model §11): the period in the branch's timezone, the server
// instants it covers, the chart interval, the breakdowns a role may ask for, the empty state
// and the export file name. Pure functions; the page wires them to the contract.
import type { role, stats_metric } from '$lib/api/types';
import { can } from '$lib/auth/permissions';
import { iso_date } from '$lib/time/format';

/** Calendar dates `YYYY-MM-DD` in the branch timezone, both days included. */
export interface period {
  from: string;
  to: string;
}

export type preset_t = 'today' | 'yesterday' | 'last7' | 'last30';
export const PRESETS: readonly preset_t[] = ['today', 'yesterday', 'last7', 'last30'];

export type metric_t = stats_metric;
export const METRICS: readonly metric_t[] = ['issued', 'served', 'missed', 'avg_wait_sec', 'avg_service_sec'];
/** Metrics that are durations in seconds (the others are ticket counts). */
export const is_duration_metric = (m: string): boolean => m.endsWith('Sec');

export type interval = 'hour' | 'day';
export type breakdown_by = 'branch' | 'service' | 'counter' | 'agent' | 'hourOfDay';
export type export_format = 'xlsx' | 'csv';

/** Longest period the page asks for (the server caps a series at 2000 points). */
export const MAX_DAYS = 366;

const DAY_MS = 86_400_000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Is `s` a real calendar date `YYYY-MM-DD`? */
export function is_date(s: string): boolean {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!));
  return d.toISOString().slice(0, 10) === s;
}

/** `YYYY-MM-DD` moved by `n` days. */
export function add_days(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Number of days of a period, both ends included. */
export function period_days(p: period): number {
  return Math.round((Date.parse(`${p.to}T00:00:00Z`) - Date.parse(`${p.from}T00:00:00Z`)) / DAY_MS) + 1;
}

/** The period of a preset, from the server's "now" in the branch timezone (R7). */
export function preset_period(preset: preset_t, now_ms: number, time_zone: string): period {
  const today = iso_date(now_ms, time_zone);
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday': {
      const y = add_days(today, -1);
      return { from: y, to: y };
    }
    case 'last7':
      return { from: add_days(today, -6), to: today };
    case 'last30':
      return { from: add_days(today, -29), to: today };
  }
}

/** The preset a period matches today, or null for a custom period. */
export function preset_of(p: period, now_ms: number, time_zone: string): preset_t | null {
  return PRESETS.find((k) => {
    const q = preset_period(k, now_ms, time_zone);
    return q.from === p.from && q.to === p.to;
  }) ?? null;
}

export type period_problem = 'invalid' | 'order' | 'tooLong';

/** What is wrong with a period the user typed, or null. */
export function period_problem(p: period): period_problem | null {
  if (!is_date(p.from) || !is_date(p.to)) return 'invalid';
  if (p.from > p.to) return 'order';
  if (period_days(p) > MAX_DAYS) return 'tooLong';
  return null;
}

/** Offset of a timezone from UTC at an instant, in ms (positive east of Greenwich). */
function zone_offset(ms: number, time_zone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US-u-nu-latn', {
      timeZone: time_zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(new Date(ms))
      .map((x) => [x.type, Number(x.value)]),
  ) as Record<string, number>;
  const as_utc = Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!);
  return as_utc - (ms - (ms % 1000));
}

/** The instant (ms) a calendar day starts in a timezone, daylight saving included. */
export function start_of_day(date: string, time_zone: string): number {
  const utc_midnight = Date.parse(`${date}T00:00:00Z`);
  let t = utc_midnight - zone_offset(utc_midnight, time_zone);
  t = utc_midnight - zone_offset(t, time_zone);
  return t;
}

/** The server instants of a period: start of `from` to start of the day after `to` (end excluded). */
export function period_bounds(p: period, time_zone: string): { from: string; to: string } {
  return {
    from: new Date(start_of_day(p.from, time_zone)).toISOString(),
    to: new Date(start_of_day(add_days(p.to, 1), time_zone)).toISOString(),
  };
}

/** Hours for a one-day period, days otherwise (data-model §11). */
export function interval_for(p: period): interval {
  return p.from === p.to ? 'hour' : 'day';
}

/**
 * Breakdowns offered to a role. `branch` only when the figures cover several branches;
 * `agent` only with `stats.byAgent` (bank admins and above, FR-034).
 */
export function breakdowns_for(role: role | null | undefined, all_branches: boolean): breakdown_by[] {
  const out: breakdown_by[] = [];
  if (all_branches) out.push('branch');
  out.push('service', 'counter');
  if (can(role, 'stats.byAgent')) out.push('agent');
  out.push('hourOfDay');
  return out;
}

/** The breakdown to show: the one asked for when offered, else the first offered. */
export function pick_breakdown(wanted: string | null | undefined, offered: readonly breakdown_by[]): breakdown_by {
  return offered.find((b) => b === wanted) ?? offered[0]!;
}

/** No ticket in the period: say "no data", never show zeros as figures (US10 AS5). */
export function is_empty(summary: { issued: number } | null | undefined): boolean {
  return !summary || summary.issued === 0;
}

/** `tickets-<from>-<to>.<xlsx|csv>` (data-model §11). */
export function export_file_name(p: period, format: export_format): string {
  return `tickets-${p.from}-${p.to}.${format}`;
}

export interface stats_query {
  period: period;
  /** null = every branch the user can reach */
  branch_id: string | null;
  time_zone: string;
}

/** Query parameters shared by every `/stats/*` call (`branch_id` omitted for all branches). */
export function base_params(q: stats_query): { from: string; to: string; branch_id?: string } {
  const b = period_bounds(q.period, q.time_zone);
  return q.branch_id ? { ...b, branch_id: q.branch_id } : b;
}
