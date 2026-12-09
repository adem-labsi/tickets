// Interface language (research R6): three flat dictionaries, `t(key, params)` with plurals.
// Choice order: what the user picked on this browser, then the bank's `ui.default_language`,
// then the browser language, then French.
import fr from './fr.json';
import en from './en.json';
import ar from './ar.json';
import type { i18n_text } from '$lib/api/types';

export type ui_lang = 'fr' | 'en' | 'ar';
export const LANGS: readonly ui_lang[] = ['fr', 'en', 'ar'];
export type params = Record<string, string | number>;

/** A string, or plural forms chosen with `Intl.PluralRules` on `params.count`. */
export type entry = string | Partial<Record<Intl.LDMLPluralRule, string>>;
export type dictionary = Record<string, entry>;

export const DICTIONARIES: Record<ui_lang, dictionary> = { fr, en, ar };
export const STORAGE_KEY = 'bq.admin.language';

export const is_ui_lang = (x: unknown): x is ui_lang => x === 'fr' || x === 'en' || x === 'ar';
export const dir_of = (lang: ui_lang): 'rtl' | 'ltr' => (lang === 'ar' ? 'rtl' : 'ltr');

const plurals = new Map<ui_lang, Intl.PluralRules>();

/** Pure lookup, used by `t` and by tests. Missing keys fall back to French, then to the key. */
export function translate(lang: ui_lang, key: string, params?: params): string {
  const entry = DICTIONARIES[lang][key] ?? DICTIONARIES.fr[key];
  if (entry === undefined) return key;
  let text: string;
  if (typeof entry === 'string') text = entry;
  else {
    let rules = plurals.get(lang);
    if (!rules) plurals.set(lang, (rules = new Intl.PluralRules(lang)));
    const n = Number(params?.count ?? 0);
    text = entry[rules.select(n)] ?? entry.other ?? '';
  }
  return params ? text.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m)) : text;
}

class i18n_state {
  lang = $state<ui_lang>('fr');
}

export const i18n = new i18n_state();

/** Translate in the current interface language (reactive in components). */
export function t(key: string, params?: params): string {
  return translate(i18n.lang, key, params);
}

/** A server text in the interface language, French when that language is missing. */
export function localized(text: i18n_text | null | undefined, lang: ui_lang = i18n.lang): string {
  if (!text) return '';
  return (text as Partial<Record<ui_lang, string>>)[lang] || text.fr;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function stored_language(): ui_lang | null {
  const v = storage()?.getItem(STORAGE_KEY);
  return is_ui_lang(v) ? v : null;
}

function browser_language(): ui_lang | null {
  if (typeof navigator === 'undefined') return null;
  for (const l of navigator.languages ?? [navigator.language]) {
    const base = l?.slice(0, 2).toLowerCase();
    if (is_ui_lang(base)) return base;
  }
  return null;
}

/** Apply a language to the page. `persist` = the user chose it (kept on this browser). */
export function set_language(lang: ui_lang, { persist = true }: { persist?: boolean } = {}): void {
  i18n.lang = lang;
  if (persist) storage()?.setItem(STORAGE_KEY, lang);
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang;
    document.documentElement.dir = dir_of(lang);
  }
}

/** At start-up, before anyone signs in. */
export function init_language(): void {
  set_language(stored_language() ?? browser_language() ?? 'fr', { persist: false });
}

/** After sign-in: the bank's default applies unless this browser has a choice (T025). */
export function apply_default_language(bank_default: unknown): void {
  if (stored_language() === null && is_ui_lang(bank_default)) set_language(bank_default, { persist: false });
}
