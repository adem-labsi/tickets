import { describe, expect, it } from 'vitest';
import { checkText, checkTextLang, languagesOf, placeholders } from '../../src/lib/texts/validate';
import { issueMessage } from '../../src/lib/i18n/errors';

const waiting = { key: 'kiosk.peopleWaiting', maxLength: 32, default: { fr: '{count} en attente', en: '{count} waiting', ar: '{count} في الانتظار' } };
const issued = { key: 'ticket.issuedAt', maxLength: 40, default: { fr: 'Émis le {date} à {time}', en: 'Issued {date} at {time}' } };
const plain = { key: 'tv.ticket', maxLength: 16, default: { fr: 'Ticket', en: 'Ticket', ar: 'تذكرة' } };
const codes = (issues: { code: string }[]) => issues.map((i) => i.code);

describe('placeholders', () => {
  it('lists each placeholder once, sorted', () => {
    expect(placeholders('{time} le {date} à {time}')).toEqual(['{date}', '{time}']);
    expect(placeholders('aucun { espace } ni {1}')).toEqual([]);
  });
});

describe('languagesOf', () => {
  it('gives the languages of the default, never Arabic on a ticket', () => {
    expect(languagesOf(plain)).toEqual(['fr', 'en', 'ar']);
    expect(languagesOf(issued)).toEqual(['fr', 'en']);
    expect(languagesOf({ key: 'ticket.x', default: { fr: 'a', en: 'b', ar: 'c' } })).toEqual(['fr', 'en']);
  });
});

describe('checkTextLang', () => {
  it('accepts a valid wording and an empty value (inherit)', () => {
    expect(checkTextLang(waiting, 'fr', '{count} personnes')).toEqual([]);
    expect(checkTextLang(waiting, 'ar', '')).toEqual([]);
  });

  it('counts UTF-16 code units, as the server does', () => {
    expect(checkTextLang(plain, 'fr', 'x'.repeat(16))).toEqual([]);
    const issues = checkTextLang(plain, 'fr', 'x'.repeat(17));
    expect(codes(issues)).toEqual(['too_long']);
    expect(issues[0]).toMatchObject({ path: 'tv.ticket.fr', params: { maxLength: 16 } });
    // One emoji is two code units.
    expect(codes(checkTextLang(plain, 'fr', 'x'.repeat(14) + '😀'))).toEqual([]);
    expect(codes(checkTextLang(plain, 'fr', 'x'.repeat(15) + '😀'))).toEqual(['too_long']);
  });

  it('wants exactly the placeholders of the French default', () => {
    expect(codes(checkTextLang(waiting, 'en', 'people waiting'))).toEqual(['placeholders_mismatch']);
    expect(codes(checkTextLang(waiting, 'en', '{cout} waiting'))).toEqual(['placeholders_mismatch']);
    expect(codes(checkTextLang(waiting, 'en', '{count} waiting, {minutes} min'))).toEqual(['placeholders_mismatch']);
    expect(checkTextLang(waiting, 'en', 'waiting {count}')).toEqual([]);
    expect(checkTextLang(waiting, 'en', 'x')[0]?.params).toEqual({ expected: ['{count}'] });
    expect(codes(checkTextLang(plain, 'fr', 'Ticket {n}'))).toEqual(['placeholders_mismatch']);
  });

  it('refuses Arabic on a ticket', () => {
    expect(codes(checkTextLang(issued, 'ar', '{date} {time}'))).toEqual(['language_not_allowed']);
  });
});

describe('checkText', () => {
  it('returns issues by path key.<lang>; null (reset) is valid', () => {
    expect(checkText(waiting, null)).toEqual({});
    const out = checkText(waiting, { fr: '{count}', en: 'x'.repeat(40) });
    expect(Object.keys(out)).toEqual(['kiosk.peopleWaiting.en']);
    expect(codes(out['kiosk.peopleWaiting.en']!)).toEqual(['too_long', 'placeholders_mismatch']);
  });
});

describe('placeholders message', () => {
  it('lists the expected placeholders, or says none are allowed', () => {
    expect(issueMessage({ code: 'placeholders_mismatch', params: { expected: ['{count}', '{time}'] } })).toEqual({ key: 'issue.placeholders_mismatch', params: { expected: '{count}, {time}' } });
    expect(issueMessage({ code: 'placeholders_mismatch', params: { expected: [] } })).toEqual({ key: 'issue.placeholders_none' });
  });
});
