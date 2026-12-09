import { describe, expect, it, vi } from 'vitest';

// The session module imports SvelteKit runtime modules; only its pure rules are tested here.
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$app/paths', () => ({ base: '/admin' }));

const { branch_after_loss, current_path, landing, pick_branch, safe_next } = await import('../../src/lib/auth/session.svelte');

const branches = [{ id: 'br_central' }, { id: 'br_east' }, { id: 'br_west' }];

describe('pick_branch', () => {
  it('prefers the URL, then this browser, then the first branch', () => {
    expect(pick_branch(branches, 'br_east', 'br_west')).toBe('br_east');
    expect(pick_branch(branches, null, 'br_west')).toBe('br_west');
    expect(pick_branch(branches, null, null)).toBe('br_central');
  });

  it('ignores branches the user cannot reach', () => {
    expect(pick_branch([{ id: 'br_central' }], 'br_east', 'br_east')).toBe('br_central');
  });

  it('gives null when the user has no branch', () => {
    expect(pick_branch([], 'br_east', null)).toBeNull();
  });
});

describe('branch_after_loss', () => {
  it('keeps a branch that is still reachable', () => {
    expect(branch_after_loss(branches, branches, 'br_east')).toBe('br_east');
  });
  it('moves to the next branch when the current one is gone', () => {
    expect(branch_after_loss(branches, [{ id: 'br_central' }, { id: 'br_west' }], 'br_east')).toBe('br_west');
    expect(branch_after_loss(branches, [{ id: 'br_central' }], 'br_west')).toBe('br_central');
  });
  it('gives null when nothing is left', () => {
    expect(branch_after_loss(branches, [], 'br_east')).toBeNull();
  });
});

describe('safe_next', () => {
  it('accepts dashboard paths only', () => {
    expect(safe_next('/settings/ui?branch=br_east')).toBe('/settings/ui?branch=br_east');
    for (const bad of ['https://evil.example', '//evil.example', '/\\evil', 'live', '', null, '/login', '/login?next=/x'])
      expect(safe_next(bad), String(bad)).toBeNull();
  });
});

describe('landing', () => {
  it('sends agents to /agent', () => {
    expect(landing({ role: 'agent' }, '/live', 'br_central')).toBe('/agent');
  });
  it('returns to the page the user was on when it is allowed', () => {
    expect(landing({ role: 'bank_admin' }, '/setup/users?branch=br_east', 'br_central')).toBe('/setup/users?branch=br_east');
  });
  it('ignores a page the role cannot open', () => {
    expect(landing({ role: 'viewer' }, '/setup/users', 'br_central')).toBe('/live?branch=br_central');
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
