// R17, FR-006: every error and issue code of the contract has a message in each language.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DICTIONARIES, LANGS, translate } from '../../src/lib/i18n/index.svelte';
import { ERROR_CODES, ISSUE_CODES, error_message, issue_message } from '../../src/lib/i18n/errors';

const contracts = resolve(__dirname, '../../../contracts');
describe('error codes', () => {
  it('covers every code named in openapi.yaml', () => {
    const yaml = readFileSync(resolve(contracts, 'openapi.yaml'), 'utf8');
    // Field and schema names are snake_case too: a name the contract uses as a key is not a code.
    const schemas = ['models.schema.json', 'events.schema.json'].map((f) => readFileSync(resolve(contracts, f), 'utf8')).join('\n');
    const is_key = (c: string) => new RegExp(`(\\b${c}:|"${c}":|/${c}'|name: ${c}\\b)`).test(yaml + schemas);
    const named = [...yaml.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)]
      .map((m) => m[1]!)
      .filter((c) => !['bq_session', 'bank_admin', 'branch_manager', 'display_commands'].includes(c) && !is_key(c));
    const missing = [...new Set(named)].filter((c) => !(ERROR_CODES as readonly string[]).includes(c) && !(ISSUE_CODES as readonly string[]).includes(c));
    expect(missing).toEqual([]);
  });

  it('covers every validation_issue_code (CR-1)', () => {
    const models = JSON.parse(readFileSync(resolve(contracts, 'models.schema.json'), 'utf8'));
    expect([...ISSUE_CODES].sort()).toEqual([...models.$defs.validation_issue_code.enum].sort());
  });

  it('has a text for every mapped key in every language', () => {
    const keys = [
      ...ERROR_CODES.map((c) => error_message({ status: 409, code: c }).key),
      ...ISSUE_CODES.map((c) => issue_message({ code: c, params: { min: 1, max: 2 } }).key),
      'error.too_many_attempts', 'error.status.server', 'error.generic', 'error.status.400', 'error.status.404',
      'error.status.409', 'issue.out_of_range_min', 'issue.out_of_range_max',
    ];
    for (const lang of LANGS) for (const k of keys) expect(DICTIONARIES[lang][k], `${lang} ${k}`).toBeDefined();
  });
});

describe('error_message', () => {
  it('never names a field on sign-in failures', () => {
    expect(error_message({ status: 401, code: 'invalid_credentials' }).key).toBe('error.invalid_credentials');
    expect(error_message({ status: 429, code: 'too_many_attempts' }).key).toBe('error.too_many_attempts');
    expect(error_message({ status: 429, code: 'http_429' }).key).toBe('error.too_many_attempts');
    for (const lang of LANGS) {
      const text = translate(lang, 'error.invalid_credentials');
      expect(text).toBe(DICTIONARIES[lang]['error.invalid_credentials']);
    }
  });

  it('falls back per HTTP status for unknown codes', () => {
    expect(error_message({ status: 409, code: 'something_new' }).key).toBe('error.status.409');
    expect(error_message({ status: 500, code: 'http_500' }).key).toBe('error.status.server');
    expect(error_message({ status: 403, code: 'nope' }).key).toBe('error.forbidden');
    expect(error_message({ status: 418, code: 'teapot' }).key).toBe('error.generic');
    expect(error_message({ status: 0, code: 'unreachable' }).key).toBe('error.unreachable');
  });
});

describe('issue_message', () => {
  it('passes params, lists joined', () => {
    const m = issue_message({ code: 'unknown_variable', params: { unknown: ['foo'], allowed: ['ticketId', 'number'] } });
    expect(translate('en', m.key, m.params)).toBe('Unknown variables: foo. Allowed: ticketId, number.');
  });

  it('handles one-sided ranges and lengths', () => {
    expect(translate('en', ...Object.values(issue_message({ code: 'out_of_range', params: { max: 120 } })) as [string, never])).toBe('Must be at most 120.');
    const long = issue_message({ code: 'too_long', params: { max_length: 40 } });
    expect(translate('fr', long.key, long.params)).toBe('Trop long (maximum 40).');
  });

  it('names the expected language of a voice pack in that language', () => {
    const m = issue_message({ code: 'voice_pack_language', params: { expected: 'ar' } });
    expect(translate('fr', m.key, m.params)).toBe('Ce pack de voix n’est pas en العربية (voir la langue dans pack.json).');
    const a = issue_message({ code: 'asset_language', params: { expected: 'fr' } });
    expect(translate('en', a.key, a.params)).toBe('The file must be in Français.');
  });

  it('isolates a missing clip name so it reads the same in Arabic', () => {
    const m = issue_message({ code: 'voice_clip_missing', params: { clip: '45.wav' } });
    expect(translate('ar', m.key, m.params)).toBe('ملف صوتي مفقود: \u206845.wav\u2069.');
  });

  it('says "invalid value" for an unknown issue code', () => {
    expect(issue_message({ code: 'brand_new_code' as never }).key).toBe('issue.invalid_value');
  });
});
