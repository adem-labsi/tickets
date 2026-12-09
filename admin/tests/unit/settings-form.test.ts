import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api_error } from '../../src/lib/api/errors';
import { forget_schema, settings_form, type settings_api } from '../../src/lib/settings/form.svelte';

const all = ['global', 'branch', 'service'];
const DEFS = [
  { key: 'missed_call.policy', type: 'enum', default: 'grace', scopes: all, options: [{ value: 'grace', label: { fr: 'g' } }, { value: 'cancel', label: { fr: 'c' } }] },
  { key: 'missed_call.grace_minutes', type: 'integer', default: 15, min: 1, max: 240, scopes: all, depends_on: { key: 'missed_call.policy', values: ['grace'] } },
  { key: 'numbering.digits', type: 'integer', default: 3, min: 2, max: 4, scopes: ['global', 'branch'] },
  { key: 'display.primary_color', type: 'color', default: '#000000', scopes: ['global', 'branch'], replaced_by: 'theme.primary' },
].map((d) => ({ audience: ['server'], group: d.key.split('.')[0], label: { fr: d.key }, ...d })) as never[];

type level = Record<string, unknown>;

/** In-memory server: stored values per `scope|id`. */
function fake_api(initial: Record<string, level> = {}) {
  const db: Record<string, level> = { 'global|': {}, ...initial };
  const at = (scope: string, id: string | null) => (db[`${scope}|${id ?? ''}`] ??= {});
  const read = (scope: string, id: string | null) => ({
    values: Object.entries(at(scope, id)).map(([key, value]) => ({ key, scope, scope_id: id, value, updated_at: '', updated_by: null })),
    effective: {},
  });
  const api = {
    schema: vi.fn(async () => DEFS),
    read: vi.fn(async (scope: string, id: string | null, _branch_id?: string | null) => read(scope, id)),
    patch: vi.fn(async (scope: string, id: string | null, values: level) => {
      for (const [k, v] of Object.entries(values)) {
        if (v === null) delete at(scope, id)[k];
        else at(scope, id)[k] = v;
      }
      return read(scope, id);
    }),
  };
  return { api: api as unknown as settings_api & typeof api, db, at };
}

beforeEach(() => forget_schema());

describe('settings_form load and sources', () => {
  it('reads the schema once per session and hides deprecated aliases', async () => {
    const { api } = fake_api();
    const f = new settings_form(api);
    await f.load({ scope: 'global', scope_id: null, branch_id: null });
    await f.load({ scope: 'branch', scope_id: 'br_central', branch_id: 'br_central' });
    expect(api.schema).toHaveBeenCalledTimes(1);
    expect(f.definitions.map((d) => d.key)).not.toContain('display.primary_color');
  });

  it('reads the level and every level above it', async () => {
    const { api } = fake_api({ 'global|': { 'missed_call.grace_minutes': 20 }, 'branch|br_central': { 'missed_call.grace_minutes': 30 } });
    const f = new settings_form(api);
    await f.load({ scope: 'service', scope_id: 'svc_cash', branch_id: 'br_central' });
    expect(api.read.mock.calls.map((c) => c.slice(0, 2))).toEqual([['service', 'svc_cash'], ['branch', 'br_central'], ['global', null]]);
    expect(api.read.mock.calls[0]?.[2]).toBe('br_central');
    expect(f.value('missed_call.grace_minutes')).toBe(30);
    expect(f.source('missed_call.grace_minutes')).toBe('branch');
    expect(f.source('missed_call.policy')).toBe('default');
  });

  it('gives a branch the bank value until it overrides it', async () => {
    const { api } = fake_api({ 'global|': { 'missed_call.grace_minutes': 20 } });
    const f = new settings_form(api);
    await f.load({ scope: 'branch', scope_id: 'br_east', branch_id: 'br_east' });
    expect([f.value('missed_call.grace_minutes'), f.source('missed_call.grace_minutes'), f.set_here('missed_call.grace_minutes')]).toEqual([20, 'global', false]);
  });

  it('reports a read error', async () => {
    const { api } = fake_api();
    api.read.mockRejectedValueOnce(new api_error(0, 'unreachable'));
    const f = new settings_form(api);
    await f.load({ scope: 'global', scope_id: null, branch_id: null });
    expect(f.load_error?.key).toBe('error.unreachable');
    expect(f.loaded).toBe(false);
  });
});

describe('settings_form edits and save', () => {
  it('overrides for a branch, then puts the bank value back', async () => {
    const { api, at } = fake_api({ 'global|': { 'missed_call.grace_minutes': 20 } });
    const f = new settings_form(api);
    await f.load({ scope: 'branch', scope_id: 'br_central', branch_id: 'br_central' });
    f.set('missed_call.grace_minutes', 45);
    expect([f.value('missed_call.grace_minutes'), f.source('missed_call.grace_minutes'), f.dirty]).toEqual([45, 'branch', true]);
    expect(await f.save()).toBe('saved');
    expect(api.patch).toHaveBeenLastCalledWith('branch', 'br_central', { 'missed_call.grace_minutes': 45 });
    expect(at('branch', 'br_central')).toEqual({ 'missed_call.grace_minutes': 45 });
    expect([f.dirty, f.source('missed_call.grace_minutes')]).toEqual([false, 'branch']);

    f.use_above('missed_call.grace_minutes');
    expect([f.value('missed_call.grace_minutes'), f.source('missed_call.grace_minutes'), f.set_here('missed_call.grace_minutes')]).toEqual([20, 'global', false]);
    expect(await f.save()).toBe('saved');
    expect(api.patch).toHaveBeenLastCalledWith('branch', 'br_central', { 'missed_call.grace_minutes': null });
    expect(f.source('missed_call.grace_minutes')).toBe('global');
  });

  it('drops an edit that goes back to the saved value', async () => {
    const { api } = fake_api({ 'global|': { 'numbering.digits': 4 } });
    const f = new settings_form(api);
    await f.load({ scope: 'global', scope_id: null, branch_id: null });
    f.set('numbering.digits', 3);
    f.set('numbering.digits', 4);
    expect(f.dirty).toBe(false);
    f.use_above('missed_call.policy'); // nothing stored here: nothing to clear
    expect(f.dirty).toBe(false);
  });

  it('checks as the user types and saves nothing while a value is wrong', async () => {
    const { api } = fake_api();
    const f = new settings_form(api);
    await f.load({ scope: 'global', scope_id: null, branch_id: null });
    f.set('missed_call.grace_minutes', 0);
    expect(f.errors['missed_call.grace_minutes']?.key).toBe('issue.out_of_range');
    expect(await f.save()).toBe('invalid');
    expect(api.patch).not.toHaveBeenCalled();
    f.set('missed_call.grace_minutes', 10);
    expect(f.errors).toEqual({});
  });

  it('maps server issues to fields and keeps the edits', async () => {
    const { api } = fake_api();
    api.patch.mockRejectedValueOnce(new api_error(400, 'validation_failed', 'x', [{ path: 'numbering.digits', code: 'out_of_range', message: '', params: { min: 2, max: 4 } }]));
    const f = new settings_form(api);
    await f.load({ scope: 'global', scope_id: null, branch_id: null });
    f.set('numbering.digits', 4);
    expect(await f.save()).toBe('invalid');
    expect(f.errors['numbering.digits']?.key).toBe('issue.out_of_range');
    expect(f.edits).toEqual({ 'numbering.digits': 4 });
  });

  it('keeps the edits when the server cannot be reached', async () => {
    const { api } = fake_api();
    api.patch.mockRejectedValueOnce(new api_error(0, 'unreachable'));
    const f = new settings_form(api);
    await f.load({ scope: 'global', scope_id: null, branch_id: null });
    f.set('numbering.digits', 2);
    expect(await f.save()).toBe('failed');
    expect(f.form_error?.key).toBe('error.unreachable');
    expect(f.edits).toEqual({ 'numbering.digits': 2 });
  });

  it('does not send edits of settings that are hidden by now', async () => {
    const { api } = fake_api();
    const f = new settings_form(api);
    await f.load({ scope: 'global', scope_id: null, branch_id: null });
    f.set('missed_call.grace_minutes', 30);
    f.set('missed_call.policy', 'cancel');
    const grace = f.definitions.find((d) => d.key === 'missed_call.grace_minutes')!;
    expect(f.visible(grace)).toBe(false);
    await f.save();
    expect(api.patch).toHaveBeenLastCalledWith('global', null, { 'missed_call.policy': 'cancel' });
  });

  it('cancel drops every edit and error', async () => {
    const { api } = fake_api();
    const f = new settings_form(api);
    await f.load({ scope: 'global', scope_id: null, branch_id: null });
    f.set('numbering.digits', 9);
    f.cancel();
    expect([f.dirty, f.errors]).toEqual([false, {}]);
  });
});

describe('settings_form changes by someone else (R9)', () => {
  it('re-reads a setting that is not being edited', async () => {
    const { api, at } = fake_api();
    const f = new settings_form(api);
    await f.load({ scope: 'global', scope_id: null, branch_id: null });
    at('global', null)['numbering.digits'] = 2;
    await f.changed();
    expect([f.value('numbering.digits'), f.conflicts]).toEqual([2, []]);
  });

  it('flags an edited setting, then keeps mine or takes theirs', async () => {
    const { api, at } = fake_api();
    const f = new settings_form(api);
    await f.load({ scope: 'global', scope_id: null, branch_id: null });
    f.set('numbering.digits', 4);
    f.set('missed_call.grace_minutes', 50);
    at('global', null)['numbering.digits'] = 2;
    at('global', null)['missed_call.grace_minutes'] = 60;
    await f.changed();
    expect(f.conflicts).toEqual(['numbering.digits', 'missed_call.grace_minutes']);
    expect(f.value('numbering.digits')).toBe(4);

    f.keep_mine('numbering.digits');
    f.take_theirs('missed_call.grace_minutes');
    expect(f.conflicts).toEqual([]);
    expect([f.value('numbering.digits'), f.value('missed_call.grace_minutes')]).toEqual([4, 60]);
  });

  it('does not take its own save for a conflict', async () => {
    const { api } = fake_api();
    const f = new settings_form(api);
    await f.load({ scope: 'global', scope_id: null, branch_id: null });
    f.set('numbering.digits', 2);
    let release!: () => void;
    const patch = api.patch.getMockImplementation()!;
    api.patch.mockImplementationOnce(async (...args) => {
      await new Promise<void>((r) => (release = r));
      return patch(...args);
    });
    const saving = f.save();
    await Promise.resolve();
    await f.changed(); // the server's event arrives before the answer
    release();
    expect(await saving).toBe('saved');
    expect(f.conflicts).toEqual([]);
  });
});
