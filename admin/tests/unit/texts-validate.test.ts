import { describe, expect, it } from 'vitest';
import { check_text, check_text_lang, languages_of, placeholders } from '../../src/lib/texts/validate';
import { issue_message } from '../../src/lib/i18n/errors';

const waiting = { key: 'kiosk.people_waiting', max_length: 32, default: { fr: '{count} en attente', en: '{count} waiting', ar: '{count} في الانتظار' } };
const issued = { key: 'ticket.issued_at', max_length: 40, default: { fr: 'Émis le {date} à {time}', en: 'Issued {date} at {time}' } };
const plain = { key: 'tv.ticket', max_length: 16, default: { fr: 'Ticket', en: 'Ticket', ar: 'تذكرة' } };
const codes = (issues: { code: string }[]) => issues.map((i) => i.code);

describe('placeholders', () => {
  it('lists each placeholder once, sorted', () => {
    expect(placeholders('{time} le {date} à {time}')).toEqual(['{date}', '{time}']);
    expect(placeholders('aucun { espace } ni {1}')).toEqual([]);
  });
});

describe('languages_of', () => {
  it('gives the languages of the default, never Arabic on a ticket', () => {
    expect(languages_of(plain)).toEqual(['fr', 'en', 'ar']);
    expect(languages_of(issued)).toEqual(['fr', 'en']);
    expect(languages_of({ key: 'ticket.x', default: { fr: 'a', en: 'b', ar: 'c' } })).toEqual(['fr', 'en']);
  });
});

describe('check_text_lang', () => {
  it('accepts a valid wording and an empty value (inherit)', () => {
    expect(check_text_lang(waiting, 'fr', '{count} personnes')).toEqual([]);
    expect(check_text_lang(waiting, 'ar', '')).toEqual([]);
  });

  it('counts UTF-16 code units, as the server does', () => {
    expect(check_text_lang(plain, 'fr', 'x'.repeat(16))).toEqual([]);
    const issues = check_text_lang(plain, 'fr', 'x'.repeat(17));
    expect(codes(issues)).toEqual(['too_long']);
    expect(issues[0]).toMatchObject({ path: 'tv.ticket.fr', params: { max_length: 16 } });
    // One emoji is two code units.
    expect(codes(check_text_lang(plain, 'fr', 'x'.repeat(14) + '😀'))).toEqual([]);
    expect(codes(check_text_lang(plain, 'fr', 'x'.repeat(15) + '😀'))).toEqual(['too_long']);
  });

  it('wants exactly the placeholders of the French default', () => {
    expect(codes(check_text_lang(waiting, 'en', 'people waiting'))).toEqual(['placeholders_mismatch']);
    expect(codes(check_text_lang(waiting, 'en', '{cout} waiting'))).toEqual(['placeholders_mismatch']);
    expect(codes(check_text_lang(waiting, 'en', '{count} waiting, {minutes} min'))).toEqual(['placeholders_mismatch']);
    expect(check_text_lang(waiting, 'en', 'waiting {count}')).toEqual([]);
    expect(check_text_lang(waiting, 'en', 'x')[0]?.params).toEqual({ expected: ['{count}'] });
    expect(codes(check_text_lang(plain, 'fr', 'Ticket {n}'))).toEqual(['placeholders_mismatch']);
  });

  it('refuses Arabic on a ticket', () => {
    expect(codes(check_text_lang(issued, 'ar', '{date} {time}'))).toEqual(['language_not_allowed']);
  });
});

describe('check_text', () => {
  it('returns issues by path key.<lang>; null (reset) is valid', () => {
    expect(check_text(waiting, null)).toEqual({});
    const out = check_text(waiting, { fr: '{count}', en: 'x'.repeat(40) });
    expect(Object.keys(out)).toEqual(['kiosk.people_waiting.en']);
    expect(codes(out['kiosk.people_waiting.en']!)).toEqual(['too_long', 'placeholders_mismatch']);
  });
});

describe('placeholders message', () => {
  it('lists the expected placeholders, or says none are allowed', () => {
    expect(issue_message({ code: 'placeholders_mismatch', params: { expected: ['{count}', '{time}'] } })).toEqual({ key: 'issue.placeholders_mismatch', params: { expected: '{count}, {time}' } });
    expect(issue_message({ code: 'placeholders_mismatch', params: { expected: [] } })).toEqual({ key: 'issue.placeholders_none' });
  });
});
