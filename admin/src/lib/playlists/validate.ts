// Playlist drafts and their checks (data-model §9 `playlist_draft`, US8 AS4–AS5). The server
// checks the same rules (POST/PATCH /playlists) and names its error paths the same way
// (`items.<n>.duration_sec`, `items.<n>.schedule.end_time`), so its answers land on the same fields.
import type { ad, playlist, playlist_item, playlist_schedule } from '$lib/api/types';
import { issue_message, type message } from '$lib/i18n/errors';
import { is_date, TIME } from '$lib/settings/validate';
import type { field_errors_t } from '$lib/setup/validate';

export const WEIGHT_MIN = 1;
export const WEIGHT_MAX = 10;
/** Seconds an image shows when first added (the user can change it). */
export const DEFAULT_IMAGE_SEC = 10;
/** 0 = Sunday … 6 = Saturday (models.schema.json playlist_schedule). */
export const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;

export interface playlist_draft {
  name: string;
  items: playlist_item[];
}

const issue = (code: string, params?: Record<string, unknown>): message => issue_message({ code: code as never, params });

export function draft_of(p: playlist | null): playlist_draft {
  return p ? { name: p.name, items: p.items.map((i) => ({ ...i, schedule: i.schedule ? { ...i.schedule, days_of_week: [...i.schedule.days_of_week] } : null })) } : { name: '', items: [] };
}

/** A new item for an ad: images get a duration, videos play in full. */
export function new_item(ad: Pick<ad, 'id' | 'kind'>): playlist_item {
  return { ad_id: ad.id, duration_sec: ad.kind === 'image' ? DEFAULT_IMAGE_SEC : null, weight: 1, schedule: null };
}

export function empty_schedule(): playlist_schedule {
  return { start_date: null, end_date: null, days_of_week: [], start_time: null, end_time: null };
}

/** A schedule with no limit at all is "always" (`null`). */
export function is_always(s: playlist_schedule | null): boolean {
  return !s || (!s.start_date && !s.end_date && s.days_of_week.length === 0 && !s.start_time && !s.end_time);
}

/** The body to send: blank fields become null, an empty schedule becomes null, days sorted. */
export function clean_draft(d: playlist_draft): playlist_draft {
  const blank = (v: string | null) => (v && v.trim() ? v.trim() : null);
  return {
    name: d.name.trim(),
    items: d.items.map((i) => {
      const s = i.schedule;
      const schedule: playlist_schedule | null = s
        ? { start_date: blank(s.start_date), end_date: blank(s.end_date), days_of_week: [...new Set(s.days_of_week)].sort((a, b) => a - b), start_time: blank(s.start_time), end_time: blank(s.end_time) }
        : null;
      return { ad_id: i.ad_id, duration_sec: i.duration_sec ?? null, weight: i.weight, schedule: is_always(schedule) ? null : schedule };
    }),
  };
}

const is_int = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** Errors of one schedule, at `<at>.schedule.*`. */
function check_schedule(e: field_errors_t, at: string, s: playlist_schedule): void {
  const p = `${at}.schedule`;
  for (const f of ['start_date', 'end_date'] as const) if (s[f] && !is_date(s[f])) e[`${p}.${f}`] = issue('invalid_format', { format: 'YYYY-MM-DD' });
  for (const f of ['start_time', 'end_time'] as const) if (s[f] && !TIME.test(s[f]!)) e[`${p}.${f}`] = issue('invalid_format', { format: 'HH:MM' });
  if (s.start_date && s.end_date && is_date(s.start_date) && is_date(s.end_date) && s.start_date > s.end_date) e[`${p}.end_date`] = issue('range_order');
  if (s.start_time && s.end_time && TIME.test(s.start_time) && TIME.test(s.end_time) && s.start_time >= s.end_time) e[`${p}.end_time`] = issue('range_order');
  if (!s.days_of_week.every((d) => is_int(d) && d >= 0 && d <= 6)) e[`${p}.days_of_week`] = issue('out_of_range', { min: 0, max: 6 });
  else if (new Set(s.days_of_week).size !== s.days_of_week.length) e[`${p}.days_of_week`] = issue('duplicate_item');
}

/**
 * Errors of a playlist draft, `path → message`. `ads` are the ads of the playlist's branch:
 * an item whose ad is not among them is refused (ads of the same branch only).
 */
export function validate_playlist(d: playlist_draft, ads: readonly Pick<ad, 'id' | 'kind'>[]): field_errors_t {
  const e: field_errors_t = {};
  if (!d.name.trim()) e.name = issue('required');
  const by_id = new Map(ads.map((a) => [a.id, a]));
  d.items.forEach((item, n) => {
    const at = `items.${n}`;
    const ad = by_id.get(item.ad_id);
    if (!ad) e[`${at}.ad_id`] = issue('unknown_reference', { entity: 'ad' });
    if (item.duration_sec === null || item.duration_sec === undefined || (item.duration_sec as unknown) === '') {
      if (ad?.kind === 'image') e[`${at}.duration_sec`] = issue('duration_required');
    } else if (!is_int(item.duration_sec) || item.duration_sec < 1) e[`${at}.duration_sec`] = issue('out_of_range', { min: 1 });
    if (!is_int(item.weight) || item.weight < WEIGHT_MIN || item.weight > WEIGHT_MAX) e[`${at}.weight`] = issue('out_of_range', { min: WEIGHT_MIN, max: WEIGHT_MAX });
    if (item.schedule) check_schedule(e, at, item.schedule);
  });
  return e;
}
