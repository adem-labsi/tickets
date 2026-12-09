// data-model §4: what the setup forms check before sending.
import { describe, expect, it } from 'vitest';
import {
  can_manage_user,
  clean_i18n,
  counters_for_branches,
  error_at,
  grantable_roles,
  timezones,
  validate_branch,
  validate_counter,
  validate_priority,
  validate_service,
  validate_user,
  type user_draft,
} from '../../src/lib/setup/validate';

const keys = (e: Record<string, { key: string }>) => Object.fromEntries(Object.entries(e).map(([k, v]) => [k, v.key]));

describe('clean_i18n', () => {
  it('trims, drops empty languages and needs French', () => {
    expect(clean_i18n({ fr: ' Retrait ', en: '  ', ar: 'سحب' })).toEqual({ fr: 'Retrait', ar: 'سحب' });
    expect(clean_i18n({ fr: ' ', en: 'Cash' })).toBeNull();
  });
});

describe('branch', () => {
  const ctx = { branches: [{ id: 'b1', code: 'AG-001' }], timezones: ['Africa/Algiers', 'UTC'] };
  const ok = { code: 'AG-003', name: { fr: 'Ouest' }, timezone: 'Africa/Algiers', active: true };

  it('accepts a valid branch', () => expect(validate_branch(ok, ctx)).toEqual({}));

  it('needs a unique code of at most 16 characters, a French name and a known timezone', () => {
    expect(keys(validate_branch({ ...ok, code: 'AG-001', name: { fr: '' }, timezone: 'Mars/Olympus' }, ctx))).toEqual({
      code: 'error.duplicate_code',
      'name.fr': 'issue.required',
      timezone: 'issue.invalid_format',
    });
    expect(keys(validate_branch({ ...ok, code: 'X'.repeat(17) }, ctx))).toEqual({ code: 'issue.too_long' });
    expect(keys(validate_branch({ ...ok, code: ' ', timezone: '' }, ctx))).toEqual({ code: 'issue.required', timezone: 'issue.required' });
  });

  it('keeps its own code when edited', () => expect(validate_branch({ ...ok, code: 'AG-001' }, { ...ctx, self_id: 'b1' })).toEqual({}));

  it('lists browser timezones and keeps those already in use', () => {
    const list = timezones(['Etc/Unknown']);
    expect(list).toContain('UTC');
    expect(list).toContain('Etc/Unknown');
    expect(list).toEqual([...list].sort());
  });
});

describe('service', () => {
  const ctx = { services: [{ id: 's1', code: 'A' }], assets: [{ id: 'ic1', kind: 'icon' as const }, { id: 'lg1', kind: 'logo' as const }] };
  const ok = { code: 'E', name: { fr: 'Change' }, color: '#123ABC', icon: 'ic1', active: true };

  it('accepts a valid service', () => expect(validate_service(ok, ctx)).toEqual({}));

  it('code: one or two capital letters, not taken by another service', () => {
    for (const code of ['e', 'ABC', 'A1', 'É']) expect(keys(validate_service({ ...ok, code }, ctx))).toEqual({ code: 'setup.services.code_format' });
    expect(keys(validate_service({ ...ok, code: 'A' }, ctx))).toEqual({ code: 'error.duplicate_code' });
    expect(validate_service({ ...ok, code: 'A' }, { ...ctx, self_id: 's1' })).toEqual({});
    expect(validate_service({ ...ok, code: 'EF' }, ctx)).toEqual({});
  });

  it('French name required; colour #RRGGBB; icon must be an icon asset', () => {
    expect(keys(validate_service({ ...ok, name: { fr: '', en: 'Change' }, color: 'red', icon: 'lg1' }, ctx))).toEqual({
      'name.fr': 'issue.required',
      color: 'issue.invalid_format',
      icon: 'issue.asset_kind',
    });
    expect(keys(validate_service({ ...ok, icon: 'gone' }, ctx))).toEqual({ icon: 'issue.asset_not_found' });
    expect(validate_service({ ...ok, color: '', icon: null }, ctx)).toEqual({});
  });
});

describe('priority category', () => {
  it('needs a French name and a weight from 1 to 10', () => {
    expect(validate_priority({ name: { fr: 'Seniors' }, weight: 10, active: true })).toEqual({});
    expect(keys(validate_priority({ name: { fr: '' }, weight: 0, active: true }))).toEqual({ 'name.fr': 'issue.required', weight: 'issue.out_of_range' });
    expect(keys(validate_priority({ name: { fr: 'x' }, weight: 2.5, active: true }))).toEqual({ weight: 'issue.out_of_range' });
  });
});

describe('counter', () => {
  const ctx = { counters: [{ id: 'c1', number: 1 }], services: [{ id: 's1' }, { id: 's2' }] };
  const ok = { number: 6, name: { fr: '' }, service_ids: ['s1'], active: true };

  it('accepts a counter with no name (the server names it)', () => expect(validate_counter(ok, ctx)).toEqual({}));

  it('number ≥ 1 and unique in the branch; at least one known service', () => {
    expect(keys(validate_counter({ ...ok, number: 0, service_ids: [] }, ctx))).toEqual({ number: 'issue.out_of_range_min', service_ids: 'setup.counters.services_required' });
    expect(keys(validate_counter({ ...ok, number: 1 }, ctx))).toEqual({ number: 'error.duplicate_number' });
    expect(validate_counter({ ...ok, number: 1 }, { ...ctx, self_id: 'c1' })).toEqual({});
    expect(keys(validate_counter({ ...ok, service_ids: ['s9'] }, ctx))).toEqual({ service_ids: 'issue.unknown_reference' });
  });

  it('a name in another language needs the French one', () => {
    expect(keys(validate_counter({ ...ok, name: { fr: '', en: 'Desk 6' } }, ctx))).toEqual({ 'name.fr': 'issue.required' });
  });
});

describe('user', () => {
  const counters = [
    { id: 'c1', branch_id: 'b1' },
    { id: 'e1', branch_id: 'b2' },
  ];
  const users = [{ id: 'u1', username: 'amina' }];
  const create = { mode: 'create' as const, actor: 'bank_admin' as const, users, counters };
  const agent: user_draft = { username: 'karim', display_name: 'Karim', role: 'agent', password: 'secret12', active: true, branch_ids: ['b1'], counter_id: 'c1' };

  it('accepts a valid agent', () => expect(validate_user(agent, create)).toEqual({}));

  it('username 3–64 and free; display name; password ≥ 8 on create', () => {
    expect(keys(validate_user({ ...agent, username: 'ab', display_name: ' ', password: '' }, create))).toEqual({
      username: 'issue.too_short',
      display_name: 'issue.required',
      password: 'issue.required',
    });
    expect(keys(validate_user({ ...agent, username: 'x'.repeat(65), password: 'short' }, create))).toEqual({ username: 'issue.too_long', password: 'issue.too_short' });
    expect(keys(validate_user({ ...agent, username: 'amina' }, create))).toEqual({ username: 'error.duplicate_username' });
  });

  it('on edit the username is not checked and the password is optional', () => {
    expect(validate_user({ ...agent, username: '', password: '' }, { ...create, mode: 'edit', self_id: 'u1' })).toEqual({});
    expect(keys(validate_user({ ...agent, password: '1234' }, { ...create, mode: 'edit' }))).toEqual({ password: 'issue.too_short' });
  });

  it('bank admins cannot grant bank_admin or superadmin; superadmins can', () => {
    expect(grantable_roles('bank_admin')).toEqual(['viewer', 'agent', 'branch_manager']);
    expect(grantable_roles('superadmin')).toEqual(['viewer', 'agent', 'branch_manager', 'bank_admin', 'superadmin']);
    expect(keys(validate_user({ ...agent, role: 'bank_admin', counter_id: null }, create))).toEqual({ role: 'error.forbidden' });
    expect(validate_user({ ...agent, role: 'bank_admin', counter_id: null }, { ...create, actor: 'superadmin' })).toEqual({});
    // A bank admin editing their own account keeps their role.
    expect(validate_user({ ...agent, role: 'bank_admin', branch_ids: [], counter_id: null }, { ...create, mode: 'edit', current_role: 'bank_admin' })).toEqual({});
    expect(can_manage_user('bank_admin', 'superadmin')).toBe(false);
    expect(can_manage_user('bank_admin', 'agent')).toBe(true);
    expect(can_manage_user('superadmin', 'bank_admin')).toBe(true);
    expect(can_manage_user('branch_manager', 'agent')).toBe(false);
  });

  it('roles below bank admin name their branches', () => {
    expect(keys(validate_user({ ...agent, branch_ids: [], counter_id: null }, create))).toEqual({ branch_ids: 'setup.users.branches_required' });
    expect(validate_user({ ...agent, role: 'superadmin', branch_ids: [], counter_id: null }, { ...create, actor: 'superadmin' })).toEqual({});
  });

  it("an agent's counter belongs to one of its branches", () => {
    expect(counters_for_branches(counters, ['b2']).map((c) => c.id)).toEqual(['e1']);
    expect(counters_for_branches(counters, []).map((c) => c.id)).toEqual(['c1', 'e1']);
    expect(keys(validate_user({ ...agent, counter_id: 'e1' }, create))).toEqual({ counter_id: 'setup.users.counter_outside_branches' });
    expect(validate_user({ ...agent, counter_id: null }, create)).toEqual({});
  });
});

describe('error_at', () => {
  it('finds an error at a path or under it', () => {
    const e = { 'service_ids.1': { key: 'a' }, code: { key: 'b' } };
    expect(error_at(e, 'service_ids')?.key).toBe('a');
    expect(error_at(e, 'code')?.key).toBe('b');
    expect(error_at(e, 'name')).toBeUndefined();
  });
});
