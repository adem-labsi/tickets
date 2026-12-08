// Calendar periods in a branch's timezone and the server instants they cover (research R7).
// Dates are `YYYY-MM-DD` as staff pick them; queries send ISO instants.
import { isoDate } from './format';

/** Calendar dates `YYYY-MM-DD` in the branch timezone, both days included. */
export interface Period {
  from: string;
  to: string;
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Is `s` a real calendar date `YYYY-MM-DD`? */
export function isDate(s: string): boolean {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  return new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!)).toISOString().slice(0, 10) === s;
}

/** `YYYY-MM-DD` moved by `n` days. */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Offset of a timezone from UTC at an instant, in ms (positive east of Greenwich). */
function zoneOffset(ms: number, timeZone: string): number {
  const p = Object.fromEntries(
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
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!) - (ms - (ms % 1000));
}

/** The instant (ms) a calendar day starts in a timezone, daylight saving included. */
export function startOfDay(date: string, timeZone: string): number {
  const utcMidnight = Date.parse(`${date}T00:00:00Z`);
  const guess = utcMidnight - zoneOffset(utcMidnight, timeZone);
  return utcMidnight - zoneOffset(guess, timeZone);
}

/** Server instants of a period: start of `from` to start of the day after `to` (end excluded). */
export function periodBounds(p: Period, timeZone: string): { from: string; to: string } {
  return {
    from: new Date(startOfDay(p.from, timeZone)).toISOString(),
    to: new Date(startOfDay(addDays(p.to, 1), timeZone)).toISOString(),
  };
}

/** The last `days` days up to today (server "now", branch timezone), today included. */
export function lastDays(days: number, nowMs: number, timeZone: string): Period {
  const today = isoDate(nowMs, timeZone);
  return { from: addDays(today, -(days - 1)), to: today };
}
