// Per-TV settings (data-model §9 `LayoutOverrideDraft`, US8 AS7). A display may override the
// settings whose audience includes `display`, except asset settings and deprecated aliases
// (contract: PATCH /displays/{id}). A key absent from the overrides follows the branch; setting
// it back to the branch's value removes the override, so the TV follows the branch again.
import type { EffectiveSettings, Role, SettingDefinition } from '$lib/api/types';
import { can, rankAtLeast } from '$lib/auth/permissions';
import { isVisible } from '$lib/settings/dependsOn';
import { same } from '$lib/settings/resolve';
import { validateSetting, type FieldErrors } from '$lib/settings/validate';

export type Overrides = Record<string, unknown>;
type Def = Pick<SettingDefinition, 'key' | 'type' | 'audience' | 'replacedBy' | 'scopes' | 'dependsOn'>;

/** Error paths of PATCH /displays put the setting under this prefix. */
export const SERVER_PREFIX = 'layoutOverrides.';

/** Settings a single TV may override, in definition order. */
export function overridableDefinitions<D extends Def>(defs: readonly D[]): D[] {
  return defs.filter((d) => d.audience.includes('display') && d.type !== 'asset' && !d.replacedBy);
}

/**
 * May this role change this override? Managing displays is branch_manager+; a setting kept for a
 * higher role (`editRole`, the bank's look: CR-6) stays with that role here too.
 */
export function canOverride(role: Role | null | undefined, def: Pick<SettingDefinition, 'editRole'>): boolean {
  return !!role && can(role, 'displays.edit') && (!def.editRole || rankAtLeast(role, def.editRole));
}

export const isOverridden = (overrides: Overrides, key: string): boolean => Object.prototype.hasOwnProperty.call(overrides, key);

/** What the TV uses: its own value, else the branch's. */
export function valueFor(key: string, overrides: Overrides, branch: EffectiveSettings): unknown {
  return isOverridden(overrides, key) ? overrides[key] : branch[key];
}

/** "Same as branch": no override, or one equal to the branch's value. */
export function sameAsBranch(key: string, overrides: Overrides, branch: EffectiveSettings): boolean {
  return !isOverridden(overrides, key) || same(overrides[key], branch[key]);
}

/** Set one value; the branch's own value removes the override. */
export function setOverride(overrides: Overrides, key: string, value: unknown, branch: EffectiveSettings): Overrides {
  const { [key]: _old, ...rest } = overrides;
  return same(value, branch[key]) ? rest : { ...rest, [key]: value };
}

export function clearOverride(overrides: Overrides, key: string): Overrides {
  const { [key]: _old, ...rest } = overrides;
  return rest;
}

/** Overrides equal to the branch's value are dropped before sending. */
export function cleanOverrides(overrides: Overrides, branch: EffectiveSettings): Overrides {
  return Object.fromEntries(Object.entries(overrides).filter(([k, v]) => !same(v, branch[k])));
}

/** Settings shown for this TV: `dependsOn` follows the TV's own values (branch level rules). */
export function visibleOverrides<D extends Def>(defs: readonly D[], overrides: Overrides, branch: EffectiveSettings): D[] {
  const byKey = new Map(defs.map((d) => [d.key, d]));
  return defs.filter((d) => isVisible(d, 'branch', (k) => valueFor(k, overrides, branch), byKey));
}

/** Errors of the overrides, at the setting's own paths (`display.layout`, `display.tickerText.fr`). */
export function validateOverrides(defs: readonly Parameters<typeof validateSetting>[0][], overrides: Overrides): FieldErrors {
  const byKey = new Map(defs.map((d) => [d.key, d]));
  const out: FieldErrors = {};
  for (const [k, v] of Object.entries(overrides)) {
    const def = byKey.get(k);
    if (def) Object.assign(out, validateSetting(def, v));
  }
  return out;
}

/** A server error path (`layoutOverrides.display.layout`) → the form's path (`display.layout`). */
export const fromServerPath = (path: string): string => (path.startsWith(SERVER_PREFIX) ? path.slice(SERVER_PREFIX.length) : path);
