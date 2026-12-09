// Client checks of setting values by type (data-model §5), run as the user types and before
// saving. The server checks the same rules (PATCH /settings) and names its error paths the same
// way (CR-1): `<key>`, `<key>.fr`, `<key>.<day>.<range>`, `<key>.<index>.date`, so its answers
// land on the same fields.
import type { asset, i18n_text, setting_definition } from '$lib/api/types';
import { issue_message, type message } from '$lib/i18n/errors';
import { unknown_tokens } from '$lib/preview/ticket';
import type { field_errors_t } from '$lib/setup/validate';

export type { field_errors_t };

export interface time_range {
  from: string;
  to: string;
}
/** Opening hours per weekday, "0" = Sunday … "6" = Saturday (models.schema.json weekly_hours). */
export type weekly_hours = Record<string, time_range[]>;
export interface holiday {
  date: string;
  label?: i18n_text;
}

export const DAYS = ['0', '1', '2', '3', '4', '5', '6'] as const;
export const MAX_RANGES_PER_DAY = 4;
export const COLOR = /^#[0-9A-Fa-f]{6}$/;
export const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

type def = Pick<setting_definition, 'key' | 'type' | 'min' | 'max' | 'options' | 'variables' | 'asset_kinds' | 'asset_language'>;

export interface validate_context {
  /** The bank's assets; without them, asset ids are not checked here (the server still does). */
  assets?: readonly Pick<asset, 'id' | 'kind' | 'language'>[];
}

const issue = (code: string, params?: Record<string, unknown>): message => issue_message({ code: code as never, params });
const is_object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function check_variables(e: field_errors_t, def: def, path: string, text: string): void {
  const unknown = unknown_tokens(text, def.variables);
  if (unknown.length) e[path] = issue('unknown_variable', { unknown: unknown.map((u) => `{${u}}`), allowed: def.variables!.map((v) => `{${v}}`) });
}

/** Is `s` a real calendar date written YYYY-MM-DD? */
export function is_date(s: unknown): boolean {
  if (typeof s !== 'string') return false;
  const m = DATE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

function check_i18n(e: field_errors_t, def: def, path: string, value: unknown): void {
  if (!is_object(value) || typeof value.fr !== 'string') {
    e[path] = issue('invalid_type', { expected: 'object' });
    return;
  }
  const blank = (s: unknown) => typeof s !== 'string' || !s.trim();
  // French is what the other languages fall back to: no text in other languages without it.
  if (blank(value.fr) && (!blank(value.en) || !blank(value.ar))) e[`${path}.fr`] = issue('required');
  for (const lang of ['fr', 'en', 'ar'] as const) {
    if (typeof value[lang] === 'string') check_variables(e, def, `${path}.${lang}`, value[lang] as string);
  }
}

function check_weekly_hours(e: field_errors_t, path: string, value: unknown): void {
  if (!is_object(value)) {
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
      const from = is_object(r) ? r.from : undefined;
      const to = is_object(r) ? r.to : undefined;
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

function check_holidays(e: field_errors_t, def: def, path: string, value: unknown): void {
  if (!Array.isArray(value)) {
    e[path] = issue('invalid_type', { expected: 'array' });
    return;
  }
  const seen = new Set<string>();
  value.forEach((h: unknown, i: number) => {
    const at = `${path}.${i}`;
    const date = is_object(h) ? h.date : undefined;
    if (!is_date(date)) e[`${at}.date`] = issue('invalid_format', { format: 'date' });
    else if (seen.has(date as string)) e[`${at}.date`] = issue('duplicate_item');
    else seen.add(date as string);
    if (is_object(h) && h.label !== undefined) check_i18n(e, def, `${at}.label`, h.label);
  });
}

function check_asset(e: field_errors_t, def: def, path: string, value: unknown, ctx: validate_context): void {
  if (value === null) return;
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    e[path] = issue('invalid_type', { expected: 'integer' });
    return;
  }
  if (!ctx.assets) return;
  const a = ctx.assets.find((x) => x.id === value);
  if (!a) e[path] = issue('asset_not_found');
  else if (def.asset_kinds && !def.asset_kinds.includes(a.kind)) e[path] = issue('asset_kind', { allowed: def.asset_kinds });
  else if (def.asset_language && a.language !== def.asset_language) e[path] = issue('asset_language', { expected: def.asset_language });
}

/**
 * Errors of one value of one setting, `path → message`. `null` ("use the level above") is
 * always valid. A number field left empty holds `''` and is reported as required.
 */
export function validate_setting(def: def, value: unknown, ctx: validate_context = {}): field_errors_t {
  const e: field_errors_t = {};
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
      else check_variables(e, def, path, value);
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
      check_i18n(e, def, path, value);
      break;
    case 'color':
      if (typeof value !== 'string' || !COLOR.test(value)) e[path] = issue('invalid_format', { format: '#RRGGBB' });
      break;
    case 'time':
      if (typeof value !== 'string' || !TIME.test(value)) e[path] = issue('invalid_format', { format: 'HH:MM' });
      break;
    case 'weeklyHours':
      check_weekly_hours(e, path, value);
      break;
    case 'holidays':
      check_holidays(e, def, path, value);
      break;
    case 'asset':
      check_asset(e, def, path, value, ctx);
      break;
    default:
      e[path] = issue('invalid_value');
  }
  return e;
}

/** Errors of every edit (key → value), merged. Keys with no definition are left to the server. */
export function validate_edits(defs: readonly def[], edits: Readonly<Record<string, unknown>>, ctx: validate_context = {}): field_errors_t {
  const by_key = new Map(defs.map((d) => [d.key, d]));
  const out: field_errors_t = {};
  for (const [key, value] of Object.entries(edits)) {
    const def = by_key.get(key);
    if (def) Object.assign(out, validate_setting(def, value, ctx));
  }
  return out;
}

/** Errors that belong to one setting (its key or any path under it). */
export function errors_of(errors: field_errors_t, key: string): field_errors_t {
  const out: field_errors_t = {};
  for (const [path, m] of Object.entries(errors)) if (path === key || path.startsWith(key + '.')) out[path] = m;
  return out;
}

/** Errors without those of one setting. */
export function without_errors_of(errors: field_errors_t, key: string): field_errors_t {
  const out: field_errors_t = {};
  for (const [path, m] of Object.entries(errors)) if (!(path === key || path.startsWith(key + '.'))) out[path] = m;
  return out;
}
