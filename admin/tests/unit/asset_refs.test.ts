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
        { scope: 'global', scope_id: null, values: [{ key: 'brand.logo', value: 'ast_1' }, { key: 'brand.background', value: 'ast_bg' }] },
        { scope: 'branch', scope_id: 'br_central', values: [{ key: 'brand.background', value: 'ast_bg2' }] },
        { scope: 'branch', scope_id: 'br_east', values: [{ key: 'brand.background', value: 'ast_bg' }] },
      ],
      [
        { id: 'svc_cash', icon: 'ast_icon' },
        { id: 'svc_loans', icon: null },
        { id: 'svc_account', icon: 'ast_icon' },
      ],
    );
    expect(refs.get('ast_1')).toEqual([{ kind: 'setting', key: 'brand.logo', scope: 'global', scope_id: null }]);
    expect(refs.get('ast_bg')).toEqual([
      { kind: 'setting', key: 'brand.background', scope: 'global', scope_id: null },
      { kind: 'setting', key: 'brand.background', scope: 'branch', scope_id: 'br_east' },
    ]);
    expect(refs.get('ast_bg2')).toEqual([{ kind: 'setting', key: 'brand.background', scope: 'branch', scope_id: 'br_central' }]);
    expect(refs.get('ast_icon')).toEqual([
      { kind: 'service', service_id: 'svc_cash' },
      { kind: 'service', service_id: 'svc_account' },
    ]);
    expect(refs.has('ast_unused')).toBe(false);
  });

  it('ignores cleared values, settings that are not assets and levels a setting does not have', () => {
    const refs = asset_references(
      DEFS,
      [
        { scope: 'global', scope_id: null, values: [{ key: 'brand.logo', value: null }, { key: 'theme.primary', value: '#000000' }] },
        { scope: 'branch', scope_id: 'br_central', values: [{ key: 'brand.logo', value: 'ast_1' }, { key: 'unknown.key', value: 'ast_2' }] },
      ],
      [],
    );
    expect([...refs.keys()]).toEqual([]);
  });
});

describe('levels_to_read', () => {
  const branches = [{ id: 'br_central' }, { id: 'br_east' }];
  const services = [{ id: 'svc_cash' }];

  it('reads the bank and each branch when an asset setting has the branch level', () => {
    expect(levels_to_read(DEFS, branches, services)).toEqual([
      { scope: 'global', scope_id: null },
      { scope: 'branch', scope_id: 'br_central' },
      { scope: 'branch', scope_id: 'br_east' },
    ]);
  });

  it('reads services too when an asset setting has the service level, and only the bank when none has more', () => {
    const with_service = [...DEFS, { key: 'x.icon', type: 'asset', scopes: ['service'] }] as never[];
    expect(levels_to_read(with_service, branches, services)).toContainEqual({ scope: 'service', scope_id: 'svc_cash' });
    expect(levels_to_read([DEFS[0]!], branches, services)).toEqual([{ scope: 'global', scope_id: null }]);
  });
});
