// Settings pages: one per `group` of settings.json, in the order the groups first appear.
import type { SettingDefinition } from '$lib/api/types';
import { t } from '$lib/i18n/index.svelte';

export interface SettingsGroup<D = SettingDefinition> {
  id: string;
  definitions: D[];
}

export function groupsOf<D extends Pick<SettingDefinition, 'group'>>(defs: readonly D[]): SettingsGroup<D>[] {
  const out = new Map<string, D[]>();
  for (const d of defs) {
    let list = out.get(d.group);
    if (!list) out.set(d.group, (list = []));
    list.push(d);
  }
  return [...out].map(([id, definitions]) => ({ id, definitions }));
}

/** Name of a group in the UI language; a group the dashboard does not know yet shows its id. */
export function groupTitle(id: string): string {
  const key = `settings.group.${id}`;
  const text = t(key);
  return text === key ? id : text;
}
