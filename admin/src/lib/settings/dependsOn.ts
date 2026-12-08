// Which settings a form shows (data-model §5, research R8): never the deprecated aliases
// (`replacedBy`), only those settable at the level being edited, and a setting with
// `dependsOn` only while the setting it depends on has one of the listed values, unsaved edits
// first, then the effective value.
import type { SettingDefinition } from '$lib/api/types';
import { same, type Scope } from './resolve';

type Def = Pick<SettingDefinition, 'key' | 'scopes' | 'replacedBy' | 'dependsOn'>;

/** Definitions a dashboard may show at all (deprecated aliases removed). */
export function shownDefinitions<D extends Pick<SettingDefinition, 'replacedBy'>>(defs: readonly D[]): D[] {
  return defs.filter((d) => !d.replacedBy);
}

/** Does the `dependsOn` condition of `def` hold for this value of the setting it depends on? */
export function conditionHolds(def: Pick<SettingDefinition, 'dependsOn'>, value: unknown): boolean {
  if (!def.dependsOn) return true;
  return def.dependsOn.values.some((v) => same(v, value));
}

/**
 * Is `def` shown at `scope`? `value(key)` gives the current value of any setting (edits, then
 * effective). A setting whose condition depends on a hidden setting is hidden too.
 */
export function isVisible(def: Def, scope: Scope, value: (key: string) => unknown, byKey: ReadonlyMap<string, Def> = new Map()): boolean {
  if (def.replacedBy || !def.scopes.includes(scope)) return false;
  return conditionMet(def, value, byKey, new Set([def.key]));
}

function conditionMet(def: Def, value: (key: string) => unknown, byKey: ReadonlyMap<string, Def>, seen: Set<string>): boolean {
  if (!def.dependsOn) return true;
  if (!conditionHolds(def, value(def.dependsOn.key))) return false;
  const parent = byKey.get(def.dependsOn.key);
  if (!parent || seen.has(parent.key)) return true;
  seen.add(parent.key);
  return conditionMet(parent, value, byKey, seen);
}
