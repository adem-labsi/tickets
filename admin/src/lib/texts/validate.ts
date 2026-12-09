// Checks on a customer text while it is typed (data-model §7, research R10). They mirror the
// server's `checkTextValue` so the dashboard never accepts what the server refuses: length in
// UTF-16 code units (`string.length`), the same set of {placeholders} as the French default,
// and only the languages the default has (never Arabic for printed tickets).
import type { ValidationIssue } from '$lib/api/types';

export type Lang = 'fr' | 'en' | 'ar';
export const TEXT_LANGS: readonly Lang[] = ['fr', 'en', 'ar'];

/** A text override at one level: some languages, the others inherited. */
export type TextPartial = Partial<Record<Lang, string>>;

/** What the checks need of a catalog entry (`TextDefinition`). */
export interface TextRule {
  key: string;
  default: TextPartial;
  maxLength: number;
}

/** `{placeholders}` used in a text, each once, sorted (as the server compares them). */
export function placeholders(text: string): string[] {
  return [...new Set(text.match(/\{[a-zA-Z]+\}/g) ?? [])].sort();
}

/** Printed-ticket texts (`ticket.*`): French and English only. */
export const isTicketText = (key: string): boolean => key.startsWith('ticket.');

/** Languages a text can be written in: those of its default, never Arabic on a ticket. */
export function languagesOf(def: Pick<TextRule, 'key' | 'default'>): Lang[] {
  return TEXT_LANGS.filter((l) => typeof def.default[l] === 'string' && !(l === 'ar' && isTicketText(def.key)));
}

/** Issues of one language value (empty = valid). An empty value means "inherit": nothing to check. */
export function checkTextLang(def: TextRule, lang: Lang, value: string): ValidationIssue[] {
  const path = `${def.key}.${lang}`;
  if (value === '') return [];
  const out: ValidationIssue[] = [];
  const allowed = languagesOf(def);
  if (!allowed.includes(lang)) out.push({ path, code: 'language_not_allowed', message: `${path}: language not allowed`, params: { allowed } });
  if (value.length > def.maxLength) out.push({ path, code: 'too_long', message: `${path}: too long`, params: { maxLength: def.maxLength } });
  const want = placeholders(def.default.fr ?? '');
  if (placeholders(value).join(' ') !== want.join(' ')) {
    out.push({ path, code: 'placeholders_mismatch', message: `${path}: placeholders`, params: { expected: want } });
  }
  return out;
}

/** Issues of a whole override, by path `key.<lang>` (the server's paths). `null` (reset) is always valid. */
export function checkText(def: TextRule, value: TextPartial | null): Record<string, ValidationIssue[]> {
  const out: Record<string, ValidationIssue[]> = {};
  if (!value) return out;
  for (const [lang, text] of Object.entries(value) as [Lang, string][]) {
    const issues = checkTextLang(def, lang, text);
    if (issues.length) out[`${def.key}.${lang}`] = issues;
  }
  return out;
}
