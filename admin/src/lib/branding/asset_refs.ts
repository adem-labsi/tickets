// Where each asset is used (research R16, data-model §6 `Asset.references`): the stored value
// of every asset setting at every level its definition allows, and service icons. The result
// has the CR-2 `asset_reference` shape, the same list `409 asset_in_use` gives, so the library
// and a refused delete say the same thing.
import { api, call } from '$lib/api/client';
import type { asset_reference, branch_t, service, setting_definition, setting_scope, setting_value } from '$lib/api/types';

/** Values stored at one level (`GET /settings` `values`). */
export interface stored_level {
  scope: setting_scope;
  scope_id: number | null;
  values: readonly Pick<setting_value, 'key' | 'value'>[];
}

type asset_def = Pick<setting_definition, 'key' | 'type' | 'scopes'>;

/** asset_id → every place it is used, settings first (bank, then branches…), then service icons. */
export function asset_references(
  definitions: readonly asset_def[],
  levels: readonly stored_level[],
  services: readonly Pick<service, 'id' | 'icon'>[],
): Map<number, asset_reference[]> {
  const asset_keys = new Map(definitions.filter((d) => d.type === 'asset').map((d) => [d.key, d]));
  const out = new Map<number, asset_reference[]>();
  const add = (id: number, ref: asset_reference) => {
    const list = out.get(id);
    if (list) list.push(ref);
    else out.set(id, [ref]);
  };
  for (const level of levels) {
    for (const v of level.values) {
      const def = asset_keys.get(v.key);
      if (!def || !def.scopes.includes(level.scope) || typeof v.value !== 'number' || !Number.isInteger(v.value)) continue;
      add(v.value, { kind: 'setting', key: v.key, scope: level.scope, scope_id: level.scope === 'global' ? null : level.scope_id });
    }
  }
  for (const s of services) if (s.icon) add(s.icon, { kind: 'service', service_id: s.id });
  return out;
}

/** Levels to read: the bank, then each branch and service when an asset setting has that level. */
export function levels_to_read(
  definitions: readonly asset_def[],
  branches: readonly Pick<branch_t, 'id'>[],
  services: readonly Pick<service, 'id'>[],
): { scope: setting_scope; scope_id: number | null }[] {
  const scopes = new Set(definitions.filter((d) => d.type === 'asset').flatMap((d) => d.scopes));
  const out: { scope: setting_scope; scope_id: number | null }[] = [];
  if (scopes.has('global')) out.push({ scope: 'global', scope_id: null });
  if (scopes.has('branch')) for (const b of branches) out.push({ scope: 'branch', scope_id: b.id });
  if (scopes.has('service')) for (const s of services) out.push({ scope: 'service', scope_id: s.id });
  return out;
}

/** Read every level and the services, then compute the references (1 + branches requests). */
export async function load_asset_references(definitions: readonly asset_def[]): Promise<{ references: Map<number, asset_reference[]>; services: service[]; branches: branch_t[] }> {
  const [branches, services] = await Promise.all([call(api.GET('/branches')).then((r) => r.items), call(api.GET('/services')).then((r) => r.items)]);
  const levels = await Promise.all(
    levels_to_read(definitions, branches, services).map(async ({ scope, scope_id }) => {
      const r = await call(api.GET('/settings', { params: { query: { scope, ...(scope_id !== null && { scope_id }) } } }));
      return { scope, scope_id, values: r.values };
    }),
  );
  return { references: asset_references(definitions, levels, services), services, branches };
}
