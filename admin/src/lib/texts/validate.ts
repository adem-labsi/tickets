// Checks on a customer text while it is typed (data-model §7, research R10). They mirror the
// server's `checkTextValue` so the dashboard never accepts what the server refuses: length in
// UTF-16 code units (`string.length`), the same set of {placeholders} as the French default,
// and only the languages the default has (never Arabic for printed tickets).
import type { validation_issue } from '$lib/api/types';

export type lang = 'fr' | 'en' | 'ar';
export const TEXT_LANGS: readonly lang[] = ['fr', 'en', 'ar'];

/** A text override at one level: some languages, the others inherited. */
export type text_partial = Partial<Record<lang, string>>;

/** What the checks need of a catalog entry (`text_definition`). */
export interface text_rule {
  key: string;
  default: text_partial;
  max_length: number;
}

/** `{placeholders}` used in a text, each once, sorted (as the server compares them). */
export function placeholders(text: string): string[] {
  return [...new Set(text.match(/\{[a-zA-Z]+\}/g) ?? [])].sort();
}

/** Printed-ticket texts (`ticket.*`): French and English only. */
export const is_ticket_text = (key: string): boolean => key.startsWith('ticket.');

/** Languages a text can be written in: those of its default, never Arabic on a ticket. */
export function languages_of(def: Pick<text_rule, 'key' | 'default'>): lang[] {
  return TEXT_LANGS.filter((l) => typeof def.default[l] === 'string' && !(l === 'ar' && is_ticket_text(def.key)));
}

/** Issues of one language value (empty = valid). An empty value means "inherit": nothing to check. */
export function check_text_lang(def: text_rule, lang: lang, value: string): validation_issue[] {
  const path = `${def.key}.${lang}`;
  if (value === '') return [];
  const out: validation_issue[] = [];
  const allowed = languages_of(def);
  if (!allowed.includes(lang)) out.push({ path, code: 'language_not_allowed', message: `${path}: language not allowed`, params: { allowed } });
  if (value.length > def.max_length) out.push({ path, code: 'too_long', message: `${path}: too long`, params: { max_length: def.max_length } });
  const want = placeholders(def.default.fr ?? '');
  if (placeholders(value).join(' ') !== want.join(' ')) {
    out.push({ path, code: 'placeholders_mismatch', message: `${path}: placeholders`, params: { expected: want } });
  }
  return out;
}

/** Issues of a whole override, by path `key.<lang>` (the server's paths). `null` (reset) is always valid. */
export function check_text(def: text_rule, value: text_partial | null): Record<string, validation_issue[]> {
  const out: Record<string, validation_issue[]> = {};
  if (!value) return out;
  for (const [lang, text] of Object.entries(value) as [lang, string][]) {
    const issues = check_text_lang(def, lang, text);
    if (issues.length) out[`${def.key}.${lang}`] = issues;
  }
  return out;
}
