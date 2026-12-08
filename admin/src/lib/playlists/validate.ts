// Playlist drafts and their checks (data-model §9 `PlaylistDraft`, US8 AS4–AS5). The server
// checks the same rules (POST/PATCH /playlists) and names its error paths the same way
// (`items.<n>.durationSec`, `items.<n>.schedule.endTime`), so its answers land on the same fields.
import type { Ad, Playlist, PlaylistItem, PlaylistSchedule } from '$lib/api/types';
import { issueMessage, type Message } from '$lib/i18n/errors';
import { isDate, TIME } from '$lib/settings/validate';
import type { FieldErrors } from '$lib/setup/validate';

export const WEIGHT_MIN = 1;
export const WEIGHT_MAX = 10;
/** Seconds an image shows when first added (the user can change it). */
export const DEFAULT_IMAGE_SEC = 10;
/** 0 = Sunday … 6 = Saturday (models.schema.json PlaylistSchedule). */
export const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;

export interface PlaylistDraft {
  name: string;
  items: PlaylistItem[];
}

const issue = (code: string, params?: Record<string, unknown>): Message => issueMessage({ code: code as never, params });

export function draftOf(p: Playlist | null): PlaylistDraft {
  return p ? { name: p.name, items: p.items.map((i) => ({ ...i, schedule: i.schedule ? { ...i.schedule, daysOfWeek: [...i.schedule.daysOfWeek] } : null })) } : { name: '', items: [] };
}

/** A new item for an ad: images get a duration, videos play in full. */
export function newItem(ad: Pick<Ad, 'id' | 'kind'>): PlaylistItem {
  return { adId: ad.id, durationSec: ad.kind === 'image' ? DEFAULT_IMAGE_SEC : null, weight: 1, schedule: null };
}

export function emptySchedule(): PlaylistSchedule {
  return { startDate: null, endDate: null, daysOfWeek: [], startTime: null, endTime: null };
}

/** A schedule with no limit at all is "always" (`null`). */
export function isAlways(s: PlaylistSchedule | null): boolean {
  return !s || (!s.startDate && !s.endDate && s.daysOfWeek.length === 0 && !s.startTime && !s.endTime);
}

/** The body to send: blank fields become null, an empty schedule becomes null, days sorted. */
export function cleanDraft(d: PlaylistDraft): PlaylistDraft {
  const blank = (v: string | null) => (v && v.trim() ? v.trim() : null);
  return {
    name: d.name.trim(),
    items: d.items.map((i) => {
      const s = i.schedule;
      const schedule: PlaylistSchedule | null = s
        ? { startDate: blank(s.startDate), endDate: blank(s.endDate), daysOfWeek: [...new Set(s.daysOfWeek)].sort((a, b) => a - b), startTime: blank(s.startTime), endTime: blank(s.endTime) }
        : null;
      return { adId: i.adId, durationSec: i.durationSec ?? null, weight: i.weight, schedule: isAlways(schedule) ? null : schedule };
    }),
  };
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** Errors of one schedule, at `<at>.schedule.*`. */
function checkSchedule(e: FieldErrors, at: string, s: PlaylistSchedule): void {
  const p = `${at}.schedule`;
  for (const f of ['startDate', 'endDate'] as const) if (s[f] && !isDate(s[f])) e[`${p}.${f}`] = issue('invalid_format', { format: 'YYYY-MM-DD' });
  for (const f of ['startTime', 'endTime'] as const) if (s[f] && !TIME.test(s[f]!)) e[`${p}.${f}`] = issue('invalid_format', { format: 'HH:MM' });
  if (s.startDate && s.endDate && isDate(s.startDate) && isDate(s.endDate) && s.startDate > s.endDate) e[`${p}.endDate`] = issue('range_order');
  if (s.startTime && s.endTime && TIME.test(s.startTime) && TIME.test(s.endTime) && s.startTime >= s.endTime) e[`${p}.endTime`] = issue('range_order');
  if (!s.daysOfWeek.every((d) => isInt(d) && d >= 0 && d <= 6)) e[`${p}.daysOfWeek`] = issue('out_of_range', { min: 0, max: 6 });
  else if (new Set(s.daysOfWeek).size !== s.daysOfWeek.length) e[`${p}.daysOfWeek`] = issue('duplicate_item');
}

/**
 * Errors of a playlist draft, `path → message`. `ads` are the ads of the playlist's branch:
 * an item whose ad is not among them is refused (ads of the same branch only).
 */
export function validatePlaylist(d: PlaylistDraft, ads: readonly Pick<Ad, 'id' | 'kind'>[]): FieldErrors {
  const e: FieldErrors = {};
  if (!d.name.trim()) e.name = issue('required');
  const byId = new Map(ads.map((a) => [a.id, a]));
  d.items.forEach((item, n) => {
    const at = `items.${n}`;
    const ad = byId.get(item.adId);
    if (!ad) e[`${at}.adId`] = issue('unknown_reference', { entity: 'ad' });
    if (item.durationSec === null || item.durationSec === undefined || (item.durationSec as unknown) === '') {
      if (ad?.kind === 'image') e[`${at}.durationSec`] = issue('duration_required');
    } else if (!isInt(item.durationSec) || item.durationSec < 1) e[`${at}.durationSec`] = issue('out_of_range', { min: 1 });
    if (!isInt(item.weight) || item.weight < WEIGHT_MIN || item.weight > WEIGHT_MAX) e[`${at}.weight`] = issue('out_of_range', { min: WEIGHT_MIN, max: WEIGHT_MAX });
    if (item.schedule) checkSchedule(e, at, item.schedule);
  });
  return e;
}
