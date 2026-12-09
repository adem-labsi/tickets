// data-model §4: what the setup forms check before sending.
import { describe, expect, it } from 'vitest';
import {
  canManageUser,
  cleanI18n,
  countersForBranches,
  errorAt,
  grantableRoles,
  timezones,
  validateBranch,
  validateCounter,
  validatePriority,
  validateService,
  validateUser,
  type UserDraft,
} from '../../src/lib/setup/validate';

const keys = (e: Record<string, { key: string }>) => Object.fromEntries(Object.entries(e).map(([k, v]) => [k, v.key]));

describe('cleanI18n', () => {
  it('trims, drops empty languages and needs French', () => {
    expect(cleanI18n({ fr: ' Retrait ', en: '  ', ar: 'سحب' })).toEqual({ fr: 'Retrait', ar: 'سحب' });
    expect(cleanI18n({ fr: ' ', en: 'Cash' })).toBeNull();
  });
});

describe('branch', () => {
  const ctx = { branches: [{ id: 'b1', code: 'AG-001' }], timezones: ['Africa/Algiers', 'UTC'] };
  const ok = { code: 'AG-003', name: { fr: 'Ouest' }, timezone: 'Africa/Algiers', active: true };

  it('accepts a valid branch', () => expect(validateBranch(ok, ctx)).toEqual({}));

  it('needs a unique code of at most 16 characters, a French name and a known timezone', () => {
    expect(keys(validateBranch({ ...ok, code: 'AG-001', name: { fr: '' }, timezone: 'Mars/Olympus' }, ctx))).toEqual({
      code: 'error.duplicate_code',
      'name.fr': 'issue.required',
      timezone: 'issue.invalid_format',
    });
    expect(keys(validateBranch({ ...ok, code: 'X'.repeat(17) }, ctx))).toEqual({ code: 'issue.too_long' });
    expect(keys(validateBranch({ ...ok, code: ' ', timezone: '' }, ctx))).toEqual({ code: 'issue.required', timezone: 'issue.required' });
  });

  it('keeps its own code when edited', () => expect(validateBranch({ ...ok, code: 'AG-001' }, { ...ctx, selfId: 'b1' })).toEqual({}));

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

  it('accepts a valid service', () => expect(validateService(ok, ctx)).toEqual({}));

  it('code: one or two capital letters, not taken by another service', () => {
    for (const code of ['e', 'ABC', 'A1', 'É']) expect(keys(validateService({ ...ok, code }, ctx))).toEqual({ code: 'setup.services.codeFormat' });
    expect(keys(validateService({ ...ok, code: 'A' }, ctx))).toEqual({ code: 'error.duplicate_code' });
    expect(validateService({ ...ok, code: 'A' }, { ...ctx, selfId: 's1' })).toEqual({});
    expect(validateService({ ...ok, code: 'EF' }, ctx)).toEqual({});
  });

  it('French name required; colour #RRGGBB; icon must be an icon asset', () => {
    expect(keys(validateService({ ...ok, name: { fr: '', en: 'Change' }, color: 'red', icon: 'lg1' }, ctx))).toEqual({
      'name.fr': 'issue.required',
      color: 'issue.invalid_format',
      icon: 'issue.asset_kind',
    });
    expect(keys(validateService({ ...ok, icon: 'gone' }, ctx))).toEqual({ icon: 'issue.asset_not_found' });
    expect(validateService({ ...ok, color: '', icon: null }, ctx)).toEqual({});
  });
});

describe('priority category', () => {
  it('needs a French name and a weight from 1 to 10', () => {
    expect(validatePriority({ name: { fr: 'Seniors' }, weight: 10, active: true })).toEqual({});
    expect(keys(validatePriority({ name: { fr: '' }, weight: 0, active: true }))).toEqual({ 'name.fr': 'issue.required', weight: 'issue.out_of_range' });
    expect(keys(validatePriority({ name: { fr: 'x' }, weight: 2.5, active: true }))).toEqual({ weight: 'issue.out_of_range' });
  });
});

describe('counter', () => {
  const ctx = { counters: [{ id: 'c1', number: 1 }], services: [{ id: 's1' }, { id: 's2' }] };
  const ok = { number: 6, name: { fr: '' }, serviceIds: ['s1'], active: true };

  it('accepts a counter with no name (the server names it)', () => expect(validateCounter(ok, ctx)).toEqual({}));

  it('number ≥ 1 and unique in the branch; at least one known service', () => {
    expect(keys(validateCounter({ ...ok, number: 0, serviceIds: [] }, ctx))).toEqual({ number: 'issue.out_of_range_min', serviceIds: 'setup.counters.servicesRequired' });
    expect(keys(validateCounter({ ...ok, number: 1 }, ctx))).toEqual({ number: 'error.duplicate_number' });
    expect(validateCounter({ ...ok, number: 1 }, { ...ctx, selfId: 'c1' })).toEqual({});
    expect(keys(validateCounter({ ...ok, serviceIds: ['s9'] }, ctx))).toEqual({ serviceIds: 'issue.unknown_reference' });
  });

  it('a name in another language needs the French one', () => {
    expect(keys(validateCounter({ ...ok, name: { fr: '', en: 'Desk 6' } }, ctx))).toEqual({ 'name.fr': 'issue.required' });
  });
});

describe('user', () => {
  const counters = [
    { id: 'c1', branchId: 'b1' },
    { id: 'e1', branchId: 'b2' },
  ];
  const users = [{ id: 'u1', username: 'amina' }];
  const create = { mode: 'create' as const, actor: 'bank_admin' as const, users, counters };
  const agent: UserDraft = { username: 'karim', displayName: 'Karim', role: 'agent', password: 'secret12', active: true, branchIds: ['b1'], counterId: 'c1' };

  it('accepts a valid agent', () => expect(validateUser(agent, create)).toEqual({}));

  it('username 3–64 and free; display name; password ≥ 8 on create', () => {
    expect(keys(validateUser({ ...agent, username: 'ab', displayName: ' ', password: '' }, create))).toEqual({
      username: 'issue.too_short',
      displayName: 'issue.required',
      password: 'issue.required',
    });
    expect(keys(validateUser({ ...agent, username: 'x'.repeat(65), password: 'short' }, create))).toEqual({ username: 'issue.too_long', password: 'issue.too_short' });
    expect(keys(validateUser({ ...agent, username: 'amina' }, create))).toEqual({ username: 'error.duplicate_username' });
  });

  it('on edit the username is not checked and the password is optional', () => {
    expect(validateUser({ ...agent, username: '', password: '' }, { ...create, mode: 'edit', selfId: 'u1' })).toEqual({});
    expect(keys(validateUser({ ...agent, password: '1234' }, { ...create, mode: 'edit' }))).toEqual({ password: 'issue.too_short' });
  });

  it('bank admins cannot grant bank_admin or superadmin; superadmins can', () => {
    expect(grantableRoles('bank_admin')).toEqual(['viewer', 'agent', 'branch_manager']);
    expect(grantableRoles('superadmin')).toEqual(['viewer', 'agent', 'branch_manager', 'bank_admin', 'superadmin']);
    expect(keys(validateUser({ ...agent, role: 'bank_admin', counterId: null }, create))).toEqual({ role: 'error.forbidden' });
    expect(validateUser({ ...agent, role: 'bank_admin', counterId: null }, { ...create, actor: 'superadmin' })).toEqual({});
    // A bank admin editing their own account keeps their role.
    expect(validateUser({ ...agent, role: 'bank_admin', branchIds: [], counterId: null }, { ...create, mode: 'edit', currentRole: 'bank_admin' })).toEqual({});
    expect(canManageUser('bank_admin', 'superadmin')).toBe(false);
    expect(canManageUser('bank_admin', 'agent')).toBe(true);
    expect(canManageUser('superadmin', 'bank_admin')).toBe(true);
    expect(canManageUser('branch_manager', 'agent')).toBe(false);
  });

  it('roles below bank admin name their branches', () => {
    expect(keys(validateUser({ ...agent, branchIds: [], counterId: null }, create))).toEqual({ branchIds: 'setup.users.branchesRequired' });
    expect(validateUser({ ...agent, role: 'superadmin', branchIds: [], counterId: null }, { ...create, actor: 'superadmin' })).toEqual({});
  });

  it("an agent's counter belongs to one of its branches", () => {
    expect(countersForBranches(counters, ['b2']).map((c) => c.id)).toEqual(['e1']);
    expect(countersForBranches(counters, []).map((c) => c.id)).toEqual(['c1', 'e1']);
    expect(keys(validateUser({ ...agent, counterId: 'e1' }, create))).toEqual({ counterId: 'setup.users.counterOutsideBranches' });
    expect(validateUser({ ...agent, counterId: null }, create)).toEqual({});
  });
});

describe('errorAt', () => {
  it('finds an error at a path or under it', () => {
    const e = { 'serviceIds.1': { key: 'a' }, code: { key: 'b' } };
    expect(errorAt(e, 'serviceIds')?.key).toBe('a');
    expect(errorAt(e, 'code')?.key).toBe('b');
    expect(errorAt(e, 'name')).toBeUndefined();
  });
});
