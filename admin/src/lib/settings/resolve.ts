// Where a setting's value comes from (data-model §5, research R8). The server resolves
// service → branch → global → default; the dashboard does the same from the stored values of
// each level, so it can say which level a value comes from and what "use the level above"
// would give.
import type { setting_definition, setting_scope, setting_value } from '$lib/api/types';

export type scope_t = setting_scope;
export type source = scope_t | 'default';

/** key → value stored at one level (only keys set at that level). */
export type level_values = Record<string, unknown>;

/** Stored values of the level being edited and of the levels above it. */
export interface stored {
  global: level_values;
  branch?: level_values;
  service?: level_values;
}

export const SCOPES: readonly scope_t[] = ['global', 'branch', 'service'];

/** `GET /settings` `values` → key → value. */
export function level_values(values: readonly Pick<setting_value, 'key' | 'value'>[]): level_values {
  const out: level_values = {};
  for (const v of values) out[v.key] = v.value;
  return out;
}

/** Levels read for a value at `scope`, nearest first: service → branch → global. */
export function chain(scope: scope_t): scope_t[] {
  return SCOPES.slice(0, SCOPES.indexOf(scope) + 1).reverse();
}

/** The level right above `scope` (null at bank level, where "above" is the default). */
export function parent_scope(scope: scope_t): scope_t | null {
  const i = SCOPES.indexOf(scope);
  return i > 0 ? (SCOPES[i - 1] ?? null) : null;
}

export interface resolved {
  value: unknown;
  source: source;
}

function resolve_from(def: Pick<setting_definition, 'key' | 'scopes' | 'default'>, levels: scope_t[], stored: stored): resolved {
  for (const level of levels) {
    if (!def.scopes.includes(level)) continue;
    const values = stored[level];
    if (values && Object.prototype.hasOwnProperty.call(values, def.key)) return { value: values[def.key], source: level };
  }
  return { value: def.default, source: 'default' };
}

/** Value at `scope` and the level it comes from (levels the setting does not have are skipped). */
export function resolve(def: Pick<setting_definition, 'key' | 'scopes' | 'default'>, scope: scope_t, stored: stored): resolved {
  return resolve_from(def, chain(scope), stored);
}

/** Value the levels above `scope` give: what "use the level above" (`null`) leads to. */
export function inherited(def: Pick<setting_definition, 'key' | 'scopes' | 'default'>, scope: scope_t, stored: stored): resolved {
  return resolve_from(def, chain(scope).slice(1), stored);
}

/** Is a value stored for this key at exactly this level? */
export function is_set_at(def: Pick<setting_definition, 'key'>, scope: scope_t, stored: stored): boolean {
  const values = stored[scope];
  return !!values && Object.prototype.hasOwnProperty.call(values, def.key);
}

/** Structural equality of JSON values (setting values are JSON). */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
