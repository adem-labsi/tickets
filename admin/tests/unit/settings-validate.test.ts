import { describe, expect, it } from 'vitest';
import { errorsOf, isDate, validateEdits, validateSetting, withoutErrorsOf } from '../../src/lib/settings/validate';

type Def = Parameters<typeof validateSetting>[0];
const d = (key: string, type: string, extra: Partial<Def> = {}): Def => ({ key, type, ...extra }) as Def;
const codes = (e: Record<string, { key: string }>) => Object.fromEntries(Object.entries(e).map(([p, m]) => [p, m.key]));
const opts = (...v: string[]) => v.map((value) => ({ value, label: { fr: value } }));

const hours = (over: Record<string, { from: string; to: string }[]> = {}) => ({ '0': [], '1': [], '2': [], '3': [], '4': [], '5': [], '6': [], ...over });

describe('validateSetting', () => {
  it('accepts null (use the level above) for every type', () => {
    for (const t of ['boolean', 'integer', 'number', 'string', 'enum', 'enumList', 'i18nText', 'color', 'time', 'weeklyHours', 'holidays', 'asset']) {
      expect(validateSetting(d('a.b', t), null)).toEqual({});
    }
  });

  it('boolean', () => {
    expect(validateSetting(d('a.b', 'boolean'), true)).toEqual({});
    expect(codes(validateSetting(d('a.b', 'boolean'), 'yes'))).toEqual({ 'a.b': 'issue.invalid_type' });
  });

  it('integer and number with min/max', () => {
    const g = d('missedCall.graceMinutes', 'integer', { min: 1, max: 240 });
    expect(validateSetting(g, 30)).toEqual({});
    expect(codes(validateSetting(g, 0))).toEqual({ 'missedCall.graceMinutes': 'issue.out_of_range' });
    expect(validateSetting(g, 0)['missedCall.graceMinutes']?.params).toEqual({ min: 1, max: 240 });
    expect(codes(validateSetting(g, 2.5))).toEqual({ 'missedCall.graceMinutes': 'issue.invalid_type' });
    expect(codes(validateSetting(g, ''))).toEqual({ 'missedCall.graceMinutes': 'issue.required' });
    expect(codes(validateSetting(g, Number.NaN))).toEqual({ 'missedCall.graceMinutes': 'issue.invalid_type' });
    expect(validateSetting(d('a.n', 'number', { min: 0 }), 2.5)).toEqual({});
    expect(codes(validateSetting(d('a.n', 'number', { max: 1 }), 2))).toEqual({ 'a.n': 'issue.out_of_range_max' });
  });

  it('string with variables', () => {
    const qr = d('ticket.qrContent', 'string', { variables: ['ticketId', 'number'] });
    expect(validateSetting(qr, 'https://x/{ticketId}?n={number}')).toEqual({});
    expect(codes(validateSetting(qr, '{ticketId}{branch}'))).toEqual({ 'ticket.qrContent': 'issue.unknown_variable' });
    expect(validateSetting(d('a.s', 'string'), '{anything}')).toEqual({});
    expect(codes(validateSetting(d('a.s', 'string'), 3))).toEqual({ 'a.s': 'issue.invalid_type' });
  });

  it('enum', () => {
    const p = d('missedCall.policy', 'enum', { options: opts('cancel', 'grace') });
    expect(validateSetting(p, 'grace')).toEqual({});
    expect(codes(validateSetting(p, 'other'))).toEqual({ 'missedCall.policy': 'issue.not_in_options' });
  });

  it('enumList: non-empty subset, no duplicates', () => {
    const l = d('display.languages', 'enumList', { options: opts('ar', 'fr', 'en') });
    expect(validateSetting(l, ['fr', 'ar'])).toEqual({});
    expect(codes(validateSetting(l, []))).toEqual({ 'display.languages': 'issue.required' });
    expect(codes(validateSetting(l, ['fr', 'fr']))).toEqual({ 'display.languages': 'issue.duplicate_item' });
    expect(codes(validateSetting(l, ['de']))).toEqual({ 'display.languages': 'issue.not_in_options' });
  });

  it('i18nText: French before other languages, variables per language', () => {
    const t = d('display.tickerText', 'i18nText');
    expect(validateSetting(t, { fr: '', en: '', ar: '' })).toEqual({});
    expect(validateSetting(t, { fr: 'Bienvenue' })).toEqual({});
    expect(codes(validateSetting(t, { fr: ' ', ar: 'مرحبا' }))).toEqual({ 'display.tickerText.fr': 'issue.required' });
    expect(codes(validateSetting(t, 'x'))).toEqual({ 'display.tickerText': 'issue.invalid_type' });
    const v = d('kiosk.welcomeText', 'i18nText', { variables: ['bank'] });
    expect(codes(validateSetting(v, { fr: '{bank}', en: '{other}' }))).toEqual({ 'kiosk.welcomeText.en': 'issue.unknown_variable' });
  });

  it('color and time', () => {
    expect(validateSetting(d('theme.primary', 'color'), '#0A1b2C')).toEqual({});
    expect(codes(validateSetting(d('theme.primary', 'color'), '#123'))).toEqual({ 'theme.primary': 'issue.invalid_format' });
    expect(validateSetting(d('dayClose.autoCloseTime', 'time'), '23:59')).toEqual({});
    expect(codes(validateSetting(d('dayClose.autoCloseTime', 'time'), '24:00'))).toEqual({ 'dayClose.autoCloseTime': 'issue.invalid_format' });
  });

  it('weeklyHours: start before end, no overlap, at most four ranges, every day present', () => {
    const w = d('hours.weekly', 'weeklyHours');
    expect(validateSetting(w, hours({ '1': [{ from: '08:00', to: '12:00' }, { from: '13:00', to: '16:00' }] }))).toEqual({});
    expect(codes(validateSetting(w, hours({ '1': [{ from: '16:00', to: '08:00' }] })))).toEqual({ 'hours.weekly.1.0': 'issue.range_order' });
    expect(codes(validateSetting(w, hours({ '2': [{ from: '13:00', to: '16:00' }, { from: '08:00', to: '14:00' }] })))).toEqual({ 'hours.weekly.2.0': 'issue.range_overlap' });
    expect(codes(validateSetting(w, hours({ '3': [{ from: '8h', to: '12:00' }] })))).toEqual({ 'hours.weekly.3.0.from': 'issue.invalid_format' });
    const five = Array.from({ length: 5 }, (_, i) => ({ from: `0${i}:00`, to: `0${i}:30` }));
    expect(codes(validateSetting(w, hours({ '4': five })))).toEqual({ 'hours.weekly.4': 'issue.too_long' });
    const { '6': _, ...missing } = hours();
    expect(codes(validateSetting(w, missing))).toEqual({ 'hours.weekly.6': 'issue.required' });
  });

  it('holidays: real dates, once each', () => {
    const h = d('hours.holidays', 'holidays');
    expect(validateSetting(h, [{ date: '2026-07-05', label: { fr: 'Fête' } }, { date: '2028-02-29' }])).toEqual({});
    expect(codes(validateSetting(h, [{ date: '2026-02-30' }]))).toEqual({ 'hours.holidays.0.date': 'issue.invalid_format' });
    expect(codes(validateSetting(h, [{ date: '2026-07-05' }, { date: '2026-07-05' }]))).toEqual({ 'hours.holidays.1.date': 'issue.duplicate_item' });
    expect(codes(validateSetting(h, [{ date: '2026-07-05', label: { fr: '', ar: 'عيد' } }]))).toEqual({ 'hours.holidays.0.label.fr': 'issue.required' });
  });

  it('asset: exists, of an allowed kind, in the right language', () => {
    const v = d('announcement.voicePack.ar', 'asset', { assetKinds: ['voicePack'], assetLanguage: 'ar' });
    const assets = [
      { id: 'as_ar', kind: 'voicePack' as const, language: 'ar' as const },
      { id: 'as_fr', kind: 'voicePack' as const, language: 'fr' as const },
      { id: 'as_logo', kind: 'logo' as const, language: null },
    ];
    expect(validateSetting(v, 'as_ar', { assets })).toEqual({});
    expect(codes(validateSetting(v, 'as_fr', { assets }))).toEqual({ 'announcement.voicePack.ar': 'issue.asset_language' });
    expect(codes(validateSetting(v, 'as_logo', { assets }))).toEqual({ 'announcement.voicePack.ar': 'issue.asset_kind' });
    expect(codes(validateSetting(v, 'as_gone', { assets }))).toEqual({ 'announcement.voicePack.ar': 'issue.asset_not_found' });
    expect(validateSetting(v, 'as_gone')).toEqual({});
  });
});

describe('validateEdits and helpers', () => {
  const defs = [d('a.n', 'integer', { min: 1 }), d('a.c', 'color')];
  it('checks every edit, leaves unknown keys to the server', () => {
    expect(codes(validateEdits(defs, { 'a.n': 0, 'a.c': 'red', 'z.z': 1 }))).toEqual({ 'a.n': 'issue.out_of_range_min', 'a.c': 'issue.invalid_format' });
  });
  it('splits errors by setting', () => {
    const e = { 'hours.weekly.1.0': { key: 'x' }, 'hours.weeklyX': { key: 'y' }, 'hours.holidays': { key: 'z' } };
    expect(Object.keys(errorsOf(e, 'hours.weekly'))).toEqual(['hours.weekly.1.0']);
    expect(Object.keys(withoutErrorsOf(e, 'hours.weekly'))).toEqual(['hours.weeklyX', 'hours.holidays']);
  });
  it('knows real dates', () => {
    expect(isDate('2026-12-31')).toBe(true);
    expect(isDate('2026-13-01')).toBe(false);
    expect(isDate('31/12/2026')).toBe(false);
  });
});
