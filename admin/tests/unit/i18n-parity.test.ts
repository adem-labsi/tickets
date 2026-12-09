// SC-008: the three dictionaries have the same keys and the same {params}.
import { describe, expect, it } from 'vitest';
import { DICTIONARIES, LANGS, translate, type entry } from '../../src/lib/i18n/index.svelte';

const params = (e: entry) =>
  [...new Set((typeof e === 'string' ? [e] : Object.values(e)).flatMap((s) => [...(s ?? '').matchAll(/\{(\w+)\}/g)].map((m) => m[1])))].sort();

describe('dictionaries', () => {
  const keys = (l: (typeof LANGS)[number]) => Object.keys(DICTIONARIES[l]).sort();

  it.each(['en', 'ar'] as const)('%s has the same keys as fr', (lang) => {
    expect(keys(lang)).toEqual(keys('fr'));
  });

  it.each(['en', 'ar'] as const)('%s uses the same {params} as fr', (lang) => {
    const diff = Object.entries(DICTIONARIES.fr)
      .filter(([k, v]) => JSON.stringify(params(v)) !== JSON.stringify(params(DICTIONARIES[lang][k] ?? '')))
      .map(([k]) => k);
    expect(diff).toEqual([]);
  });

  it('has no empty text and every plural has "other"', () => {
    for (const lang of LANGS)
      for (const [k, v] of Object.entries(DICTIONARIES[lang])) {
        if (typeof v === 'string') expect(v.trim(), `${lang} ${k}`).not.toBe('');
        else expect(v.other, `${lang} ${k}`).toBeTruthy();
      }
  });
});

describe('translate', () => {
  it('fills params and falls back to the key', () => {
    expect(translate('en', 'common.affected', { what: 'A045' })).toBe('Affected: A045');
    expect(translate('en', 'no.such.key')).toBe('no.such.key');
  });
});
