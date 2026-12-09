// Interface language (research R6): three flat dictionaries, `t(key, params)` with plurals.
// Choice order: what the user picked on this browser, then the bank's `ui.defaultLanguage`,
// then the browser language, then French.
import fr from './fr.json';
import en from './en.json';
import ar from './ar.json';
import type { I18nText } from '$lib/api/types';

export type UiLang = 'fr' | 'en' | 'ar';
export const LANGS: readonly UiLang[] = ['fr', 'en', 'ar'];
export type Params = Record<string, string | number>;

/** A string, or plural forms chosen with `Intl.PluralRules` on `params.count`. */
export type Entry = string | Partial<Record<Intl.LDMLPluralRule, string>>;
export type Dictionary = Record<string, Entry>;

export const DICTIONARIES: Record<UiLang, Dictionary> = { fr, en, ar };
export const STORAGE_KEY = 'bq.admin.language';

export const isUiLang = (x: unknown): x is UiLang => x === 'fr' || x === 'en' || x === 'ar';
export const dirOf = (lang: UiLang): 'rtl' | 'ltr' => (lang === 'ar' ? 'rtl' : 'ltr');

const plurals = new Map<UiLang, Intl.PluralRules>();

/** Pure lookup, used by `t` and by tests. Missing keys fall back to French, then to the key. */
export function translate(lang: UiLang, key: string, params?: Params): string {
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

class I18nState {
  lang = $state<UiLang>('fr');
}

export const i18n = new I18nState();

/** Translate in the current interface language (reactive in components). */
export function t(key: string, params?: Params): string {
  return translate(i18n.lang, key, params);
}

/** A server text in the interface language, French when that language is missing. */
export function localized(text: I18nText | null | undefined, lang: UiLang = i18n.lang): string {
  if (!text) return '';
  return (text as Partial<Record<UiLang, string>>)[lang] || text.fr;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function storedLanguage(): UiLang | null {
  const v = storage()?.getItem(STORAGE_KEY);
  return isUiLang(v) ? v : null;
}

function browserLanguage(): UiLang | null {
  if (typeof navigator === 'undefined') return null;
  for (const l of navigator.languages ?? [navigator.language]) {
    const base = l?.slice(0, 2).toLowerCase();
    if (isUiLang(base)) return base;
  }
  return null;
}

/** Apply a language to the page. `persist` = the user chose it (kept on this browser). */
export function setLanguage(lang: UiLang, { persist = true }: { persist?: boolean } = {}): void {
  i18n.lang = lang;
  if (persist) storage()?.setItem(STORAGE_KEY, lang);
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang;
    document.documentElement.dir = dirOf(lang);
  }
}

/** At start-up, before anyone signs in. */
export function initLanguage(): void {
  setLanguage(storedLanguage() ?? browserLanguage() ?? 'fr', { persist: false });
}

/** After sign-in: the bank's default applies unless this browser has a choice (T025). */
export function applyDefaultLanguage(bankDefault: unknown): void {
  if (storedLanguage() === null && isUiLang(bankDefault)) setLanguage(bankDefault, { persist: false });
}
