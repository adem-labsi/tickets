import { describe, expect, it } from 'vitest';
import {
  build_rows, filter_rows, is_changed, level_texts, reset_all, reset_lang, screens_of, set_lang, shown, edit_issues, type text_edits,
} from '../../src/lib/texts/rows';

const CATALOG = [
  { key: 'tv.now_serving', audience: ['display'], max_length: 32, default: { fr: 'Appel en cours', en: 'Now calling', ar: 'النداء الحالي' } },
  { key: 'kiosk.people_waiting', audience: ['kiosk'], max_length: 32, default: { fr: '{count} en attente', en: '{count} waiting', ar: '{count} في الانتظار' } },
  { key: 'ticket.service', audience: ['kiosk'], max_length: 24, default: { fr: 'Service', en: 'Service' } },
] as never[];

const stored = {
  global: level_texts([{ key: 'tv.now_serving', value: { fr: 'À vous' } }]),
  branch: level_texts([{ key: 'tv.now_serving', value: { ar: 'دورك' } }]),
};
const rows = build_rows(CATALOG, stored);
const [tv, kiosk, ticket] = rows as [(typeof rows)[0], (typeof rows)[0], (typeof rows)[0]];
const none: text_edits = {};

describe('rows', () => {
  it('gives screens, languages and stored overrides', () => {
    expect(rows.map((r) => r.screens)).toEqual([['tv'], ['kiosk'], ['ticket']]);
    expect(ticket.languages).toEqual(['fr', 'en']);
    expect(tv.stored).toEqual({ global: { fr: 'À vous' }, branch: { ar: 'دورك' } });
    expect(kiosk.stored).toEqual({});
    expect(screens_of({ key: 'x.y', audience: ['kiosk', 'display'] })).toEqual(['tv', 'kiosk']);
  });

  it('resolves each language: branch → bank → default', () => {
    expect(shown(tv, 'branch', none, 'fr')).toEqual({ value: 'À vous', source: 'global' });
    expect(shown(tv, 'branch', none, 'ar')).toEqual({ value: 'دورك', source: 'branch' });
    expect(shown(tv, 'branch', none, 'en')).toEqual({ value: 'Now calling', source: 'default' });
    // At bank level the branch override does not count.
    expect(shown(tv, 'global', none, 'ar')).toEqual({ value: 'النداء الحالي', source: 'default' });
    expect(shown(tv, 'global', none, 'fr')).toEqual({ value: 'À vous', source: 'global' });
  });
});

describe('edits', () => {
  it('typing one language keeps the other languages of the override', () => {
    const e = set_lang(none, tv, 'global', 'en', 'Your turn');
    expect(e).toEqual({ 'tv.now_serving': { fr: 'À vous', en: 'Your turn' } });
    expect(shown(tv, 'global', e, 'en')).toEqual({ value: 'Your turn', source: 'global' });
  });

  it('going back to the stored wording drops the edit', () => {
    const e = set_lang(set_lang(none, tv, 'global', 'fr', 'Autre'), tv, 'global', 'fr', 'À vous');
    expect(e).toEqual({});
  });

  it('reset of one language sends the override without it', () => {
    const e = reset_lang(set_lang(none, tv, 'global', 'en', 'Your turn'), tv, 'global', 'fr');
    expect(e).toEqual({ 'tv.now_serving': { en: 'Your turn' } });
    expect(shown(tv, 'global', e, 'fr').source).toBe('default');
  });

  it('reset of the last language, or of the whole text, removes the override (null)', () => {
    expect(reset_lang(none, tv, 'branch', 'ar')).toEqual({ 'tv.now_serving': null });
    expect(reset_all(none, tv, 'global')).toEqual({ 'tv.now_serving': null });
    expect(shown(tv, 'branch', { 'tv.now_serving': null }, 'ar')).toEqual({ value: 'النداء الحالي', source: 'default' });
    // Nothing stored here: reset of a new edit just drops it.
    expect(reset_all(set_lang(none, kiosk, 'global', 'fr', '{count} personnes'), kiosk, 'global')).toEqual({});
  });

  it('checks every edit', () => {
    const e = set_lang(set_lang(none, kiosk, 'global', 'fr', 'personnes'), tv, 'global', 'en', 'x'.repeat(33));
    expect(Object.keys(edit_issues(rows, e)).sort()).toEqual(['kiosk.people_waiting.fr', 'tv.now_serving.en']);
    expect(edit_issues(rows, { 'tv.now_serving': null })).toEqual({});
  });
});

describe('filters', () => {
  const all = { query: '', screen: '' as const, changed_only: false };
  const keys = (r: typeof rows) => r.map((x) => x.key);

  it('searches the key and every language, ignoring case and accents', () => {
    expect(keys(filter_rows(rows, { ...all, query: 'NOW_SERV' }, 'global', none))).toEqual(['tv.now_serving']);
    expect(keys(filter_rows(rows, { ...all, query: 'a vous' }, 'global', none))).toEqual(['tv.now_serving']);
    expect(keys(filter_rows(rows, { ...all, query: 'الانتظار' }, 'global', none))).toEqual(['kiosk.people_waiting']);
    expect(keys(filter_rows(rows, { ...all, query: 'service' }, 'global', none))).toEqual(['ticket.service']);
  });

  it('filters by screen', () => {
    expect(keys(filter_rows(rows, { ...all, screen: 'ticket' }, 'global', none))).toEqual(['ticket.service']);
    expect(keys(filter_rows(rows, { ...all, screen: 'kiosk' }, 'global', none))).toEqual(['kiosk.people_waiting']);
  });

  it('"changed only" keeps texts that differ from the default here, or are being edited', () => {
    expect(keys(filter_rows(rows, { ...all, changed_only: true }, 'global', none))).toEqual(['tv.now_serving']);
    const e = set_lang(none, ticket, 'global', 'en', 'Desk');
    expect(is_changed(ticket, 'global', e)).toBe(true);
    expect(keys(filter_rows(rows, { ...all, changed_only: true }, 'global', e))).toEqual(['tv.now_serving', 'ticket.service']);
  });
});
