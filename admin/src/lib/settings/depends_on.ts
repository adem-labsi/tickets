// Which settings a form shows (data-model §5, research R8): never the deprecated aliases
// (`replaced_by`), only those settable at the level being edited, and a setting with
// `depends_on` only while the setting it depends on has one of the listed values, unsaved edits
// first, then the effective value.
import type { setting_definition } from '$lib/api/types';
import { same, type scope_t } from './resolve';

type def = Pick<setting_definition, 'key' | 'scopes' | 'replaced_by' | 'depends_on'>;

/** Definitions a dashboard may show at all (deprecated aliases removed). */
export function shown_definitions<D extends Pick<setting_definition, 'replaced_by'>>(defs: readonly D[]): D[] {
  return defs.filter((d) => !d.replaced_by);
}

/** Does the `depends_on` condition of `def` hold for this value of the setting it depends on? */
export function condition_holds(def: Pick<setting_definition, 'depends_on'>, value: unknown): boolean {
  if (!def.depends_on) return true;
  return def.depends_on.values.some((v) => same(v, value));
}

/**
 * Is `def` shown at `scope`? `value(key)` gives the current value of any setting (edits, then
 * effective). A setting whose condition depends on a hidden setting is hidden too.
 */
export function is_visible(def: def, scope: scope_t, value: (key: string) => unknown, by_key: ReadonlyMap<string, def> = new Map()): boolean {
  if (def.replaced_by || !def.scopes.includes(scope)) return false;
  return condition_met(def, value, by_key, new Set([def.key]));
}

function condition_met(def: def, value: (key: string) => unknown, by_key: ReadonlyMap<string, def>, seen: Set<string>): boolean {
  if (!def.depends_on) return true;
  if (!condition_holds(def, value(def.depends_on.key))) return false;
  const parent = by_key.get(def.depends_on.key);
  if (!parent || seen.has(parent.key)) return true;
  seen.add(parent.key);
  return condition_met(parent, value, by_key, seen);
}
