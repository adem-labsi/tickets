// data-model §9 LayoutOverrideDraft: which settings a TV may override, "same as branch",
// and that an override equal to the branch's value is dropped (US8 AS7).
import { describe, expect, it } from 'vitest';
import {
  can_override, clean_overrides, clear_override, from_server_path, overridable_definitions, same_as_branch, set_override, validate_overrides, value_for, visible_overrides,
} from '../../src/lib/displays/overrides';
import type { setting_definition } from '../../src/lib/api/types';

const def = (key: string, over: Partial<setting_definition> = {}): setting_definition =>
  ({ key, type: 'enum', audience: ['display'], scopes: ['global', 'branch'], group: 'display', label: { fr: key }, default: null, ...over }) as setting_definition;

const layout = def('display.layout', { options: [{ value: 'adsLeft', label: { fr: 'a' } }, { value: 'callsOnly', label: { fr: 'c' } }] });
const ratio = def('display.ad_ratio_percent', { type: 'integer', min: 20, max: 80, depends_on: { key: 'display.layout', values: ['adsLeft'] } });
const defs = [
  layout,
  ratio,
  def('brand.logo', { type: 'asset', audience: ['display', 'kiosk'] }),
  def('display.old', { replaced_by: 'display.layout' }),
  def('kiosk.template', { audience: ['kiosk'] }),
  def('theme.primary', { type: 'color', edit_role: 'superadmin' }),
];
const branch = { 'display.layout': 'adsLeft', 'display.ad_ratio_percent': 40, 'theme.primary': '#112233' };

describe('overridable settings', () => {
  it('audience display, no asset, no deprecated alias', () => {
    expect(overridable_definitions(defs).map((d) => d.key)).toEqual(['display.layout', 'display.ad_ratio_percent', 'theme.primary']);
  });

  it('branch managers and above; settings kept for a higher role stay with it', () => {
    expect(can_override('viewer', layout)).toBe(false);
    expect(can_override('branch_manager', layout)).toBe(true);
    expect(can_override('bank_admin', defs[5]!)).toBe(false);
    expect(can_override('superadmin', defs[5]!)).toBe(true);
  });
});

describe('values', () => {
  it('a TV without overrides is the same as its branch', () => {
    expect(value_for('display.layout', {}, branch)).toBe('adsLeft');
    expect(same_as_branch('display.layout', {}, branch)).toBe(true);
    expect(same_as_branch('display.layout', { 'display.layout': 'callsOnly' }, branch)).toBe(false);
    expect(same_as_branch('display.layout', { 'display.layout': 'adsLeft' }, branch)).toBe(true);
  });

  it('setting the branch value back removes the override', () => {
    let o = set_override({}, 'display.layout', 'callsOnly', branch);
    expect(o).toEqual({ 'display.layout': 'callsOnly' });
    expect(value_for('display.layout', o, branch)).toBe('callsOnly');
    o = set_override(o, 'display.layout', 'adsLeft', branch);
    expect(o).toEqual({});
    expect(clear_override({ a: 1, b: 2 }, 'a')).toEqual({ b: 2 });
    expect(clean_overrides({ 'display.layout': 'adsLeft', 'display.ad_ratio_percent': 60 }, branch)).toEqual({ 'display.ad_ratio_percent': 60 });
  });

  it('depends_on follows the TV value', () => {
    const allowed = overridable_definitions(defs);
    expect(visible_overrides(allowed, {}, branch).map((d) => d.key)).toContain('display.ad_ratio_percent');
    expect(visible_overrides(allowed, { 'display.layout': 'callsOnly' }, branch).map((d) => d.key)).not.toContain('display.ad_ratio_percent');
  });

  it('checks values like settings, at the setting path', () => {
    const e = validate_overrides(defs, { 'display.layout': 'nope', 'display.ad_ratio_percent': 90 });
    expect(Object.keys(e).sort()).toEqual(['display.ad_ratio_percent', 'display.layout']);
    expect(e['display.ad_ratio_percent']?.key).toBe('issue.out_of_range');
    expect(from_server_path('layout_overrides.display.ticker_text.fr')).toBe('display.ticker_text.fr');
    expect(from_server_path('playlist_id')).toBe('playlist_id');
  });
});
