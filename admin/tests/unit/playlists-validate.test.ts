// data-model §9 playlist_draft: image items need a duration, weight 1–10, schedules in order,
// ads of the same branch only (US8 AS4–AS5).
import { describe, expect, it } from 'vitest';
import { clean_draft, draft_of, empty_schedule, is_always, new_item, validate_playlist, type playlist_draft } from '../../src/lib/playlists/validate';
import type { playlist_item } from '../../src/lib/api/types';

const ads = [
  { id: 'ad_img', kind: 'image' as const },
  { id: 'ad_vid', kind: 'video' as const },
];
const item = (over: Partial<playlist_item> = {}): playlist_item => ({ ad_id: 'ad_img', duration_sec: 10, weight: 1, schedule: null, ...over });
const draft = (items: playlist_item[], name = 'Hall'): playlist_draft => ({ name, items });
const codes = (d: playlist_draft) => Object.fromEntries(Object.entries(validate_playlist(d, ads)).map(([k, m]) => [k, m.key]));

describe('validate_playlist', () => {
  it('accepts a weekday-morning item with weight 3', () => {
    const schedule = { ...empty_schedule(), days_of_week: [1, 2, 3, 4, 5], start_time: '08:00', end_time: '12:00' };
    expect(codes(draft([item({ weight: 3, schedule }), item({ ad_id: 'ad_vid', duration_sec: null })]))).toEqual({});
  });

  it('needs a name', () => {
    expect(codes(draft([], '  '))).toEqual({ name: 'issue.required' });
  });

  it('an image needs a duration of at least 1 s; a video may play in full', () => {
    expect(codes(draft([item({ duration_sec: null })]))).toEqual({ 'items.0.duration_sec': 'issue.duration_required' });
    expect(codes(draft([item({ duration_sec: 0 })]))).toEqual({ 'items.0.duration_sec': 'issue.out_of_range_min' });
    expect(codes(draft([item({ duration_sec: 2.5 })]))).toEqual({ 'items.0.duration_sec': 'issue.out_of_range_min' });
    expect(codes(draft([item({ ad_id: 'ad_vid', duration_sec: null })]))).toEqual({});
    expect(codes(draft([item({ ad_id: 'ad_vid', duration_sec: 15 })]))).toEqual({});
  });

  it('weight is an integer from 1 to 10', () => {
    for (const weight of [1, 10]) expect(codes(draft([item({ weight })]))).toEqual({});
    for (const weight of [0, 11, 1.5]) expect(codes(draft([item({ weight })]))).toEqual({ 'items.0.weight': 'issue.out_of_range' });
  });

  it('only ads of the same branch', () => {
    expect(codes(draft([item(), item({ ad_id: 'ad_other_branch' })]))).toEqual({ 'items.1.ad_id': 'issue.unknown_reference' });
  });

  it('schedule: dates and times in order, well formed, weekdays 0–6 once', () => {
    const s = (over: object) => draft([item({ schedule: { ...empty_schedule(), ...over } })]);
    expect(codes(s({ start_date: '2026-12-10', end_date: '2026-12-01' }))).toEqual({ 'items.0.schedule.end_date': 'issue.range_order' });
    expect(codes(s({ start_date: '2026-12-01', end_date: '2026-12-01' }))).toEqual({});
    expect(codes(s({ start_time: '12:00', end_time: '12:00' }))).toEqual({ 'items.0.schedule.end_time': 'issue.range_order' });
    expect(codes(s({ start_time: '12:00', end_time: '08:00' }))).toEqual({ 'items.0.schedule.end_time': 'issue.range_order' });
    expect(codes(s({ start_time: '8h', end_date: '2026-02-30' }))).toEqual({
      'items.0.schedule.start_time': 'issue.invalid_format',
      'items.0.schedule.end_date': 'issue.invalid_format',
    });
    expect(codes(s({ days_of_week: [7] }))).toEqual({ 'items.0.schedule.days_of_week': 'issue.out_of_range' });
    expect(codes(s({ days_of_week: [1, 1] }))).toEqual({ 'items.0.schedule.days_of_week': 'issue.duplicate_item' });
    // Open ends are fine.
    expect(codes(s({ start_date: '2026-12-01', start_time: '08:00' }))).toEqual({});
  });
});

describe('drafts', () => {
  it('a new item: images get a duration, videos none', () => {
    expect(new_item(ads[0]!)).toEqual({ ad_id: 'ad_img', duration_sec: 10, weight: 1, schedule: null });
    expect(new_item(ads[1]!)).toEqual({ ad_id: 'ad_vid', duration_sec: null, weight: 1, schedule: null });
  });

  it('clean_draft trims, turns blanks into null, an empty schedule into "always", sorts days', () => {
    const d = clean_draft({
      name: ' Hall ',
      items: [
        item({ schedule: { start_date: '', end_date: null, days_of_week: [], start_time: '', end_time: null } }),
        item({ schedule: { start_date: '', end_date: null, days_of_week: [5, 1, 3], start_time: '08:00', end_time: '12:00' } }),
      ],
    });
    expect(d.name).toBe('Hall');
    expect(d.items[0]!.schedule).toBeNull();
    expect(d.items[1]!.schedule).toEqual({ start_date: null, end_date: null, days_of_week: [1, 3, 5], start_time: '08:00', end_time: '12:00' });
    expect(is_always(null)).toBe(true);
    expect(is_always(empty_schedule())).toBe(true);
  });

  it('draft_of copies the playlist so edits do not touch it', () => {
    const p = { id: 'pl', branch_id: 'br', name: 'A', updated_at: '', items: [item({ schedule: { ...empty_schedule(), days_of_week: [1] } })] };
    const d = draft_of(p);
    d.items[0]!.schedule!.days_of_week.push(2);
    expect(p.items[0]!.schedule!.days_of_week).toEqual([1]);
    expect(draft_of(null)).toEqual({ name: '', items: [] });
  });
});
