// R17, FR-006: every error and issue code of the contract has a message in each language.
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DICTIONARIES, LANGS, translate } from '../../src/lib/i18n/index.svelte';
import { ERROR_CODES, ISSUE_CODES, errorMessage, issueMessage } from '../../src/lib/i18n/errors';

const contracts = resolve(__dirname, '../../../contracts');
const MOCK_ONLY = new Set(['no_open_counter']); // thrown only by /_mock/burst

function codesThrownByTheMock(): string[] {
  const dir = resolve(contracts, 'mock-server/src');
  const codes = new Set<string>();
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.mjs'))) {
    const src = readFileSync(resolve(dir, f), 'utf8');
    for (const m of src.matchAll(/ApiError\(\d+, '([a-z_]+)'/g)) codes.add(m[1]!);
    for (const m of src.matchAll(/conflict\('([a-z_]+)'/g)) codes.add(m[1]!);
  }
  return [...codes].filter((c) => !MOCK_ONLY.has(c)).sort();
}

describe('error codes', () => {
  it('covers every code the contract mock returns', () => {
    const missing = codesThrownByTheMock().filter((c) => !(ERROR_CODES as readonly string[]).includes(c));
    expect(missing).toEqual([]);
  });

  it('covers every code named in openapi.yaml', () => {
    const yaml = readFileSync(resolve(contracts, 'openapi.yaml'), 'utf8');
    const named = [...yaml.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((m) => m[1]!).filter((c) => !['bq_session', 'bank_admin', 'branch_manager', 'expires_at', 'display_commands'].includes(c));
    const missing = [...new Set(named)].filter((c) => !(ERROR_CODES as readonly string[]).includes(c) && !(ISSUE_CODES as readonly string[]).includes(c));
    expect(missing).toEqual([]);
  });

  it('covers every ValidationIssueCode (CR-1)', () => {
    const models = JSON.parse(readFileSync(resolve(contracts, 'models.schema.json'), 'utf8'));
    expect([...ISSUE_CODES].sort()).toEqual([...models.$defs.ValidationIssueCode.enum].sort());
  });

  it('has a text for every mapped key in every language', () => {
    const keys = [
      ...ERROR_CODES.map((c) => errorMessage({ status: 409, code: c }).key),
      ...ISSUE_CODES.map((c) => issueMessage({ code: c, params: { min: 1, max: 2 } }).key),
      'error.too_many_attempts', 'error.status.server', 'error.generic', 'error.status.400', 'error.status.404',
      'error.status.409', 'issue.out_of_range_min', 'issue.out_of_range_max',
    ];
    for (const lang of LANGS) for (const k of keys) expect(DICTIONARIES[lang][k], `${lang} ${k}`).toBeDefined();
  });
});

describe('errorMessage', () => {
  it('never names a field on sign-in failures', () => {
    expect(errorMessage({ status: 401, code: 'invalid_credentials' }).key).toBe('error.invalid_credentials');
    expect(errorMessage({ status: 429, code: 'too_many_attempts' }).key).toBe('error.too_many_attempts');
    expect(errorMessage({ status: 429, code: 'http_429' }).key).toBe('error.too_many_attempts');
    for (const lang of LANGS) {
      const text = translate(lang, 'error.invalid_credentials');
      expect(text).toBe(DICTIONARIES[lang]['error.invalid_credentials']);
    }
  });

  it('falls back per HTTP status for unknown codes', () => {
    expect(errorMessage({ status: 409, code: 'something_new' }).key).toBe('error.status.409');
    expect(errorMessage({ status: 500, code: 'http_500' }).key).toBe('error.status.server');
    expect(errorMessage({ status: 403, code: 'nope' }).key).toBe('error.forbidden');
    expect(errorMessage({ status: 418, code: 'teapot' }).key).toBe('error.generic');
    expect(errorMessage({ status: 0, code: 'unreachable' }).key).toBe('error.unreachable');
  });
});

describe('issueMessage', () => {
  it('passes params, lists joined', () => {
    const m = issueMessage({ code: 'unknown_variable', params: { unknown: ['foo'], allowed: ['ticketId', 'number'] } });
    expect(translate('en', m.key, m.params)).toBe('Unknown variables: foo. Allowed: ticketId, number.');
  });

  it('handles one-sided ranges and lengths', () => {
    expect(translate('en', ...Object.values(issueMessage({ code: 'out_of_range', params: { max: 120 } })) as [string, never])).toBe('Must be at most 120.');
    const long = issueMessage({ code: 'too_long', params: { maxLength: 40 } });
    expect(translate('fr', long.key, long.params)).toBe('Trop long (maximum 40).');
  });

  it('names the expected language of a voice pack in that language', () => {
    const m = issueMessage({ code: 'voice_pack_language', params: { expected: 'ar' } });
    expect(translate('fr', m.key, m.params)).toBe('Ce pack de voix n’est pas en العربية (voir la langue dans pack.json).');
    const a = issueMessage({ code: 'asset_language', params: { expected: 'fr' } });
    expect(translate('en', a.key, a.params)).toBe('The file must be in Français.');
  });

  it('isolates a missing clip name so it reads the same in Arabic', () => {
    const m = issueMessage({ code: 'voice_clip_missing', params: { clip: '45.wav' } });
    expect(translate('ar', m.key, m.params)).toBe('ملف صوتي مفقود: \u206845.wav\u2069.');
  });

  it('says "invalid value" for an unknown issue code', () => {
    expect(issueMessage({ code: 'brand_new_code' as never }).key).toBe('issue.invalid_value');
  });
});
