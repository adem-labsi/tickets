// One row per customer text (data-model §7, research R10): the catalog entry, the overrides
// stored at bank and branch level, the unsaved edits of the level being edited, and from them
// the wording shown per language and the level it comes from. Pure functions: the texts page
// keeps the state.
import type { TextDefinition, TextOverride } from '$lib/api/types';
import { checkText, languagesOf, isTicketText, TEXT_LANGS, type Lang, type TextPartial } from './validate';

/** Level a text override is stored at. */
export type TextLevel = 'global' | 'branch';
/** Where a wording comes from: the catalog default, the bank or the branch. */
export type TextSource = TextLevel | 'default';
/** Where a text appears. Printed-ticket texts are `ticket`, whatever their audience. */
export type Screen = 'tv' | 'kiosk' | 'ticket' | 'counter' | 'dashboard' | 'server';
export const SCREENS: readonly Screen[] = ['tv', 'kiosk', 'ticket', 'counter', 'dashboard', 'server'];

/** key → override stored at one level. */
export type LevelTexts = Record<string, TextPartial>;

export interface StoredTexts {
  global: LevelTexts;
  branch?: LevelTexts;
}

/** Unsaved edits of one level: key → the whole new override, or null = remove it. */
export type TextEdits = Record<string, TextPartial | null>;

export interface TextRow {
  key: string;
  screens: Screen[];
  maxLength: number;
  default: TextPartial;
  /** Languages that can be written (never `ar` for `ticket.*`). */
  languages: Lang[];
  stored: { global?: TextPartial; branch?: TextPartial };
}

export interface Shown {
  value: string;
  source: TextSource;
}

export interface TextFilter {
  query: string;
  /** '' = every screen */
  screen: Screen | '';
  changedOnly: boolean;
}

/** Screens of a text, in a fixed order. */
export function screensOf(def: Pick<TextDefinition, 'key' | 'audience'>): Screen[] {
  if (isTicketText(def.key)) return ['ticket'];
  const out = new Set<Screen>(def.audience.map((a) => (a === 'display' ? 'tv' : a)));
  return SCREENS.filter((s) => out.has(s));
}

/** `GET /texts` `values` → key → override. */
export function levelTexts(values: readonly Pick<TextOverride, 'key' | 'value'>[]): LevelTexts {
  const out: LevelTexts = {};
  for (const v of values) out[v.key] = { ...v.value };
  return out;
}

export function buildRows(catalog: readonly TextDefinition[], stored: StoredTexts): TextRow[] {
  return catalog.map((def) => ({
    key: def.key,
    screens: screensOf(def),
    maxLength: def.maxLength,
    default: { ...def.default },
    languages: languagesOf(def),
    stored: {
      ...(stored.global[def.key] && { global: stored.global[def.key] }),
      ...(stored.branch?.[def.key] && { branch: stored.branch[def.key] }),
    },
  }));
}

/** Override of `row` at `level` after the edits (undefined = none). */
export function here(row: TextRow, level: TextLevel, edits: TextEdits): TextPartial | undefined {
  if (Object.prototype.hasOwnProperty.call(edits, row.key)) return edits[row.key] ?? undefined;
  return row.stored[level];
}

/** What the levels above `level` give for one language ("reset" shows this). */
export function above(row: TextRow, level: TextLevel, lang: Lang): Shown {
  if (level === 'branch' && row.stored.global?.[lang]) return { value: row.stored.global[lang]!, source: 'global' };
  return { value: row.default[lang] ?? '', source: 'default' };
}

/** The wording customers get for one language at this level, edits included, and its level. */
export function shown(row: TextRow, level: TextLevel, edits: TextEdits, lang: Lang): Shown {
  const v = here(row, level, edits)?.[lang];
  return v ? { value: v, source: level } : above(row, level, lang);
}

const sameText = (a: TextPartial | undefined, b: TextPartial | undefined): boolean =>
  TEXT_LANGS.every((l) => (a?.[l] ?? '') === (b?.[l] ?? ''));

const isEmpty = (p: TextPartial | undefined): boolean => !p || TEXT_LANGS.every((l) => !p[l]);

/** Edits with `next` as the override of `row` at `level`; going back to what is stored drops the edit. */
function withOverride(edits: TextEdits, row: TextRow, level: TextLevel, next: TextPartial | undefined): TextEdits {
  const out = { ...edits };
  const saved = row.stored[level];
  if (sameText(next, saved)) delete out[row.key];
  else out[row.key] = isEmpty(next) ? null : next!;
  return out;
}

/** Type one language. An empty value means "use the level above" for that language. */
export function setLang(edits: TextEdits, row: TextRow, level: TextLevel, lang: Lang, value: string): TextEdits {
  const next: TextPartial = { ...here(row, level, edits) };
  if (value === '') delete next[lang];
  else next[lang] = value;
  return withOverride(edits, row, level, next);
}

/** Reset one language: the level above applies again for it. */
export function resetLang(edits: TextEdits, row: TextRow, level: TextLevel, lang: Lang): TextEdits {
  return setLang(edits, row, level, lang, '');
}

/** Reset the whole text at this level. */
export function resetAll(edits: TextEdits, row: TextRow, level: TextLevel): TextEdits {
  return withOverride(edits, row, level, undefined);
}

/** Drop the unsaved edit of one text. */
export function revert(edits: TextEdits, key: string): TextEdits {
  const out = { ...edits };
  delete out[key];
  return out;
}

export const isEdited = (edits: TextEdits, key: string): boolean => Object.prototype.hasOwnProperty.call(edits, key);

/** Does the text differ from the default at this level (bank or branch wording), or is it being edited? */
export function isChanged(row: TextRow, level: TextLevel, edits: TextEdits): boolean {
  return isEdited(edits, row.key) || row.languages.some((l) => shown(row, level, edits, l).source !== 'default');
}

const fold = (s: string): string => s.toLocaleLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

/** Search over the key and every language of the default and of the current wording. */
export function matches(row: TextRow, query: string, level: TextLevel, edits: TextEdits): boolean {
  const q = fold(query.trim());
  if (!q) return true;
  const hay = [row.key, ...TEXT_LANGS.flatMap((l) => [row.default[l] ?? '', shown(row, level, edits, l).value])];
  return hay.some((h) => fold(h).includes(q));
}

export function filterRows(rows: readonly TextRow[], filter: TextFilter, level: TextLevel, edits: TextEdits): TextRow[] {
  return rows.filter(
    (r) =>
      (!filter.screen || r.screens.includes(filter.screen)) &&
      (!filter.changedOnly || isChanged(r, level, edits)) &&
      matches(r, filter.query, level, edits),
  );
}

/** Issues of every edit, by path `key.<lang>`. */
export function editIssues(rows: readonly TextRow[], edits: TextEdits): Record<string, ReturnType<typeof checkText>[string]> {
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const out: ReturnType<typeof checkText> = {};
  for (const [key, value] of Object.entries(edits)) {
    const row = byKey.get(key);
    if (row) Object.assign(out, checkText(row, value));
  }
  return out;
}
