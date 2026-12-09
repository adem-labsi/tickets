import { describe, expect, it } from 'vitest';
import { condition_holds, is_visible, shown_definitions } from '../../src/lib/settings/depends_on';

type D = { key: string; scopes: ('global' | 'branch' | 'service')[]; replaced_by?: string; depends_on?: { key: string; values: unknown[] } };
const all = ['global', 'branch', 'service'] as D['scopes'];
const policy: D = { key: 'missed_call.policy', scopes: all };
const grace: D = { key: 'missed_call.grace_minutes', scopes: all, depends_on: { key: 'missed_call.policy', values: ['grace'] } };
const transfer: D = { key: 'transfer.enabled', scopes: ['global', 'branch'] };
const position: D = { key: 'transfer.position', scopes: ['global', 'branch'], depends_on: { key: 'transfer.enabled', values: [true] } };
const deprecated: D = { key: 'display.primary_color', scopes: ['global', 'branch'], replaced_by: 'theme.primary' };

const values = (v: Record<string, unknown>) => (k: string) => v[k];

describe('shown_definitions', () => {
  it('never shows deprecated aliases', () => {
    expect(shown_definitions([policy, deprecated, grace]).map((d) => d.key)).toEqual(['missed_call.policy', 'missed_call.grace_minutes']);
  });
});

describe('condition_holds', () => {
  it('is true without a condition and compares JSON values', () => {
    expect(condition_holds({}, 'x')).toBe(true);
    expect(condition_holds(position as never, true)).toBe(true);
    expect(condition_holds(position as never, 'true')).toBe(false);
  });
});

describe('is_visible', () => {
  it('follows the value it depends on', () => {
    expect(is_visible(grace, 'global', values({ 'missed_call.policy': 'grace' }))).toBe(true);
    expect(is_visible(grace, 'global', values({ 'missed_call.policy': 'cancel' }))).toBe(false);
    expect(is_visible(position, 'branch', values({ 'transfer.enabled': false }))).toBe(false);
    expect(is_visible(position, 'branch', values({ 'transfer.enabled': true }))).toBe(true);
  });

  it('hides settings not settable at the level', () => {
    expect(is_visible(transfer, 'service', values({}))).toBe(false);
    expect(is_visible(transfer, 'branch', values({}))).toBe(true);
  });

  it('hides deprecated aliases', () => {
    expect(is_visible(deprecated, 'global', values({}))).toBe(false);
  });

  it('hides a setting whose condition depends on a hidden setting', () => {
    const extra: D = { key: 'transfer.note', scopes: ['global'], depends_on: { key: 'transfer.position', values: ['front'] } };
    const by_key = new Map([transfer, position, extra].map((d) => [d.key, d]));
    expect(is_visible(extra, 'global', values({ 'transfer.enabled': true, 'transfer.position': 'front' }), by_key)).toBe(true);
    expect(is_visible(extra, 'global', values({ 'transfer.enabled': false, 'transfer.position': 'front' }), by_key)).toBe(false);
  });

  it('does not loop on circular conditions', () => {
    const a: D = { key: 'x.a', scopes: ['global'], depends_on: { key: 'x.b', values: [1] } };
    const b: D = { key: 'x.b', scopes: ['global'], depends_on: { key: 'x.a', values: [1] } };
    expect(is_visible(a, 'global', values({ 'x.a': 1, 'x.b': 1 }), new Map([a, b].map((d) => [d.key, d])))).toBe(true);
  });
});
