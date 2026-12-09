// Calendar periods in a branch's timezone and the server instants they cover (research R7).
// Dates are `YYYY-MM-DD` as staff pick them; queries send ISO instants.
import { iso_date } from './format';

/** Calendar dates `YYYY-MM-DD` in the branch timezone, both days included. */
export interface period {
  from: string;
  to: string;
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Is `s` a real calendar date `YYYY-MM-DD`? */
export function is_date(s: string): boolean {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  return new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!)).toISOString().slice(0, 10) === s;
}

/** `YYYY-MM-DD` moved by `n` days. */
export function add_days(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Offset of a timezone from UTC at an instant, in ms (positive east of Greenwich). */
function zone_offset(ms: number, time_zone: string): number {
  const p = Object.fromEntries(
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
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!) - (ms - (ms % 1000));
}

/** The instant (ms) a calendar day starts in a timezone, daylight saving included. */
export function start_of_day(date: string, time_zone: string): number {
  const utc_midnight = Date.parse(`${date}T00:00:00Z`);
  const guess = utc_midnight - zone_offset(utc_midnight, time_zone);
  return utc_midnight - zone_offset(guess, time_zone);
}

/** Server instants of a period: start of `from` to start of the day after `to` (end excluded). */
export function period_bounds(p: period, time_zone: string): { from: string; to: string } {
  return {
    from: new Date(start_of_day(p.from, time_zone)).toISOString(),
    to: new Date(start_of_day(add_days(p.to, 1), time_zone)).toISOString(),
  };
}

/** The last `days` days up to today (server "now", branch timezone), today included. */
export function last_days(days: number, now_ms: number, time_zone: string): period {
  const today = iso_date(now_ms, time_zone);
  return { from: add_days(today, -(days - 1)), to: today };
}
