// Statistics query (US10, data-model §11): the period in the branch's timezone, the server
// instants it covers, the chart interval, the breakdowns a role may ask for, the empty state
// and the export file name. Pure functions; the page wires them to the contract.
import type { Role, StatsMetric } from '$lib/api/types';
import { can } from '$lib/auth/permissions';
import { isoDate } from '$lib/time/format';

/** Calendar dates `YYYY-MM-DD` in the branch timezone, both days included. */
export interface Period {
  from: string;
  to: string;
}

export type Preset = 'today' | 'yesterday' | 'last7' | 'last30';
export const PRESETS: readonly Preset[] = ['today', 'yesterday', 'last7', 'last30'];

export type Metric = StatsMetric;
export const METRICS: readonly Metric[] = ['issued', 'served', 'missed', 'avgWaitSec', 'avgServiceSec'];
/** Metrics that are durations in seconds (the others are ticket counts). */
export const isDurationMetric = (m: string): boolean => m.endsWith('Sec');

export type Interval = 'hour' | 'day';
export type BreakdownBy = 'branch' | 'service' | 'counter' | 'agent' | 'hourOfDay';
export type ExportFormat = 'xlsx' | 'csv';

/** Longest period the page asks for (the server caps a series at 2000 points). */
export const MAX_DAYS = 366;

const DAY_MS = 86_400_000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Is `s` a real calendar date `YYYY-MM-DD`? */
export function isDate(s: string): boolean {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!));
  return d.toISOString().slice(0, 10) === s;
}

/** `YYYY-MM-DD` moved by `n` days. */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Number of days of a period, both ends included. */
export function periodDays(p: Period): number {
  return Math.round((Date.parse(`${p.to}T00:00:00Z`) - Date.parse(`${p.from}T00:00:00Z`)) / DAY_MS) + 1;
}

/** The period of a preset, from the server's "now" in the branch timezone (R7). */
export function presetPeriod(preset: Preset, nowMs: number, timeZone: string): Period {
  const today = isoDate(nowMs, timeZone);
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday': {
      const y = addDays(today, -1);
      return { from: y, to: y };
    }
    case 'last7':
      return { from: addDays(today, -6), to: today };
    case 'last30':
      return { from: addDays(today, -29), to: today };
  }
}

/** The preset a period matches today, or null for a custom period. */
export function presetOf(p: Period, nowMs: number, timeZone: string): Preset | null {
  return PRESETS.find((k) => {
    const q = presetPeriod(k, nowMs, timeZone);
    return q.from === p.from && q.to === p.to;
  }) ?? null;
}

export type PeriodProblem = 'invalid' | 'order' | 'tooLong';

/** What is wrong with a period the user typed, or null. */
export function periodProblem(p: Period): PeriodProblem | null {
  if (!isDate(p.from) || !isDate(p.to)) return 'invalid';
  if (p.from > p.to) return 'order';
  if (periodDays(p) > MAX_DAYS) return 'tooLong';
  return null;
}

/** Offset of a timezone from UTC at an instant, in ms (positive east of Greenwich). */
function zoneOffset(ms: number, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US-u-nu-latn', {
      timeZone,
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
  const asUtc = Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!);
  return asUtc - (ms - (ms % 1000));
}

/** The instant (ms) a calendar day starts in a timezone, daylight saving included. */
export function startOfDay(date: string, timeZone: string): number {
  const utcMidnight = Date.parse(`${date}T00:00:00Z`);
  let t = utcMidnight - zoneOffset(utcMidnight, timeZone);
  t = utcMidnight - zoneOffset(t, timeZone);
  return t;
}

/** The server instants of a period: start of `from` to start of the day after `to` (end excluded). */
export function periodBounds(p: Period, timeZone: string): { from: string; to: string } {
  return {
    from: new Date(startOfDay(p.from, timeZone)).toISOString(),
    to: new Date(startOfDay(addDays(p.to, 1), timeZone)).toISOString(),
  };
}

/** Hours for a one-day period, days otherwise (data-model §11). */
export function intervalFor(p: Period): Interval {
  return p.from === p.to ? 'hour' : 'day';
}

/**
 * Breakdowns offered to a role. `branch` only when the figures cover several branches;
 * `agent` only with `stats.byAgent` (bank admins and above, FR-034).
 */
export function breakdownsFor(role: Role | null | undefined, allBranches: boolean): BreakdownBy[] {
  const out: BreakdownBy[] = [];
  if (allBranches) out.push('branch');
  out.push('service', 'counter');
  if (can(role, 'stats.byAgent')) out.push('agent');
  out.push('hourOfDay');
  return out;
}

/** The breakdown to show: the one asked for when offered, else the first offered. */
export function pickBreakdown(wanted: string | null | undefined, offered: readonly BreakdownBy[]): BreakdownBy {
  return offered.find((b) => b === wanted) ?? offered[0]!;
}

/** No ticket in the period: say "no data", never show zeros as figures (US10 AS5). */
export function isEmpty(summary: { issued: number } | null | undefined): boolean {
  return !summary || summary.issued === 0;
}

/** `tickets-<from>-<to>.<xlsx|csv>` (data-model §11). */
export function exportFileName(p: Period, format: ExportFormat): string {
  return `tickets-${p.from}-${p.to}.${format}`;
}

export interface StatsQuery {
  period: Period;
  /** null = every branch the user can reach */
  branchId: string | null;
  timeZone: string;
}

/** Query parameters shared by every `/stats/*` call (`branchId` omitted for all branches). */
export function baseParams(q: StatsQuery): { from: string; to: string; branchId?: string } {
  const b = periodBounds(q.period, q.timeZone);
  return q.branchId ? { ...b, branchId: q.branchId } : b;
}
