// Dates, times and durations in the branch's timezone (research R6, R7). Digits stay Latin in
// every language: staff read ticket numbers and times like "A045" and "09:30".
export type ui_lang = 'fr' | 'en' | 'ar';

const LOCALES: Record<ui_lang, string> = { fr: 'fr-FR', en: 'en-GB', ar: 'ar' };

export function locale(lang: ui_lang): string {
  return `${LOCALES[lang]}-u-nu-latn`;
}

type when = number | string | Date;
const to_date = (w: when) => (w instanceof Date ? w : new Date(w));

const cache = new Map<string, Intl.DateTimeFormat>();
function dtf(lang: ui_lang, time_zone: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const k = `${lang}|${time_zone}|${JSON.stringify(opts)}`;
  let f = cache.get(k);
  if (!f) {
    f = new Intl.DateTimeFormat(locale(lang), { ...opts, timeZone: time_zone });
    cache.set(k, f);
  }
  return f;
}

/** 09:30 */
export function format_time(w: when, time_zone: string, lang: ui_lang, seconds = false): string {
  return dtf(lang, time_zone, { hour: '2-digit', minute: '2-digit', second: seconds ? '2-digit' : undefined, hourCycle: 'h23' }).format(to_date(w));
}

/** 08/12/2026 (fr), 08/12/2026 (en-GB) */
export function format_date(w: when, time_zone: string, lang: ui_lang): string {
  return dtf(lang, time_zone, { year: 'numeric', month: '2-digit', day: '2-digit' }).format(to_date(w));
}

/** 08/12 (fr), 08/12 (en-GB): day and month, for chart axes. */
export function format_day_month(w: when, time_zone: string, lang: ui_lang): string {
  return dtf(lang, time_zone, { month: '2-digit', day: '2-digit' }).format(to_date(w));
}

export function format_date_time(w: when, time_zone: string, lang: ui_lang): string {
  return `${format_date(w, time_zone, lang)} ${format_time(w, time_zone, lang)}`;
}

/** YYYY-MM-DD of an instant in a timezone (server dates for queries and file names). */
export function iso_date(w: when, time_zone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US-u-nu-latn', { timeZone: time_zone, year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(to_date(w))
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** A duration in seconds: "45 s", "12 min", "1 h 05 min". */
export function format_duration(total_sec: number, lang: ui_lang): string {
  const sec = Math.max(0, Math.round(total_sec));
  const unit = (unit: string, n: number, min_digits = 1) =>
    new Intl.NumberFormat(locale(lang), { style: 'unit', unit, unitDisplay: 'short', minimumIntegerDigits: min_digits }).format(n);
  if (sec < 60) return unit('second', sec);
  const min = Math.round(sec / 60);
  if (min < 60) return unit('minute', min);
  return `${unit('hour', Math.floor(min / 60))} ${unit('minute', min % 60, 2)}`;
}
