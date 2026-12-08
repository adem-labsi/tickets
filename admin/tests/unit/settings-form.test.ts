import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../src/lib/api/errors';
import { forgetSchema, SettingsForm, type SettingsApi } from '../../src/lib/settings/form.svelte';

const all = ['global', 'branch', 'service'];
const DEFS = [
  { key: 'missedCall.policy', type: 'enum', default: 'grace', scopes: all, options: [{ value: 'grace', label: { fr: 'g' } }, { value: 'cancel', label: { fr: 'c' } }] },
  { key: 'missedCall.graceMinutes', type: 'integer', default: 15, min: 1, max: 240, scopes: all, dependsOn: { key: 'missedCall.policy', values: ['grace'] } },
  { key: 'numbering.digits', type: 'integer', default: 3, min: 2, max: 4, scopes: ['global', 'branch'] },
  { key: 'display.primaryColor', type: 'color', default: '#000000', scopes: ['global', 'branch'], replacedBy: 'theme.primary' },
].map((d) => ({ audience: ['server'], group: d.key.split('.')[0], label: { fr: d.key }, ...d })) as never[];

type Level = Record<string, unknown>;

/** In-memory server: stored values per `scope|id`. */
function fakeApi(initial: Record<string, Level> = {}) {
  const db: Record<string, Level> = { 'global|': {}, ...initial };
  const at = (scope: string, id: string | null) => (db[`${scope}|${id ?? ''}`] ??= {});
  const read = (scope: string, id: string | null) => ({
    values: Object.entries(at(scope, id)).map(([key, value]) => ({ key, scope, scopeId: id, value, updatedAt: '', updatedBy: null })),
    effective: {},
  });
  const api = {
    schema: vi.fn(async () => DEFS),
    read: vi.fn(async (scope: string, id: string | null, _branchId?: string | null) => read(scope, id)),
    patch: vi.fn(async (scope: string, id: string | null, values: Level) => {
      for (const [k, v] of Object.entries(values)) {
        if (v === null) delete at(scope, id)[k];
        else at(scope, id)[k] = v;
      }
      return read(scope, id);
    }),
  };
  return { api: api as unknown as SettingsApi & typeof api, db, at };
}

beforeEach(() => forgetSchema());

describe('SettingsForm load and sources', () => {
  it('reads the schema once per session and hides deprecated aliases', async () => {
    const { api } = fakeApi();
    const f = new SettingsForm(api);
    await f.load({ scope: 'global', scopeId: null, branchId: null });
    await f.load({ scope: 'branch', scopeId: 'br_central', branchId: 'br_central' });
    expect(api.schema).toHaveBeenCalledTimes(1);
    expect(f.definitions.map((d) => d.key)).not.toContain('display.primaryColor');
  });

  it('reads the level and every level above it', async () => {
    const { api } = fakeApi({ 'global|': { 'missedCall.graceMinutes': 20 }, 'branch|br_central': { 'missedCall.graceMinutes': 30 } });
    const f = new SettingsForm(api);
    await f.load({ scope: 'service', scopeId: 'svc_cash', branchId: 'br_central' });
    expect(api.read.mock.calls.map((c) => c.slice(0, 2))).toEqual([['service', 'svc_cash'], ['branch', 'br_central'], ['global', null]]);
    expect(api.read.mock.calls[0]?.[2]).toBe('br_central');
    expect(f.value('missedCall.graceMinutes')).toBe(30);
    expect(f.source('missedCall.graceMinutes')).toBe('branch');
    expect(f.source('missedCall.policy')).toBe('default');
  });

  it('gives a branch the bank value until it overrides it', async () => {
    const { api } = fakeApi({ 'global|': { 'missedCall.graceMinutes': 20 } });
    const f = new SettingsForm(api);
    await f.load({ scope: 'branch', scopeId: 'br_east', branchId: 'br_east' });
    expect([f.value('missedCall.graceMinutes'), f.source('missedCall.graceMinutes'), f.setHere('missedCall.graceMinutes')]).toEqual([20, 'global', false]);
  });

  it('reports a read error', async () => {
    const { api } = fakeApi();
    api.read.mockRejectedValueOnce(new ApiError(0, 'unreachable'));
    const f = new SettingsForm(api);
    await f.load({ scope: 'global', scopeId: null, branchId: null });
    expect(f.loadError?.key).toBe('error.unreachable');
    expect(f.loaded).toBe(false);
  });
});

describe('SettingsForm edits and save', () => {
  it('overrides for a branch, then puts the bank value back', async () => {
    const { api, at } = fakeApi({ 'global|': { 'missedCall.graceMinutes': 20 } });
    const f = new SettingsForm(api);
    await f.load({ scope: 'branch', scopeId: 'br_central', branchId: 'br_central' });
    f.set('missedCall.graceMinutes', 45);
    expect([f.value('missedCall.graceMinutes'), f.source('missedCall.graceMinutes'), f.dirty]).toEqual([45, 'branch', true]);
    expect(await f.save()).toBe('saved');
    expect(api.patch).toHaveBeenLastCalledWith('branch', 'br_central', { 'missedCall.graceMinutes': 45 });
    expect(at('branch', 'br_central')).toEqual({ 'missedCall.graceMinutes': 45 });
    expect([f.dirty, f.source('missedCall.graceMinutes')]).toEqual([false, 'branch']);

    f.useAbove('missedCall.graceMinutes');
    expect([f.value('missedCall.graceMinutes'), f.source('missedCall.graceMinutes'), f.setHere('missedCall.graceMinutes')]).toEqual([20, 'global', false]);
    expect(await f.save()).toBe('saved');
    expect(api.patch).toHaveBeenLastCalledWith('branch', 'br_central', { 'missedCall.graceMinutes': null });
    expect(f.source('missedCall.graceMinutes')).toBe('global');
  });

  it('drops an edit that goes back to the saved value', async () => {
    const { api } = fakeApi({ 'global|': { 'numbering.digits': 4 } });
    const f = new SettingsForm(api);
    await f.load({ scope: 'global', scopeId: null, branchId: null });
    f.set('numbering.digits', 3);
    f.set('numbering.digits', 4);
    expect(f.dirty).toBe(false);
    f.useAbove('missedCall.policy'); // nothing stored here: nothing to clear
    expect(f.dirty).toBe(false);
  });

  it('checks as the user types and saves nothing while a value is wrong', async () => {
    const { api } = fakeApi();
    const f = new SettingsForm(api);
    await f.load({ scope: 'global', scopeId: null, branchId: null });
    f.set('missedCall.graceMinutes', 0);
    expect(f.errors['missedCall.graceMinutes']?.key).toBe('issue.out_of_range');
    expect(await f.save()).toBe('invalid');
    expect(api.patch).not.toHaveBeenCalled();
    f.set('missedCall.graceMinutes', 10);
    expect(f.errors).toEqual({});
  });

  it('maps server issues to fields and keeps the edits', async () => {
    const { api } = fakeApi();
    api.patch.mockRejectedValueOnce(new ApiError(400, 'validation_failed', 'x', [{ path: 'numbering.digits', code: 'out_of_range', message: '', params: { min: 2, max: 4 } }]));
    const f = new SettingsForm(api);
    await f.load({ scope: 'global', scopeId: null, branchId: null });
    f.set('numbering.digits', 4);
    expect(await f.save()).toBe('invalid');
    expect(f.errors['numbering.digits']?.key).toBe('issue.out_of_range');
    expect(f.edits).toEqual({ 'numbering.digits': 4 });
  });

  it('keeps the edits when the server cannot be reached', async () => {
    const { api } = fakeApi();
    api.patch.mockRejectedValueOnce(new ApiError(0, 'unreachable'));
    const f = new SettingsForm(api);
    await f.load({ scope: 'global', scopeId: null, branchId: null });
    f.set('numbering.digits', 2);
    expect(await f.save()).toBe('failed');
    expect(f.formError?.key).toBe('error.unreachable');
    expect(f.edits).toEqual({ 'numbering.digits': 2 });
  });

  it('does not send edits of settings that are hidden by now', async () => {
    const { api } = fakeApi();
    const f = new SettingsForm(api);
    await f.load({ scope: 'global', scopeId: null, branchId: null });
    f.set('missedCall.graceMinutes', 30);
    f.set('missedCall.policy', 'cancel');
    const grace = f.definitions.find((d) => d.key === 'missedCall.graceMinutes')!;
    expect(f.visible(grace)).toBe(false);
    await f.save();
    expect(api.patch).toHaveBeenLastCalledWith('global', null, { 'missedCall.policy': 'cancel' });
  });

  it('cancel drops every edit and error', async () => {
    const { api } = fakeApi();
    const f = new SettingsForm(api);
    await f.load({ scope: 'global', scopeId: null, branchId: null });
    f.set('numbering.digits', 9);
    f.cancel();
    expect([f.dirty, f.errors]).toEqual([false, {}]);
  });
});

describe('SettingsForm changes by someone else (R9)', () => {
  it('re-reads a setting that is not being edited', async () => {
    const { api, at } = fakeApi();
    const f = new SettingsForm(api);
    await f.load({ scope: 'global', scopeId: null, branchId: null });
    at('global', null)['numbering.digits'] = 2;
    await f.changed(['numbering.digits']);
    expect([f.value('numbering.digits'), f.conflicts]).toEqual([2, []]);
  });

  it('flags an edited setting, then keeps mine or takes theirs', async () => {
    const { api, at } = fakeApi();
    const f = new SettingsForm(api);
    await f.load({ scope: 'global', scopeId: null, branchId: null });
    f.set('numbering.digits', 4);
    f.set('missedCall.graceMinutes', 50);
    at('global', null)['numbering.digits'] = 2;
    at('global', null)['missedCall.graceMinutes'] = 60;
    await f.changed(['numbering.digits', 'missedCall.graceMinutes']);
    expect(f.conflicts).toEqual(['numbering.digits', 'missedCall.graceMinutes']);
    expect(f.value('numbering.digits')).toBe(4);

    f.keepMine('numbering.digits');
    f.takeTheirs('missedCall.graceMinutes');
    expect(f.conflicts).toEqual([]);
    expect([f.value('numbering.digits'), f.value('missedCall.graceMinutes')]).toEqual([4, 60]);
  });

  it('does not take its own save for a conflict', async () => {
    const { api } = fakeApi();
    const f = new SettingsForm(api);
    await f.load({ scope: 'global', scopeId: null, branchId: null });
    f.set('numbering.digits', 2);
    let release!: () => void;
    const patch = api.patch.getMockImplementation()!;
    api.patch.mockImplementationOnce(async (...args) => {
      await new Promise<void>((r) => (release = r));
      return patch(...args);
    });
    const saving = f.save();
    await Promise.resolve();
    await f.changed(['numbering.digits']); // the server's event arrives before the answer
    release();
    expect(await saving).toBe('saved');
    expect(f.conflicts).toEqual([]);
  });
});
