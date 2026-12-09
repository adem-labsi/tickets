// Per-TV settings (data-model §9 `LayoutOverrideDraft`, US8 AS7). A display may override the
// settings whose audience includes `display`, except asset settings and deprecated aliases
// (contract: PATCH /displays/{id}). A key absent from the overrides follows the branch; setting
// it back to the branch's value removes the override, so the TV follows the branch again.
import type { effective_settings, role, setting_definition } from '$lib/api/types';
import { can, rank_at_least } from '$lib/auth/permissions';
import { is_visible } from '$lib/settings/depends_on';
import { same } from '$lib/settings/resolve';
import { validate_setting, type field_errors_t } from '$lib/settings/validate';

export type overrides_t = Record<string, unknown>;
type def = Pick<setting_definition, 'key' | 'type' | 'audience' | 'replaced_by' | 'scopes' | 'depends_on'>;

/** Error paths of PATCH /displays put the setting under this prefix. */
export const SERVER_PREFIX = 'layout_overrides.';

/** Settings a single TV may override, in definition order. */
export function overridable_definitions<D extends def>(defs: readonly D[]): D[] {
  return defs.filter((d) => d.audience.includes('display') && d.type !== 'asset' && !d.replaced_by);
}

/**
 * May this role change this override? Managing displays is branch_manager+; a setting kept for a
 * higher role (`edit_role`, the bank's look: CR-6) stays with that role here too.
 */
export function can_override(role: role | null | undefined, def: Pick<setting_definition, 'edit_role'>): boolean {
  return !!role && can(role, 'displays.edit') && (!def.edit_role || rank_at_least(role, def.edit_role));
}

export const is_overridden = (overrides: overrides_t, key: string): boolean => Object.prototype.hasOwnProperty.call(overrides, key);

/** What the TV uses: its own value, else the branch's. */
export function value_for(key: string, overrides: overrides_t, branch: effective_settings): unknown {
  return is_overridden(overrides, key) ? overrides[key] : branch[key];
}

/** "Same as branch": no override, or one equal to the branch's value. */
export function same_as_branch(key: string, overrides: overrides_t, branch: effective_settings): boolean {
  return !is_overridden(overrides, key) || same(overrides[key], branch[key]);
}

/** Set one value; the branch's own value removes the override. */
export function set_override(overrides: overrides_t, key: string, value: unknown, branch: effective_settings): overrides_t {
  const { [key]: _old, ...rest } = overrides;
  return same(value, branch[key]) ? rest : { ...rest, [key]: value };
}

export function clear_override(overrides: overrides_t, key: string): overrides_t {
  const { [key]: _old, ...rest } = overrides;
  return rest;
}

/** Overrides equal to the branch's value are dropped before sending. */
export function clean_overrides(overrides: overrides_t, branch: effective_settings): overrides_t {
  return Object.fromEntries(Object.entries(overrides).filter(([k, v]) => !same(v, branch[k])));
}

/** Settings shown for this TV: `depends_on` follows the TV's own values (branch level rules). */
export function visible_overrides<D extends def>(defs: readonly D[], overrides: overrides_t, branch: effective_settings): D[] {
  const by_key = new Map(defs.map((d) => [d.key, d]));
  return defs.filter((d) => is_visible(d, 'branch', (k) => value_for(k, overrides, branch), by_key));
}

/** Errors of the overrides, at the setting's own paths (`display.layout`, `display.ticker_text.fr`). */
export function validate_overrides(defs: readonly Parameters<typeof validate_setting>[0][], overrides: overrides_t): field_errors_t {
  const by_key = new Map(defs.map((d) => [d.key, d]));
  const out: field_errors_t = {};
  for (const [k, v] of Object.entries(overrides)) {
    const def = by_key.get(k);
    if (def) Object.assign(out, validate_setting(def, v));
  }
  return out;
}

/** A server error path (`layout_overrides.display.layout`) → the form's path (`display.layout`). */
export const from_server_path = (path: string): string => (path.startsWith(SERVER_PREFIX) ? path.slice(SERVER_PREFIX.length) : path);
