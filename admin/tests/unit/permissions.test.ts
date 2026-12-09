import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { role, setting_definition } from '../../src/lib/api/types';
import { ACTIONS, can, can_edit_asset_kind, can_edit_setting, can_open, menu_for, type action } from '../../src/lib/auth/permissions';

const roles: role[] = ['viewer', 'branch_manager', 'bank_admin', 'superadmin'];

// The "Pages" table of routes-and-roles.md: route → [viewer, branch_manager, bank_admin, superadmin].
const PAGES: Record<string, [boolean, boolean, boolean, boolean]> = {
  '/live': [true, true, true, true],
  '/setup/branches': [false, false, true, true],
  '/setup/services': [false, false, true, true],
  '/setup/priorities': [false, false, true, true],
  '/setup/counters': [false, false, true, true],
  '/setup/users': [false, false, true, true],
  '/settings/missed_call': [true, true, true, true],
  '/branding': [false, false, true, true],
  '/branding/library': [false, false, true, true],
  '/texts': [true, true, true, true],
  '/kiosk': [false, false, true, true],
  '/ticket': [false, false, true, true],
  '/displays': [false, true, true, true],
  '/ads': [false, true, true, true],
  '/playlists': [false, true, true, true],
  '/voice': [false, false, true, true],
  '/stats': [true, true, true, true],
  '/audit': [false, true, true, true],
  '/profile': [false, false, true, true],
  '/no-branch': [true, true, true, true],
  '/agent': [false, false, false, false],
};

// The "Actions inside pages" table.
const ACTION_TABLE: Record<action, [boolean, boolean, boolean, boolean]> = {
  'live.view': [true, true, true, true],
  'ticket.cancel': [false, true, true, true],
  'queue.reset': [false, true, true, true],
  'setup.edit': [false, false, true, true],
  'user.grantAdmin': [false, false, false, true],
  'settings.view': [true, true, true, true],
  'settings.edit': [false, false, true, true],
  'texts.edit': [false, false, true, true],
  'branding.edit': [false, false, false, true],
  'assets.edit': [false, false, true, true],
  'voice.edit': [false, false, true, true],
  'displays.view': [false, true, true, true],
  'displays.edit': [false, true, true, true],
  'ads.edit': [false, true, true, true],
  'stats.view': [true, true, true, true],
  'stats.byAgent': [false, false, true, true],
  'audit.view': [false, true, true, true],
  'profile.export': [false, false, true, true],
  'profile.import': [false, false, true, true],
};

describe('pages', () => {
  for (const [path, allowed] of Object.entries(PAGES))
    it(path, () => {
      expect(roles.map((r) => can_open(r, path))).toEqual(allowed);
    });

  it('agents open only /agent', () => {
    expect(can_open('agent', '/agent')).toBe(true);
    for (const p of Object.keys(PAGES).filter((p) => p !== '/agent')) expect(can_open('agent', p), p).toBe(false);
    expect(can_open('agent', '/unknown')).toBe(false);
    expect(menu_for('agent')).toEqual([]);
  });

  it('nobody signed in opens nothing', () => {
    expect(can_open(null, '/live')).toBe(false);
  });

  it('every route of routes-and-roles.md is in the table', () => {
    const md = readFileSync(resolve(__dirname, '../../../specs/002-admin-dashboard/contracts/routes-and-roles.md'), 'utf8');
    const routes = [...md.matchAll(/^\| `(\/[a-z\-/[\]]+)`/gm)].map((m) => m[1]!).filter((r) => r !== '/login');
    expect(routes.length).toBeGreaterThan(15);
    for (const r of routes) {
      const probe = r.replace('[group]', 'missed_call').replace(/^\/setup\/ branches.*/, '/setup/branches');
      expect(Object.keys(PAGES), r).toContain(probe);
    }
  });

  it('a viewer menu has no editing section', () => {
    expect(menu_for('viewer').map((r) => r.path)).toEqual(['/live', '/settings', '/texts', '/stats']);
  });
});

describe('actions', () => {
  it('has exactly the actions of data-model.md §2', () => {
    expect(Object.keys(ACTIONS).sort()).toEqual(Object.keys(ACTION_TABLE).sort());
  });
  for (const [action, allowed] of Object.entries(ACTION_TABLE))
    it(action, () => {
      expect(roles.map((r) => can(r, action as action))).toEqual(allowed);
      expect(can('agent', action as action)).toBe(false);
    });
});

describe('field-level rights (CR-6)', () => {
  const settings = JSON.parse(readFileSync(resolve(__dirname, '../../../contracts/settings.json'), 'utf8')) as {
    settings: setting_definition[];
  };
  const defs = settings.settings;
  const def = (key: string) => defs.find((d) => d.key === key)!;

  it('the bank look is superadmin only', () => {
    for (const key of ['brand.name', 'theme.primary', 'ticket.logo']) {
      expect(can_edit_setting('superadmin', def(key)), key).toBe(true);
      expect(can_edit_setting('bank_admin', def(key)), key).toBe(false);
    }
  });

  it('other settings are bank_admin and above', () => {
    expect(can_edit_setting('bank_admin', def('ticket.header_text'))).toBe(true);
    expect(can_edit_setting('bank_admin', def('kiosk.template'))).toBe(true);
    expect(can_edit_setting('branch_manager', def('kiosk.template'))).toBe(false);
    expect(can_edit_setting('viewer', def('missed_call.grace_minutes'))).toBe(false);
  });

  it('asset kinds follow the settings that use them', () => {
    for (const kind of ['logo', 'logoMono', 'background', 'font', 'ticketLogo'] as const) {
      expect(can_edit_asset_kind('bank_admin', kind, defs), kind).toBe(false);
      expect(can_edit_asset_kind('superadmin', kind, defs), kind).toBe(true);
    }
    for (const kind of ['icon', 'voicePack'] as const) expect(can_edit_asset_kind('bank_admin', kind, defs), kind).toBe(true);
    expect(can_edit_asset_kind('branch_manager', 'icon', defs)).toBe(false);
  });
});
