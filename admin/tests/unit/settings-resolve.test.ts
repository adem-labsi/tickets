import { describe, expect, it } from 'vitest';
import { chain, inherited, is_set_at, level_values, parent_scope, resolve, same, type stored } from '../../src/lib/settings/resolve';

const grace = { key: 'missed_call.grace_minutes', scopes: ['global', 'branch', 'service'] as const, default: 15 };
const digits = { key: 'numbering.digits', scopes: ['global', 'branch'] as const, default: 3 };
const def = (d: { key: string; scopes: readonly string[]; default: unknown }) => d as never;

describe('chain and parent_scope', () => {
  it('reads the nearest level first', () => {
    expect(chain('service')).toEqual(['service', 'branch', 'global']);
    expect(chain('branch')).toEqual(['branch', 'global']);
    expect(chain('global')).toEqual(['global']);
  });
  it('gives the level above, none above the bank', () => {
    expect(parent_scope('service')).toBe('branch');
    expect(parent_scope('branch')).toBe('global');
    expect(parent_scope('global')).toBeNull();
  });
});

describe('resolve', () => {
  it('falls back to the default when nothing is stored', () => {
    expect(resolve(def(grace), 'service', { global: {}, branch: {}, service: {} })).toEqual({ value: 15, source: 'default' });
  });

  it('takes service, then branch, then bank', () => {
    const stored: stored = { global: { [grace.key]: 20 }, branch: { [grace.key]: 30 }, service: { [grace.key]: 40 } };
    expect(resolve(def(grace), 'service', stored)).toEqual({ value: 40, source: 'service' });
    expect(resolve(def(grace), 'branch', stored)).toEqual({ value: 30, source: 'branch' });
    expect(resolve(def(grace), 'global', stored)).toEqual({ value: 20, source: 'global' });
    expect(resolve(def(grace), 'service', { ...stored, service: {} })).toEqual({ value: 30, source: 'branch' });
    expect(resolve(def(grace), 'service', { global: { [grace.key]: 20 } })).toEqual({ value: 20, source: 'global' });
  });

  it('skips levels the setting does not have', () => {
    const stored: stored = { global: { [digits.key]: 4 }, service: { [digits.key]: 2 } };
    expect(resolve(def(digits), 'service', stored)).toEqual({ value: 4, source: 'global' });
  });

  it('counts a stored false or 0 as set', () => {
    expect(resolve(def({ key: 'hours.enforce', scopes: ['global'], default: true }), 'global', { global: { 'hours.enforce': false } })).toEqual({ value: false, source: 'global' });
  });
});

describe('inherited', () => {
  it('is what the levels above give', () => {
    const stored: stored = { global: { [grace.key]: 20 }, branch: { [grace.key]: 30 } };
    expect(inherited(def(grace), 'branch', stored)).toEqual({ value: 20, source: 'global' });
    expect(inherited(def(grace), 'global', stored)).toEqual({ value: 15, source: 'default' });
    expect(inherited(def(grace), 'service', stored)).toEqual({ value: 30, source: 'branch' });
  });
});

describe('helpers', () => {
  it('turns stored values into a map', () => {
    expect(level_values([{ key: 'a.b', value: 1 }, { key: 'c.d', value: null }])).toEqual({ 'a.b': 1, 'c.d': null });
  });
  it('knows whether a level stores a key', () => {
    expect(is_set_at({ key: 'a.b' }, 'branch', { global: {}, branch: { 'a.b': 0 } })).toBe(true);
    expect(is_set_at({ key: 'a.b' }, 'service', { global: {}, branch: { 'a.b': 0 } })).toBe(false);
  });
  it('compares JSON values', () => {
    expect(same({ '0': [{ from: '08:00', to: '12:00' }] }, { '0': [{ to: '12:00', from: '08:00' }] })).toBe(true);
    expect(same(['ar', 'fr'], ['fr', 'ar'])).toBe(false);
    expect(same(true, 'true')).toBe(false);
    expect(same(null, {})).toBe(false);
  });
});
