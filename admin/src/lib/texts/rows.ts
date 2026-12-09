// One row per customer text (data-model §7, research R10): the catalog entry, the overrides
// stored at bank and branch level, the unsaved edits of the level being edited, and from them
// the wording shown per language and the level it comes from. Pure functions: the texts page
// keeps the state.
import type { text_definition, text_override } from '$lib/api/types';
import { check_text, languages_of, is_ticket_text, TEXT_LANGS, type lang, type text_partial } from './validate';

/** Level a text override is stored at. */
export type text_level = 'global' | 'branch';
/** Where a wording comes from: the catalog default, the bank or the branch. */
export type text_source = text_level | 'default';
/** Where a text appears. Printed-ticket texts are `ticket`, whatever their audience. */
export type screen_t = 'tv' | 'kiosk' | 'ticket' | 'counter' | 'dashboard' | 'server';
export const SCREENS: readonly screen_t[] = ['tv', 'kiosk', 'ticket', 'counter', 'dashboard', 'server'];

/** key → override stored at one level. */
export type level_texts = Record<string, text_partial>;

export interface stored_texts {
  global: level_texts;
  branch?: level_texts;
}

/** Unsaved edits of one level: key → the whole new override, or null = remove it. */
export type text_edits = Record<string, text_partial | null>;

export interface text_row {
  key: string;
  screens: screen_t[];
  max_length: number;
  default: text_partial;
  /** Languages that can be written (never `ar` for `ticket.*`). */
  languages: lang[];
  stored: { global?: text_partial; branch?: text_partial };
}

export interface shown {
  value: string;
  source: text_source;
}

export interface text_filter {
  query: string;
  /** '' = every screen */
  screen: screen_t | '';
  changed_only: boolean;
}

/** Screens of a text, in a fixed order. */
export function screens_of(def: Pick<text_definition, 'key' | 'audience'>): screen_t[] {
  if (is_ticket_text(def.key)) return ['ticket'];
  const out = new Set<screen_t>(def.audience.map((a) => (a === 'display' ? 'tv' : a)));
  return SCREENS.filter((s) => out.has(s));
}

/** `GET /texts` `values` → key → override. */
export function level_texts(values: readonly Pick<text_override, 'key' | 'value'>[]): level_texts {
  const out: level_texts = {};
  for (const v of values) out[v.key] = { ...v.value };
  return out;
}

export function build_rows(catalog: readonly text_definition[], stored: stored_texts): text_row[] {
  return catalog.map((def) => ({
    key: def.key,
    screens: screens_of(def),
    max_length: def.max_length,
    default: { ...def.default },
    languages: languages_of(def),
    stored: {
      ...(stored.global[def.key] && { global: stored.global[def.key] }),
      ...(stored.branch?.[def.key] && { branch: stored.branch[def.key] }),
    },
  }));
}

/** Override of `row` at `level` after the edits (undefined = none). */
export function here(row: text_row, level: text_level, edits: text_edits): text_partial | undefined {
  if (Object.prototype.hasOwnProperty.call(edits, row.key)) return edits[row.key] ?? undefined;
  return row.stored[level];
}

/** What the levels above `level` give for one language ("reset" shows this). */
export function above(row: text_row, level: text_level, lang: lang): shown {
  if (level === 'branch' && row.stored.global?.[lang]) return { value: row.stored.global[lang]!, source: 'global' };
  return { value: row.default[lang] ?? '', source: 'default' };
}

/** The wording customers get for one language at this level, edits included, and its level. */
export function shown(row: text_row, level: text_level, edits: text_edits, lang: lang): shown {
  const v = here(row, level, edits)?.[lang];
  return v ? { value: v, source: level } : above(row, level, lang);
}

const same_text = (a: text_partial | undefined, b: text_partial | undefined): boolean =>
  TEXT_LANGS.every((l) => (a?.[l] ?? '') === (b?.[l] ?? ''));

const is_empty = (p: text_partial | undefined): boolean => !p || TEXT_LANGS.every((l) => !p[l]);

/** Edits with `next` as the override of `row` at `level`; going back to what is stored drops the edit. */
function with_override(edits: text_edits, row: text_row, level: text_level, next: text_partial | undefined): text_edits {
  const out = { ...edits };
  const saved = row.stored[level];
  if (same_text(next, saved)) delete out[row.key];
  else out[row.key] = is_empty(next) ? null : next!;
  return out;
}

/** Type one language. An empty value means "use the level above" for that language. */
export function set_lang(edits: text_edits, row: text_row, level: text_level, lang: lang, value: string): text_edits {
  const next: text_partial = { ...here(row, level, edits) };
  if (value === '') delete next[lang];
  else next[lang] = value;
  return with_override(edits, row, level, next);
}

/** Reset one language: the level above applies again for it. */
export function reset_lang(edits: text_edits, row: text_row, level: text_level, lang: lang): text_edits {
  return set_lang(edits, row, level, lang, '');
}

/** Reset the whole text at this level. */
export function reset_all(edits: text_edits, row: text_row, level: text_level): text_edits {
  return with_override(edits, row, level, undefined);
}

/** Drop the unsaved edit of one text. */
export function revert(edits: text_edits, key: string): text_edits {
  const out = { ...edits };
  delete out[key];
  return out;
}

export const is_edited = (edits: text_edits, key: string): boolean => Object.prototype.hasOwnProperty.call(edits, key);

/** Does the text differ from the default at this level (bank or branch wording), or is it being edited? */
export function is_changed(row: text_row, level: text_level, edits: text_edits): boolean {
  return is_edited(edits, row.key) || row.languages.some((l) => shown(row, level, edits, l).source !== 'default');
}

const fold = (s: string): string => s.toLocaleLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

/** Search over the key and every language of the default and of the current wording. */
export function matches(row: text_row, query: string, level: text_level, edits: text_edits): boolean {
  const q = fold(query.trim());
  if (!q) return true;
  const hay = [row.key, ...TEXT_LANGS.flatMap((l) => [row.default[l] ?? '', shown(row, level, edits, l).value])];
  return hay.some((h) => fold(h).includes(q));
}

export function filter_rows(rows: readonly text_row[], filter: text_filter, level: text_level, edits: text_edits): text_row[] {
  return rows.filter(
    (r) =>
      (!filter.screen || r.screens.includes(filter.screen)) &&
      (!filter.changed_only || is_changed(r, level, edits)) &&
      matches(r, filter.query, level, edits),
  );
}

/** Issues of every edit, by path `key.<lang>`. */
export function edit_issues(rows: readonly text_row[], edits: text_edits): Record<string, ReturnType<typeof check_text>[string]> {
  const by_key = new Map(rows.map((r) => [r.key, r]));
  const out: ReturnType<typeof check_text> = {};
  for (const [key, value] of Object.entries(edits)) {
    const row = by_key.get(key);
    if (row) Object.assign(out, check_text(row, value));
  }
  return out;
}
