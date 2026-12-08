// data-model §9 LayoutOverrideDraft: which settings a TV may override, "same as branch",
// and that an override equal to the branch's value is dropped (US8 AS7).
import { describe, expect, it } from 'vitest';
import {
  canOverride, cleanOverrides, clearOverride, fromServerPath, overridableDefinitions, sameAsBranch, setOverride, validateOverrides, valueFor, visibleOverrides,
} from '../../src/lib/displays/overrides';
import type { SettingDefinition } from '../../src/lib/api/types';

const def = (key: string, over: Partial<SettingDefinition> = {}): SettingDefinition =>
  ({ key, type: 'enum', audience: ['display'], scopes: ['global', 'branch'], group: 'display', label: { fr: key }, default: null, ...over }) as SettingDefinition;

const layout = def('display.layout', { options: [{ value: 'adsLeft', label: { fr: 'a' } }, { value: 'callsOnly', label: { fr: 'c' } }] });
const ratio = def('display.adRatioPercent', { type: 'integer', min: 20, max: 80, dependsOn: { key: 'display.layout', values: ['adsLeft'] } });
const defs = [
  layout,
  ratio,
  def('brand.logo', { type: 'asset', audience: ['display', 'kiosk'] }),
  def('display.old', { replacedBy: 'display.layout' }),
  def('kiosk.template', { audience: ['kiosk'] }),
  def('theme.primary', { type: 'color', editRole: 'superadmin' }),
];
const branch = { 'display.layout': 'adsLeft', 'display.adRatioPercent': 40, 'theme.primary': '#112233' };

describe('overridable settings', () => {
  it('audience display, no asset, no deprecated alias', () => {
    expect(overridableDefinitions(defs).map((d) => d.key)).toEqual(['display.layout', 'display.adRatioPercent', 'theme.primary']);
  });

  it('branch managers and above; settings kept for a higher role stay with it', () => {
    expect(canOverride('viewer', layout)).toBe(false);
    expect(canOverride('branch_manager', layout)).toBe(true);
    expect(canOverride('bank_admin', defs[5]!)).toBe(false);
    expect(canOverride('superadmin', defs[5]!)).toBe(true);
  });
});

describe('values', () => {
  it('a TV without overrides is the same as its branch', () => {
    expect(valueFor('display.layout', {}, branch)).toBe('adsLeft');
    expect(sameAsBranch('display.layout', {}, branch)).toBe(true);
    expect(sameAsBranch('display.layout', { 'display.layout': 'callsOnly' }, branch)).toBe(false);
    expect(sameAsBranch('display.layout', { 'display.layout': 'adsLeft' }, branch)).toBe(true);
  });

  it('setting the branch value back removes the override', () => {
    let o = setOverride({}, 'display.layout', 'callsOnly', branch);
    expect(o).toEqual({ 'display.layout': 'callsOnly' });
    expect(valueFor('display.layout', o, branch)).toBe('callsOnly');
    o = setOverride(o, 'display.layout', 'adsLeft', branch);
    expect(o).toEqual({});
    expect(clearOverride({ a: 1, b: 2 }, 'a')).toEqual({ b: 2 });
    expect(cleanOverrides({ 'display.layout': 'adsLeft', 'display.adRatioPercent': 60 }, branch)).toEqual({ 'display.adRatioPercent': 60 });
  });

  it('dependsOn follows the TV value', () => {
    const allowed = overridableDefinitions(defs);
    expect(visibleOverrides(allowed, {}, branch).map((d) => d.key)).toContain('display.adRatioPercent');
    expect(visibleOverrides(allowed, { 'display.layout': 'callsOnly' }, branch).map((d) => d.key)).not.toContain('display.adRatioPercent');
  });

  it('checks values like settings, at the setting path', () => {
    const e = validateOverrides(defs, { 'display.layout': 'nope', 'display.adRatioPercent': 90 });
    expect(Object.keys(e).sort()).toEqual(['display.adRatioPercent', 'display.layout']);
    expect(e['display.adRatioPercent']?.key).toBe('issue.out_of_range');
    expect(fromServerPath('layoutOverrides.display.tickerText.fr')).toBe('display.tickerText.fr');
    expect(fromServerPath('playlistId')).toBe('playlistId');
  });
});
