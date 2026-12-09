import { describe, expect, it, vi } from 'vitest';

// The session module imports SvelteKit runtime modules; only its pure rules are tested here.
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$app/paths', () => ({ base: '/admin' }));

const { branch_after_loss, current_path, landing, pick_branch, safe_next } = await import('../../src/lib/auth/session.svelte');

const branches = [{ id: 1 }, { id: 2 }, { id: 3 }];

describe('pick_branch', () => {
  it('prefers the URL, then this browser, then the first branch', () => {
    expect(pick_branch(branches, '2', '3')).toBe(2);
    expect(pick_branch(branches, null, '3')).toBe(3);
    expect(pick_branch(branches, null, null)).toBe(1);
  });

  it('ignores branches the user cannot reach', () => {
    expect(pick_branch([{ id: 1 }], '2', '2')).toBe(1);
  });

  it('gives null when the user has no branch', () => {
    expect(pick_branch([], '2', null)).toBeNull();
  });
});

describe('branch_after_loss', () => {
  it('keeps a branch that is still reachable', () => {
    expect(branch_after_loss(branches, branches, 2)).toBe(2);
  });
  it('moves to the next branch when the current one is gone', () => {
    expect(branch_after_loss(branches, [{ id: 1 }, { id: 3 }], 2)).toBe(3);
    expect(branch_after_loss(branches, [{ id: 1 }], 3)).toBe(1);
  });
  it('gives null when nothing is left', () => {
    expect(branch_after_loss(branches, [], 2)).toBeNull();
  });
});

describe('safe_next', () => {
  it('accepts dashboard paths only', () => {
    expect(safe_next('/settings/ui?branch=2')).toBe('/settings/ui?branch=2');
    for (const bad of ['https://evil.example', '//evil.example', '/\\evil', 'live', '', null, '/login', '/login?next=/x'])
      expect(safe_next(bad), String(bad)).toBeNull();
  });
});

describe('landing', () => {
  it('sends agents to /agent', () => {
    expect(landing({ role: 'agent' }, '/live', 1)).toBe('/agent');
  });
  it('returns to the page the user was on when it is allowed', () => {
    expect(landing({ role: 'bank_admin' }, '/setup/users?branch=2', 1)).toBe('/setup/users?branch=2');
  });
  it('ignores a page the role cannot open', () => {
    expect(landing({ role: 'viewer' }, '/setup/users', 1)).toBe('/live?branch=1');
  });
  it('goes to /no-branch without any branch', () => {
    expect(landing({ role: 'viewer' }, null, null)).toBe('/no-branch');
  });
});

describe('current_path', () => {
  it('drops the base path', () => {
    expect(current_path({ pathname: '/admin/live', search: '?branch=br_east' })).toBe('/live?branch=br_east');
    expect(current_path({ pathname: '/admin', search: '' })).toBe('/');
  });
});
