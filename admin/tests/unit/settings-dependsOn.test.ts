import { describe, expect, it } from 'vitest';
import { conditionHolds, isVisible, shownDefinitions } from '../../src/lib/settings/dependsOn';

type D = { key: string; scopes: ('global' | 'branch' | 'service')[]; replacedBy?: string; dependsOn?: { key: string; values: unknown[] } };
const all = ['global', 'branch', 'service'] as D['scopes'];
const policy: D = { key: 'missedCall.policy', scopes: all };
const grace: D = { key: 'missedCall.graceMinutes', scopes: all, dependsOn: { key: 'missedCall.policy', values: ['grace'] } };
const transfer: D = { key: 'transfer.enabled', scopes: ['global', 'branch'] };
const position: D = { key: 'transfer.position', scopes: ['global', 'branch'], dependsOn: { key: 'transfer.enabled', values: [true] } };
const deprecated: D = { key: 'display.primaryColor', scopes: ['global', 'branch'], replacedBy: 'theme.primary' };

const values = (v: Record<string, unknown>) => (k: string) => v[k];

describe('shownDefinitions', () => {
  it('never shows deprecated aliases', () => {
    expect(shownDefinitions([policy, deprecated, grace]).map((d) => d.key)).toEqual(['missedCall.policy', 'missedCall.graceMinutes']);
  });
});

describe('conditionHolds', () => {
  it('is true without a condition and compares JSON values', () => {
    expect(conditionHolds({}, 'x')).toBe(true);
    expect(conditionHolds(position as never, true)).toBe(true);
    expect(conditionHolds(position as never, 'true')).toBe(false);
  });
});

describe('isVisible', () => {
  it('follows the value it depends on', () => {
    expect(isVisible(grace, 'global', values({ 'missedCall.policy': 'grace' }))).toBe(true);
    expect(isVisible(grace, 'global', values({ 'missedCall.policy': 'cancel' }))).toBe(false);
    expect(isVisible(position, 'branch', values({ 'transfer.enabled': false }))).toBe(false);
    expect(isVisible(position, 'branch', values({ 'transfer.enabled': true }))).toBe(true);
  });

  it('hides settings not settable at the level', () => {
    expect(isVisible(transfer, 'service', values({}))).toBe(false);
    expect(isVisible(transfer, 'branch', values({}))).toBe(true);
  });

  it('hides deprecated aliases', () => {
    expect(isVisible(deprecated, 'global', values({}))).toBe(false);
  });

  it('hides a setting whose condition depends on a hidden setting', () => {
    const extra: D = { key: 'transfer.note', scopes: ['global'], dependsOn: { key: 'transfer.position', values: ['front'] } };
    const byKey = new Map([transfer, position, extra].map((d) => [d.key, d]));
    expect(isVisible(extra, 'global', values({ 'transfer.enabled': true, 'transfer.position': 'front' }), byKey)).toBe(true);
    expect(isVisible(extra, 'global', values({ 'transfer.enabled': false, 'transfer.position': 'front' }), byKey)).toBe(false);
  });

  it('does not loop on circular conditions', () => {
    const a: D = { key: 'x.a', scopes: ['global'], dependsOn: { key: 'x.b', values: [1] } };
    const b: D = { key: 'x.b', scopes: ['global'], dependsOn: { key: 'x.a', values: [1] } };
    expect(isVisible(a, 'global', values({ 'x.a': 1, 'x.b': 1 }), new Map([a, b].map((d) => [d.key, d])))).toBe(true);
  });
});
