import { describe, expect, it } from 'vitest';
import { asset_references, levels_to_read } from '../../src/lib/branding/asset_refs';

const DEFS = [
  { key: 'brand.logo', type: 'asset', scopes: ['global'] },
  { key: 'brand.background', type: 'asset', scopes: ['global', 'branch'] },
  { key: 'theme.primary', type: 'color', scopes: ['global', 'branch'] },
] as never[];

describe('asset_references', () => {
  it('lists settings at every level, then service icons, in the CR-2 shape', () => {
    const refs = asset_references(
      DEFS,
      [
        { scope: 'global', scope_id: null, values: [{ key: 'brand.logo', value: 1 }, { key: 'brand.background', value: 2 }] },
        { scope: 'branch', scope_id: 10, values: [{ key: 'brand.background', value: 3 }] },
        { scope: 'branch', scope_id: 11, values: [{ key: 'brand.background', value: 2 }] },
      ],
      [
        { id: 20, icon: 4 },
        { id: 21, icon: null },
        { id: 22, icon: 4 },
      ],
    );
    expect(refs.get(1)).toEqual([{ kind: 'setting', key: 'brand.logo', scope: 'global', scope_id: null }]);
    expect(refs.get(2)).toEqual([
      { kind: 'setting', key: 'brand.background', scope: 'global', scope_id: null },
      { kind: 'setting', key: 'brand.background', scope: 'branch', scope_id: 11 },
    ]);
    expect(refs.get(3)).toEqual([{ kind: 'setting', key: 'brand.background', scope: 'branch', scope_id: 10 }]);
    expect(refs.get(4)).toEqual([
      { kind: 'service', service_id: 20 },
      { kind: 'service', service_id: 22 },
    ]);
    expect(refs.has(99)).toBe(false);
  });

  it('ignores cleared values, settings that are not assets and levels a setting does not have', () => {
    const refs = asset_references(
      DEFS,
      [
        { scope: 'global', scope_id: null, values: [{ key: 'brand.logo', value: null }, { key: 'theme.primary', value: '#000000' }] },
        { scope: 'branch', scope_id: 10, values: [{ key: 'brand.logo', value: 1 }, { key: 'unknown.key', value: 5 }] },
      ],
      [],
    );
    expect([...refs.keys()]).toEqual([]);
  });
});

describe('levels_to_read', () => {
  const branches = [{ id: 10 }, { id: 11 }];
  const services = [{ id: 20 }];

  it('reads the bank and each branch when an asset setting has the branch level', () => {
    expect(levels_to_read(DEFS, branches, services)).toEqual([
      { scope: 'global', scope_id: null },
      { scope: 'branch', scope_id: 10 },
      { scope: 'branch', scope_id: 11 },
    ]);
  });

  it('reads services too when an asset setting has the service level, and only the bank when none has more', () => {
    const with_service = [...DEFS, { key: 'x.icon', type: 'asset', scopes: ['service'] }] as never[];
    expect(levels_to_read(with_service, branches, services)).toContainEqual({ scope: 'service', scope_id: 20 });
    expect(levels_to_read([DEFS[0]!], branches, services)).toEqual([{ scope: 'global', scope_id: null }]);
  });
});
