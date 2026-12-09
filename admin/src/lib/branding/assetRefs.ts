// Where each asset is used (research R16, data-model §6 `Asset.references`): the stored value
// of every asset setting at every level its definition allows, and service icons. The result
// has the CR-2 `AssetReference` shape, the same list `409 asset_in_use` gives, so the library
// and a refused delete say the same thing.
import { api, call } from '$lib/api/client';
import type { AssetReference, Branch, Service, SettingDefinition, SettingScope, SettingValue } from '$lib/api/types';

/** Values stored at one level (`GET /settings` `values`). */
export interface StoredLevel {
  scope: SettingScope;
  scopeId: string | null;
  values: readonly Pick<SettingValue, 'key' | 'value'>[];
}

type AssetDef = Pick<SettingDefinition, 'key' | 'type' | 'scopes'>;

/** assetId → every place it is used, settings first (bank, then branches…), then service icons. */
export function assetReferences(
  definitions: readonly AssetDef[],
  levels: readonly StoredLevel[],
  services: readonly Pick<Service, 'id' | 'icon'>[],
): Map<string, AssetReference[]> {
  const assetKeys = new Map(definitions.filter((d) => d.type === 'asset').map((d) => [d.key, d]));
  const out = new Map<string, AssetReference[]>();
  const add = (id: string, ref: AssetReference) => {
    const list = out.get(id);
    if (list) list.push(ref);
    else out.set(id, [ref]);
  };
  for (const level of levels) {
    for (const v of level.values) {
      const def = assetKeys.get(v.key);
      if (!def || !def.scopes.includes(level.scope) || typeof v.value !== 'string' || !v.value) continue;
      add(v.value, { kind: 'setting', key: v.key, scope: level.scope, scopeId: level.scope === 'global' ? null : level.scopeId });
    }
  }
  for (const s of services) if (s.icon) add(s.icon, { kind: 'service', serviceId: s.id });
  return out;
}

/** Levels to read: the bank, then each branch and service when an asset setting has that level. */
export function levelsToRead(
  definitions: readonly AssetDef[],
  branches: readonly Pick<Branch, 'id'>[],
  services: readonly Pick<Service, 'id'>[],
): { scope: SettingScope; scopeId: string | null }[] {
  const scopes = new Set(definitions.filter((d) => d.type === 'asset').flatMap((d) => d.scopes));
  const out: { scope: SettingScope; scopeId: string | null }[] = [];
  if (scopes.has('global')) out.push({ scope: 'global', scopeId: null });
  if (scopes.has('branch')) for (const b of branches) out.push({ scope: 'branch', scopeId: b.id });
  if (scopes.has('service')) for (const s of services) out.push({ scope: 'service', scopeId: s.id });
  return out;
}

/** Read every level and the services, then compute the references (1 + branches requests). */
export async function loadAssetReferences(definitions: readonly AssetDef[]): Promise<{ references: Map<string, AssetReference[]>; services: Service[]; branches: Branch[] }> {
  const [branches, services] = await Promise.all([call(api.GET('/branches')).then((r) => r.items), call(api.GET('/services')).then((r) => r.items)]);
  const levels = await Promise.all(
    levelsToRead(definitions, branches, services).map(async ({ scope, scopeId }) => {
      const r = await call(api.GET('/settings', { params: { query: { scope, ...(scopeId && { scopeId }) } } }));
      return { scope, scopeId, values: r.values };
    }),
  );
  return { references: assetReferences(definitions, levels, services), services, branches };
}
