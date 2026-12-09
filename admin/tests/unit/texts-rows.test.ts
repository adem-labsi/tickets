import { describe, expect, it } from 'vitest';
import {
  buildRows, filterRows, isChanged, levelTexts, resetAll, resetLang, screensOf, setLang, shown, editIssues, type TextEdits,
} from '../../src/lib/texts/rows';

const CATALOG = [
  { key: 'tv.nowServing', audience: ['display'], maxLength: 32, default: { fr: 'Appel en cours', en: 'Now calling', ar: 'النداء الحالي' } },
  { key: 'kiosk.peopleWaiting', audience: ['kiosk'], maxLength: 32, default: { fr: '{count} en attente', en: '{count} waiting', ar: '{count} في الانتظار' } },
  { key: 'ticket.service', audience: ['kiosk'], maxLength: 24, default: { fr: 'Service', en: 'Service' } },
] as never[];

const stored = {
  global: levelTexts([{ key: 'tv.nowServing', value: { fr: 'À vous' } }]),
  branch: levelTexts([{ key: 'tv.nowServing', value: { ar: 'دورك' } }]),
};
const rows = buildRows(CATALOG, stored);
const [tv, kiosk, ticket] = rows as [(typeof rows)[0], (typeof rows)[0], (typeof rows)[0]];
const none: TextEdits = {};

describe('rows', () => {
  it('gives screens, languages and stored overrides', () => {
    expect(rows.map((r) => r.screens)).toEqual([['tv'], ['kiosk'], ['ticket']]);
    expect(ticket.languages).toEqual(['fr', 'en']);
    expect(tv.stored).toEqual({ global: { fr: 'À vous' }, branch: { ar: 'دورك' } });
    expect(kiosk.stored).toEqual({});
    expect(screensOf({ key: 'x.y', audience: ['kiosk', 'display'] })).toEqual(['tv', 'kiosk']);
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
    const e = setLang(none, tv, 'global', 'en', 'Your turn');
    expect(e).toEqual({ 'tv.nowServing': { fr: 'À vous', en: 'Your turn' } });
    expect(shown(tv, 'global', e, 'en')).toEqual({ value: 'Your turn', source: 'global' });
  });

  it('going back to the stored wording drops the edit', () => {
    const e = setLang(setLang(none, tv, 'global', 'fr', 'Autre'), tv, 'global', 'fr', 'À vous');
    expect(e).toEqual({});
  });

  it('reset of one language sends the override without it', () => {
    const e = resetLang(setLang(none, tv, 'global', 'en', 'Your turn'), tv, 'global', 'fr');
    expect(e).toEqual({ 'tv.nowServing': { en: 'Your turn' } });
    expect(shown(tv, 'global', e, 'fr').source).toBe('default');
  });

  it('reset of the last language, or of the whole text, removes the override (null)', () => {
    expect(resetLang(none, tv, 'branch', 'ar')).toEqual({ 'tv.nowServing': null });
    expect(resetAll(none, tv, 'global')).toEqual({ 'tv.nowServing': null });
    expect(shown(tv, 'branch', { 'tv.nowServing': null }, 'ar')).toEqual({ value: 'النداء الحالي', source: 'default' });
    // Nothing stored here: reset of a new edit just drops it.
    expect(resetAll(setLang(none, kiosk, 'global', 'fr', '{count} personnes'), kiosk, 'global')).toEqual({});
  });

  it('checks every edit', () => {
    const e = setLang(setLang(none, kiosk, 'global', 'fr', 'personnes'), tv, 'global', 'en', 'x'.repeat(33));
    expect(Object.keys(editIssues(rows, e)).sort()).toEqual(['kiosk.peopleWaiting.fr', 'tv.nowServing.en']);
    expect(editIssues(rows, { 'tv.nowServing': null })).toEqual({});
  });
});

describe('filters', () => {
  const all = { query: '', screen: '' as const, changedOnly: false };
  const keys = (r: typeof rows) => r.map((x) => x.key);

  it('searches the key and every language, ignoring case and accents', () => {
    expect(keys(filterRows(rows, { ...all, query: 'NOWSERV' }, 'global', none))).toEqual(['tv.nowServing']);
    expect(keys(filterRows(rows, { ...all, query: 'a vous' }, 'global', none))).toEqual(['tv.nowServing']);
    expect(keys(filterRows(rows, { ...all, query: 'الانتظار' }, 'global', none))).toEqual(['kiosk.peopleWaiting']);
    expect(keys(filterRows(rows, { ...all, query: 'service' }, 'global', none))).toEqual(['ticket.service']);
  });

  it('filters by screen', () => {
    expect(keys(filterRows(rows, { ...all, screen: 'ticket' }, 'global', none))).toEqual(['ticket.service']);
    expect(keys(filterRows(rows, { ...all, screen: 'kiosk' }, 'global', none))).toEqual(['kiosk.peopleWaiting']);
  });

  it('"changed only" keeps texts that differ from the default here, or are being edited', () => {
    expect(keys(filterRows(rows, { ...all, changedOnly: true }, 'global', none))).toEqual(['tv.nowServing']);
    const e = setLang(none, ticket, 'global', 'en', 'Desk');
    expect(isChanged(ticket, 'global', e)).toBe(true);
    expect(keys(filterRows(rows, { ...all, changedOnly: true }, 'global', e))).toEqual(['tv.nowServing', 'ticket.service']);
  });
});
