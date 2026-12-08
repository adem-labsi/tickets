// Client checks of setting values by type (data-model §5), run as the user types and before
// saving. The server checks the same rules (PATCH /settings) and names its error paths the same
// way (CR-1): `<key>`, `<key>.fr`, `<key>.<day>.<range>`, `<key>.<index>.date`, so its answers
// land on the same fields.
import type { Asset, I18nText, SettingDefinition } from '$lib/api/types';
import { issueMessage, type Message } from '$lib/i18n/errors';
import type { FieldErrors } from '$lib/setup/validate';

export type { FieldErrors };

export interface TimeRange {
  from: string;
  to: string;
}
/** Opening hours per weekday, "0" = Sunday … "6" = Saturday (models.schema.json WeeklyHours). */
export type WeeklyHours = Record<string, TimeRange[]>;
export interface Holiday {
  date: string;
  label?: I18nText;
}

export const DAYS = ['0', '1', '2', '3', '4', '5', '6'] as const;
export const MAX_RANGES_PER_DAY = 4;
export const COLOR = /^#[0-9A-Fa-f]{6}$/;
export const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

type Def = Pick<SettingDefinition, 'key' | 'type' | 'min' | 'max' | 'options' | 'variables' | 'assetKinds' | 'assetLanguage'>;

export interface ValidateContext {
  /** The bank's assets; without them, asset ids are not checked here (the server still does). */
  assets?: readonly Pick<Asset, 'id' | 'kind' | 'language'>[];
}

const issue = (code: string, params?: Record<string, unknown>): Message => issueMessage({ code: code as never, params });
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** `{name}` tokens of a text that the setting does not offer. */
function unknownVariables(def: Def, text: string): string[] {
  if (!def.variables) return [];
  const used = [...text.matchAll(/\{([a-zA-Z]+)\}/g)].map((m) => m[1] ?? '');
  return [...new Set(used.filter((v) => !def.variables!.includes(v)))];
}

function checkVariables(e: FieldErrors, def: Def, path: string, text: string): void {
  const unknown = unknownVariables(def, text);
  if (unknown.length) e[path] = issue('unknown_variable', { unknown: unknown.map((u) => `{${u}}`), allowed: def.variables!.map((v) => `{${v}}`) });
}

/** Is `s` a real calendar date written YYYY-MM-DD? */
export function isDate(s: unknown): boolean {
  if (typeof s !== 'string') return false;
  const m = DATE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

function checkI18n(e: FieldErrors, def: Def, path: string, value: unknown): void {
  if (!isObject(value) || typeof value.fr !== 'string') {
    e[path] = issue('invalid_type', { expected: 'object' });
    return;
  }
  const blank = (s: unknown) => typeof s !== 'string' || !s.trim();
  // French is what the other languages fall back to: no text in other languages without it.
  if (blank(value.fr) && (!blank(value.en) || !blank(value.ar))) e[`${path}.fr`] = issue('required');
  for (const lang of ['fr', 'en', 'ar'] as const) {
    if (typeof value[lang] === 'string') checkVariables(e, def, `${path}.${lang}`, value[lang] as string);
  }
}

function checkWeeklyHours(e: FieldErrors, path: string, value: unknown): void {
  if (!isObject(value)) {
    e[path] = issue('invalid_type', { expected: 'object' });
    return;
  }
  for (const day of DAYS) {
    const ranges = value[day];
    if (!Array.isArray(ranges)) {
      e[`${path}.${day}`] = issue('required');
      continue;
    }
    if (ranges.length > MAX_RANGES_PER_DAY) e[`${path}.${day}`] = issue('too_long', { maxItems: MAX_RANGES_PER_DAY });
    const ok: { from: string; to: string; i: number }[] = [];
    ranges.forEach((r: unknown, i: number) => {
      const at = `${path}.${day}.${i}`;
      const from = isObject(r) ? r.from : undefined;
      const to = isObject(r) ? r.to : undefined;
      let bad = false;
      if (typeof from !== 'string' || !TIME.test(from)) (e[`${at}.from`] = issue('invalid_format', { format: 'HH:MM' })), (bad = true);
      if (typeof to !== 'string' || !TIME.test(to)) (e[`${at}.to`] = issue('invalid_format', { format: 'HH:MM' })), (bad = true);
      if (bad) return;
      if ((from as string) >= (to as string)) e[at] = issue('range_order');
      else ok.push({ from: from as string, to: to as string, i });
    });
    ok.sort((a, b) => a.from.localeCompare(b.from));
    ok.forEach((r, n) => {
      const prev = ok[n - 1];
      if (prev && r.from < prev.to) e[`${path}.${day}.${r.i}`] = issue('range_overlap');
    });
  }
}

function checkHolidays(e: FieldErrors, def: Def, path: string, value: unknown): void {
  if (!Array.isArray(value)) {
    e[path] = issue('invalid_type', { expected: 'array' });
    return;
  }
  const seen = new Set<string>();
  value.forEach((h: unknown, i: number) => {
    const at = `${path}.${i}`;
    const date = isObject(h) ? h.date : undefined;
    if (!isDate(date)) e[`${at}.date`] = issue('invalid_format', { format: 'date' });
    else if (seen.has(date as string)) e[`${at}.date`] = issue('duplicate_item');
    else seen.add(date as string);
    if (isObject(h) && h.label !== undefined) checkI18n(e, def, `${at}.label`, h.label);
  });
}

function checkAsset(e: FieldErrors, def: Def, path: string, value: unknown, ctx: ValidateContext): void {
  if (value === null) return;
  if (typeof value !== 'string' || !value) {
    e[path] = issue('invalid_type', { expected: 'string' });
    return;
  }
  if (!ctx.assets) return;
  const a = ctx.assets.find((x) => x.id === value);
  if (!a) e[path] = issue('asset_not_found');
  else if (def.assetKinds && !def.assetKinds.includes(a.kind)) e[path] = issue('asset_kind', { allowed: def.assetKinds });
  else if (def.assetLanguage && a.language !== def.assetLanguage) e[path] = issue('asset_language', { expected: def.assetLanguage });
}

/**
 * Errors of one value of one setting, `path → message`. `null` ("use the level above") is
 * always valid. A number field left empty holds `''` and is reported as required.
 */
export function validateSetting(def: Def, value: unknown, ctx: ValidateContext = {}): FieldErrors {
  const e: FieldErrors = {};
  const path = def.key;
  if (value === null) return e;
  switch (def.type) {
    case 'boolean':
      if (typeof value !== 'boolean') e[path] = issue('invalid_type', { expected: 'boolean' });
      break;
    case 'integer':
    case 'number': {
      if (value === '' || value === undefined) e[path] = issue('required');
      else if (typeof value !== 'number' || !Number.isFinite(value)) e[path] = issue('invalid_type', { expected: def.type });
      else if (def.type === 'integer' && !Number.isInteger(value)) e[path] = issue('invalid_type', { expected: 'integer' });
      else if ((def.min !== undefined && value < def.min) || (def.max !== undefined && value > def.max)) {
        e[path] = issue('out_of_range', { ...(def.min !== undefined && { min: def.min }), ...(def.max !== undefined && { max: def.max }) });
      }
      break;
    }
    case 'string':
      if (typeof value !== 'string') e[path] = issue('invalid_type', { expected: 'string' });
      else checkVariables(e, def, path, value);
      break;
    case 'enum': {
      const allowed = (def.options ?? []).map((o) => o.value);
      if (!allowed.includes(value as string)) e[path] = issue('not_in_options', { allowed });
      break;
    }
    case 'enumList': {
      const allowed = (def.options ?? []).map((o) => o.value);
      if (!Array.isArray(value)) e[path] = issue('invalid_type', { expected: 'array' });
      else if (value.length === 0) e[path] = issue('required');
      else if (new Set(value).size !== value.length) e[path] = issue('duplicate_item');
      else if (!value.every((v) => allowed.includes(v))) e[path] = issue('not_in_options', { allowed });
      break;
    }
    case 'i18nText':
      checkI18n(e, def, path, value);
      break;
    case 'color':
      if (typeof value !== 'string' || !COLOR.test(value)) e[path] = issue('invalid_format', { format: '#RRGGBB' });
      break;
    case 'time':
      if (typeof value !== 'string' || !TIME.test(value)) e[path] = issue('invalid_format', { format: 'HH:MM' });
      break;
    case 'weeklyHours':
      checkWeeklyHours(e, path, value);
      break;
    case 'holidays':
      checkHolidays(e, def, path, value);
      break;
    case 'asset':
      checkAsset(e, def, path, value, ctx);
      break;
    default:
      e[path] = issue('invalid_value');
  }
  return e;
}

/** Errors of every edit (key → value), merged. Keys with no definition are left to the server. */
export function validateEdits(defs: readonly Def[], edits: Readonly<Record<string, unknown>>, ctx: ValidateContext = {}): FieldErrors {
  const byKey = new Map(defs.map((d) => [d.key, d]));
  const out: FieldErrors = {};
  for (const [key, value] of Object.entries(edits)) {
    const def = byKey.get(key);
    if (def) Object.assign(out, validateSetting(def, value, ctx));
  }
  return out;
}

/** Errors that belong to one setting (its key or any path under it). */
export function errorsOf(errors: FieldErrors, key: string): FieldErrors {
  const out: FieldErrors = {};
  for (const [path, m] of Object.entries(errors)) if (path === key || path.startsWith(key + '.')) out[path] = m;
  return out;
}

/** Errors without those of one setting. */
export function withoutErrorsOf(errors: FieldErrors, key: string): FieldErrors {
  const out: FieldErrors = {};
  for (const [path, m] of Object.entries(errors)) if (!(path === key || path.startsWith(key + '.'))) out[path] = m;
  return out;
}
