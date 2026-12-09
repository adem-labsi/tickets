import { describe, expect, it } from 'vitest';
import { errors_of, is_date, validate_edits, validate_setting, without_errors_of } from '../../src/lib/settings/validate';

type def = Parameters<typeof validate_setting>[0];
const d = (key: string, type: string, extra: Partial<def> = {}): def => ({ key, type, ...extra }) as def;
const codes = (e: Record<string, { key: string }>) => Object.fromEntries(Object.entries(e).map(([p, m]) => [p, m.key]));
const opts = (...v: string[]) => v.map((value) => ({ value, label: { fr: value } }));

const hours = (over: Record<string, { from: string; to: string }[]> = {}) => ({ '0': [], '1': [], '2': [], '3': [], '4': [], '5': [], '6': [], ...over });

describe('validate_setting', () => {
  it('accepts null (use the level above) for every type', () => {
    for (const t of ['boolean', 'integer', 'number', 'string', 'enum', 'enumList', 'i18nText', 'color', 'time', 'weeklyHours', 'holidays', 'asset']) {
      expect(validate_setting(d('a.b', t), null)).toEqual({});
    }
  });

  it('boolean', () => {
    expect(validate_setting(d('a.b', 'boolean'), true)).toEqual({});
    expect(codes(validate_setting(d('a.b', 'boolean'), 'yes'))).toEqual({ 'a.b': 'issue.invalid_type' });
  });

  it('integer and number with min/max', () => {
    const g = d('missed_call.grace_minutes', 'integer', { min: 1, max: 240 });
    expect(validate_setting(g, 30)).toEqual({});
    expect(codes(validate_setting(g, 0))).toEqual({ 'missed_call.grace_minutes': 'issue.out_of_range' });
    expect(validate_setting(g, 0)['missed_call.grace_minutes']?.params).toEqual({ min: 1, max: 240 });
    expect(codes(validate_setting(g, 2.5))).toEqual({ 'missed_call.grace_minutes': 'issue.invalid_type' });
    expect(codes(validate_setting(g, ''))).toEqual({ 'missed_call.grace_minutes': 'issue.required' });
    expect(codes(validate_setting(g, Number.NaN))).toEqual({ 'missed_call.grace_minutes': 'issue.invalid_type' });
    expect(validate_setting(d('a.n', 'number', { min: 0 }), 2.5)).toEqual({});
    expect(codes(validate_setting(d('a.n', 'number', { max: 1 }), 2))).toEqual({ 'a.n': 'issue.out_of_range_max' });
  });

  it('string with variables', () => {
    const qr = d('ticket.qr_content', 'string', { variables: ['ticketId', 'number'] });
    expect(validate_setting(qr, 'https://x/{ticketId}?n={number}')).toEqual({});
    expect(codes(validate_setting(qr, '{ticketId}{branch}'))).toEqual({ 'ticket.qr_content': 'issue.unknown_variable' });
    expect(validate_setting(d('a.s', 'string'), '{anything}')).toEqual({});
    expect(codes(validate_setting(d('a.s', 'string'), 3))).toEqual({ 'a.s': 'issue.invalid_type' });
  });

  it('enum', () => {
    const p = d('missed_call.policy', 'enum', { options: opts('cancel', 'grace') });
    expect(validate_setting(p, 'grace')).toEqual({});
    expect(codes(validate_setting(p, 'other'))).toEqual({ 'missed_call.policy': 'issue.not_in_options' });
  });

  it('enumList: non-empty subset, no duplicates', () => {
    const l = d('display.languages', 'enumList', { options: opts('ar', 'fr', 'en') });
    expect(validate_setting(l, ['fr', 'ar'])).toEqual({});
    expect(codes(validate_setting(l, []))).toEqual({ 'display.languages': 'issue.required' });
    expect(codes(validate_setting(l, ['fr', 'fr']))).toEqual({ 'display.languages': 'issue.duplicate_item' });
    expect(codes(validate_setting(l, ['de']))).toEqual({ 'display.languages': 'issue.not_in_options' });
  });

  it('i18nText: French before other languages, variables per language', () => {
    const t = d('display.ticker_text', 'i18nText');
    expect(validate_setting(t, { fr: '', en: '', ar: '' })).toEqual({});
    expect(validate_setting(t, { fr: 'Bienvenue' })).toEqual({});
    expect(codes(validate_setting(t, { fr: ' ', ar: 'مرحبا' }))).toEqual({ 'display.ticker_text.fr': 'issue.required' });
    expect(codes(validate_setting(t, 'x'))).toEqual({ 'display.ticker_text': 'issue.invalid_type' });
    const v = d('kiosk.welcome_text', 'i18nText', { variables: ['bank'] });
    expect(codes(validate_setting(v, { fr: '{bank}', en: '{other}' }))).toEqual({ 'kiosk.welcome_text.en': 'issue.unknown_variable' });
  });

  it('color and time', () => {
    expect(validate_setting(d('theme.primary', 'color'), '#0A1b2C')).toEqual({});
    expect(codes(validate_setting(d('theme.primary', 'color'), '#123'))).toEqual({ 'theme.primary': 'issue.invalid_format' });
    expect(validate_setting(d('day_close.auto_close_time', 'time'), '23:59')).toEqual({});
    expect(codes(validate_setting(d('day_close.auto_close_time', 'time'), '24:00'))).toEqual({ 'day_close.auto_close_time': 'issue.invalid_format' });
  });

  it('weeklyHours: start before end, no overlap, at most four ranges, every day present', () => {
    const w = d('hours.weekly', 'weeklyHours');
    expect(validate_setting(w, hours({ '1': [{ from: '08:00', to: '12:00' }, { from: '13:00', to: '16:00' }] }))).toEqual({});
    expect(codes(validate_setting(w, hours({ '1': [{ from: '16:00', to: '08:00' }] })))).toEqual({ 'hours.weekly.1.0': 'issue.range_order' });
    expect(codes(validate_setting(w, hours({ '2': [{ from: '13:00', to: '16:00' }, { from: '08:00', to: '14:00' }] })))).toEqual({ 'hours.weekly.2.0': 'issue.range_overlap' });
    expect(codes(validate_setting(w, hours({ '3': [{ from: '8h', to: '12:00' }] })))).toEqual({ 'hours.weekly.3.0.from': 'issue.invalid_format' });
    const five = Array.from({ length: 5 }, (_, i) => ({ from: `0${i}:00`, to: `0${i}:30` }));
    expect(codes(validate_setting(w, hours({ '4': five })))).toEqual({ 'hours.weekly.4': 'issue.too_long' });
    const { '6': _, ...missing } = hours();
    expect(codes(validate_setting(w, missing))).toEqual({ 'hours.weekly.6': 'issue.required' });
  });

  it('holidays: real dates, once each', () => {
    const h = d('hours.holidays', 'holidays');
    expect(validate_setting(h, [{ date: '2026-07-05', label: { fr: 'Fête' } }, { date: '2028-02-29' }])).toEqual({});
    expect(codes(validate_setting(h, [{ date: '2026-02-30' }]))).toEqual({ 'hours.holidays.0.date': 'issue.invalid_format' });
    expect(codes(validate_setting(h, [{ date: '2026-07-05' }, { date: '2026-07-05' }]))).toEqual({ 'hours.holidays.1.date': 'issue.duplicate_item' });
    expect(codes(validate_setting(h, [{ date: '2026-07-05', label: { fr: '', ar: 'عيد' } }]))).toEqual({ 'hours.holidays.0.label.fr': 'issue.required' });
  });

  it('asset: exists, of an allowed kind, in the right language', () => {
    const v = d('announcement.voice_pack.ar', 'asset', { asset_kinds: ['voicePack'], asset_language: 'ar' });
    const assets = [
      { id: 'as_ar', kind: 'voicePack' as const, language: 'ar' as const },
      { id: 'as_fr', kind: 'voicePack' as const, language: 'fr' as const },
      { id: 'as_logo', kind: 'logo' as const, language: null },
    ];
    expect(validate_setting(v, 'as_ar', { assets })).toEqual({});
    expect(codes(validate_setting(v, 'as_fr', { assets }))).toEqual({ 'announcement.voice_pack.ar': 'issue.asset_language' });
    expect(codes(validate_setting(v, 'as_logo', { assets }))).toEqual({ 'announcement.voice_pack.ar': 'issue.asset_kind' });
    expect(codes(validate_setting(v, 'as_gone', { assets }))).toEqual({ 'announcement.voice_pack.ar': 'issue.asset_not_found' });
    expect(validate_setting(v, 'as_gone')).toEqual({});
  });
});

describe('validate_edits and helpers', () => {
  const defs = [d('a.n', 'integer', { min: 1 }), d('a.c', 'color')];
  it('checks every edit, leaves unknown keys to the server', () => {
    expect(codes(validate_edits(defs, { 'a.n': 0, 'a.c': 'red', 'z.z': 1 }))).toEqual({ 'a.n': 'issue.out_of_range_min', 'a.c': 'issue.invalid_format' });
  });
  it('splits errors by setting', () => {
    const e = { 'hours.weekly.1.0': { key: 'x' }, 'hours.weeklyX': { key: 'y' }, 'hours.holidays': { key: 'z' } };
    expect(Object.keys(errors_of(e, 'hours.weekly'))).toEqual(['hours.weekly.1.0']);
    expect(Object.keys(without_errors_of(e, 'hours.weekly'))).toEqual(['hours.weeklyX', 'hours.holidays']);
  });
  it('knows real dates', () => {
    expect(is_date('2026-12-31')).toBe(true);
    expect(is_date('2026-13-01')).toBe(false);
    expect(is_date('31/12/2026')).toBe(false);
  });
});
