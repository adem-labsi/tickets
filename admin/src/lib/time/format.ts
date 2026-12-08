// Dates, times and durations in the branch's timezone (research R6, R7). Digits stay Latin in
// every language: staff read ticket numbers and times like "A045" and "09:30".
export type UiLang = 'fr' | 'en' | 'ar';

const LOCALES: Record<UiLang, string> = { fr: 'fr-FR', en: 'en-GB', ar: 'ar' };

export function locale(lang: UiLang): string {
  return `${LOCALES[lang]}-u-nu-latn`;
}

type When = number | string | Date;
const toDate = (w: When) => (w instanceof Date ? w : new Date(w));

const cache = new Map<string, Intl.DateTimeFormat>();
function dtf(lang: UiLang, timeZone: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const k = `${lang}|${timeZone}|${JSON.stringify(opts)}`;
  let f = cache.get(k);
  if (!f) {
    f = new Intl.DateTimeFormat(locale(lang), { ...opts, timeZone });
    cache.set(k, f);
  }
  return f;
}

/** 09:30 */
export function formatTime(w: When, timeZone: string, lang: UiLang, seconds = false): string {
  return dtf(lang, timeZone, { hour: '2-digit', minute: '2-digit', second: seconds ? '2-digit' : undefined, hourCycle: 'h23' }).format(toDate(w));
}

/** 08/12/2026 (fr), 08/12/2026 (en-GB) */
export function formatDate(w: When, timeZone: string, lang: UiLang): string {
  return dtf(lang, timeZone, { year: 'numeric', month: '2-digit', day: '2-digit' }).format(toDate(w));
}

/** 08/12 (fr), 08/12 (en-GB): day and month, for chart axes. */
export function formatDayMonth(w: When, timeZone: string, lang: UiLang): string {
  return dtf(lang, timeZone, { month: '2-digit', day: '2-digit' }).format(toDate(w));
}

export function formatDateTime(w: When, timeZone: string, lang: UiLang): string {
  return `${formatDate(w, timeZone, lang)} ${formatTime(w, timeZone, lang)}`;
}

/** YYYY-MM-DD of an instant in a timezone (server dates for queries and file names). */
export function isoDate(w: When, timeZone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US-u-nu-latn', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(toDate(w))
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** A duration in seconds: "45 s", "12 min", "1 h 05 min". */
export function formatDuration(totalSec: number, lang: UiLang): string {
  const sec = Math.max(0, Math.round(totalSec));
  const unit = (unit: string, n: number, minDigits = 1) =>
    new Intl.NumberFormat(locale(lang), { style: 'unit', unit, unitDisplay: 'short', minimumIntegerDigits: minDigits }).format(n);
  if (sec < 60) return unit('second', sec);
  const min = Math.round(sec / 60);
  if (min < 60) return unit('minute', min);
  return `${unit('hour', Math.floor(min / 60))} ${unit('minute', min % 60, 2)}`;
}
