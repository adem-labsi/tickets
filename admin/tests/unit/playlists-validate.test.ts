// data-model §9 PlaylistDraft: image items need a duration, weight 1–10, schedules in order,
// ads of the same branch only (US8 AS4–AS5).
import { describe, expect, it } from 'vitest';
import { cleanDraft, draftOf, emptySchedule, isAlways, newItem, validatePlaylist, type PlaylistDraft } from '../../src/lib/playlists/validate';
import type { PlaylistItem } from '../../src/lib/api/types';

const ads = [
  { id: 'ad_img', kind: 'image' as const },
  { id: 'ad_vid', kind: 'video' as const },
];
const item = (over: Partial<PlaylistItem> = {}): PlaylistItem => ({ adId: 'ad_img', durationSec: 10, weight: 1, schedule: null, ...over });
const draft = (items: PlaylistItem[], name = 'Hall'): PlaylistDraft => ({ name, items });
const codes = (d: PlaylistDraft) => Object.fromEntries(Object.entries(validatePlaylist(d, ads)).map(([k, m]) => [k, m.key]));

describe('validatePlaylist', () => {
  it('accepts a weekday-morning item with weight 3', () => {
    const schedule = { ...emptySchedule(), daysOfWeek: [1, 2, 3, 4, 5], startTime: '08:00', endTime: '12:00' };
    expect(codes(draft([item({ weight: 3, schedule }), item({ adId: 'ad_vid', durationSec: null })]))).toEqual({});
  });

  it('needs a name', () => {
    expect(codes(draft([], '  '))).toEqual({ name: 'issue.required' });
  });

  it('an image needs a duration of at least 1 s; a video may play in full', () => {
    expect(codes(draft([item({ durationSec: null })]))).toEqual({ 'items.0.durationSec': 'issue.duration_required' });
    expect(codes(draft([item({ durationSec: 0 })]))).toEqual({ 'items.0.durationSec': 'issue.out_of_range_min' });
    expect(codes(draft([item({ durationSec: 2.5 })]))).toEqual({ 'items.0.durationSec': 'issue.out_of_range_min' });
    expect(codes(draft([item({ adId: 'ad_vid', durationSec: null })]))).toEqual({});
    expect(codes(draft([item({ adId: 'ad_vid', durationSec: 15 })]))).toEqual({});
  });

  it('weight is an integer from 1 to 10', () => {
    for (const weight of [1, 10]) expect(codes(draft([item({ weight })]))).toEqual({});
    for (const weight of [0, 11, 1.5]) expect(codes(draft([item({ weight })]))).toEqual({ 'items.0.weight': 'issue.out_of_range' });
  });

  it('only ads of the same branch', () => {
    expect(codes(draft([item(), item({ adId: 'ad_other_branch' })]))).toEqual({ 'items.1.adId': 'issue.unknown_reference' });
  });

  it('schedule: dates and times in order, well formed, weekdays 0–6 once', () => {
    const s = (over: object) => draft([item({ schedule: { ...emptySchedule(), ...over } })]);
    expect(codes(s({ startDate: '2026-12-10', endDate: '2026-12-01' }))).toEqual({ 'items.0.schedule.endDate': 'issue.range_order' });
    expect(codes(s({ startDate: '2026-12-01', endDate: '2026-12-01' }))).toEqual({});
    expect(codes(s({ startTime: '12:00', endTime: '12:00' }))).toEqual({ 'items.0.schedule.endTime': 'issue.range_order' });
    expect(codes(s({ startTime: '12:00', endTime: '08:00' }))).toEqual({ 'items.0.schedule.endTime': 'issue.range_order' });
    expect(codes(s({ startTime: '8h', endDate: '2026-02-30' }))).toEqual({
      'items.0.schedule.startTime': 'issue.invalid_format',
      'items.0.schedule.endDate': 'issue.invalid_format',
    });
    expect(codes(s({ daysOfWeek: [7] }))).toEqual({ 'items.0.schedule.daysOfWeek': 'issue.out_of_range' });
    expect(codes(s({ daysOfWeek: [1, 1] }))).toEqual({ 'items.0.schedule.daysOfWeek': 'issue.duplicate_item' });
    // Open ends are fine.
    expect(codes(s({ startDate: '2026-12-01', startTime: '08:00' }))).toEqual({});
  });
});

describe('drafts', () => {
  it('a new item: images get a duration, videos none', () => {
    expect(newItem(ads[0]!)).toEqual({ adId: 'ad_img', durationSec: 10, weight: 1, schedule: null });
    expect(newItem(ads[1]!)).toEqual({ adId: 'ad_vid', durationSec: null, weight: 1, schedule: null });
  });

  it('cleanDraft trims, turns blanks into null, an empty schedule into "always", sorts days', () => {
    const d = cleanDraft({
      name: ' Hall ',
      items: [
        item({ schedule: { startDate: '', endDate: null, daysOfWeek: [], startTime: '', endTime: null } }),
        item({ schedule: { startDate: '', endDate: null, daysOfWeek: [5, 1, 3], startTime: '08:00', endTime: '12:00' } }),
      ],
    });
    expect(d.name).toBe('Hall');
    expect(d.items[0]!.schedule).toBeNull();
    expect(d.items[1]!.schedule).toEqual({ startDate: null, endDate: null, daysOfWeek: [1, 3, 5], startTime: '08:00', endTime: '12:00' });
    expect(isAlways(null)).toBe(true);
    expect(isAlways(emptySchedule())).toBe(true);
  });

  it('draftOf copies the playlist so edits do not touch it', () => {
    const p = { id: 'pl', branchId: 'br', name: 'A', updatedAt: '', items: [item({ schedule: { ...emptySchedule(), daysOfWeek: [1] } })] };
    const d = draftOf(p);
    d.items[0]!.schedule!.daysOfWeek.push(2);
    expect(p.items[0]!.schedule!.daysOfWeek).toEqual([1]);
    expect(draftOf(null)).toEqual({ name: '', items: [] });
  });
});
