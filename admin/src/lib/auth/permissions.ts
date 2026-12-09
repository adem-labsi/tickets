// The role table of contract README §6, as data (research R5). The menu, the route guard and
// every action button use it; the server enforces the same rules. Full matrix:
// specs/002-admin-dashboard/contracts/routes-and-roles.md.
import type { asset_kind, role, setting_definition } from '$lib/api/types';

export const ROLES: readonly role[] = ['viewer', 'agent', 'branch_manager', 'bank_admin', 'superadmin'];

/** viewer < agent < branch_manager < bank_admin < superadmin */
export const RANK: Record<role, number> = { viewer: 0, agent: 1, branch_manager: 2, bank_admin: 3, superadmin: 4 };

const STAFF: readonly role[] = ['viewer', 'branch_manager', 'bank_admin', 'superadmin'];
const MANAGERS: readonly role[] = ['branch_manager', 'bank_admin', 'superadmin'];
const ADMINS: readonly role[] = ['bank_admin', 'superadmin'];
const SUPER: readonly role[] = ['superadmin'];

export const ACTIONS = {
  'live.view': STAFF,
  'ticket.cancel': MANAGERS,
  'queue.reset': MANAGERS,
  'setup.edit': ADMINS,
  'user.grantAdmin': SUPER,
  'settings.view': STAFF,
  'settings.edit': ADMINS,
  'texts.edit': ADMINS,
  'branding.edit': SUPER,
  'assets.edit': ADMINS,
  'voice.edit': ADMINS,
  'displays.view': MANAGERS,
  'displays.edit': MANAGERS,
  'ads.edit': MANAGERS,
  'stats.view': STAFF,
  'stats.byAgent': ADMINS,
  'audit.view': MANAGERS,
  'profile.export': ADMINS,
  'profile.import': ADMINS,
} as const satisfies Record<string, readonly role[]>;

export type action = keyof typeof ACTIONS;

export function can(role: role | null | undefined, action: action): boolean {
  return !!role && (ACTIONS[action] as readonly role[]).includes(role);
}

/** Pages of the dashboard, in menu order. `menu: false` pages are reachable but not listed. */
export interface route_def {
  path: string;
  /** dictionary key of the menu label */
  label: string;
  roles: readonly role[];
  menu: boolean;
  /** the page works on the selected branch (`?branch=` follows it) */
  branch_scoped: boolean;
}

export const ROUTES: readonly route_def[] = [
  { path: '/live', label: 'nav.live', roles: STAFF, menu: true, branch_scoped: true },
  { path: '/setup', label: 'nav.setup', roles: ADMINS, menu: true, branch_scoped: true },
  { path: '/settings', label: 'nav.settings', roles: STAFF, menu: true, branch_scoped: true },
  { path: '/branding', label: 'nav.branding', roles: ADMINS, menu: true, branch_scoped: true },
  { path: '/texts', label: 'nav.texts', roles: STAFF, menu: true, branch_scoped: true },
  { path: '/kiosk', label: 'nav.kiosk', roles: ADMINS, menu: true, branch_scoped: true },
  { path: '/ticket', label: 'nav.ticket', roles: ADMINS, menu: true, branch_scoped: true },
  { path: '/displays', label: 'nav.displays', roles: MANAGERS, menu: true, branch_scoped: true },
  { path: '/ads', label: 'nav.ads', roles: MANAGERS, menu: true, branch_scoped: true },
  { path: '/playlists', label: 'nav.playlists', roles: MANAGERS, menu: true, branch_scoped: true },
  { path: '/voice', label: 'nav.voice', roles: ADMINS, menu: true, branch_scoped: true },
  { path: '/stats', label: 'nav.stats', roles: STAFF, menu: true, branch_scoped: true },
  { path: '/audit', label: 'nav.audit', roles: MANAGERS, menu: true, branch_scoped: true },
  { path: '/profile', label: 'nav.profile', roles: ADMINS, menu: true, branch_scoped: false },
  { path: '/no-branch', label: 'nav.no_branch', roles: STAFF, menu: false, branch_scoped: false },
  { path: '/agent', label: 'nav.agent', roles: ['agent'], menu: false, branch_scoped: false },
];

export const PUBLIC_ROUTES = ['/login'] as const;

/** The page definition that owns a path (`/setup/users` → `/setup`), or undefined. */
export function route_of(path: string): route_def | undefined {
  const p = path.length > 1 ? path.replace(/\/+$/, '') : path;
  return ROUTES.find((r) => p === r.path || p.startsWith(r.path + '/'));
}

/**
 * May this role open this path? Paths the dashboard does not know are left to the router
 * (it shows "not found"), except for agents, who only have `/agent`.
 */
export function can_open(role: role | null | undefined, path: string): boolean {
  if (!role) return false;
  const r = route_of(path);
  if (!r) return role !== 'agent';
  return r.roles.includes(role);
}

export function menu_for(role: role | null | undefined): route_def[] {
  return ROUTES.filter((r) => r.menu && !!role && r.roles.includes(role));
}

export function rank_at_least(role: role, min: role): boolean {
  return RANK[role] >= RANK[min];
}

/** CR-6: may this role set or clear this setting? (`edit_role` absent = bank_admin) */
export function can_edit_setting(role: role | null | undefined, def: Pick<setting_definition, 'edit_role'>): boolean {
  return !!role && can(role, 'settings.edit') && rank_at_least(role, def.edit_role ?? 'bank_admin');
}

/**
 * CR-6: may this role upload or delete assets of this kind? The lowest `edit_role` among the
 * asset settings that accept the kind decides (bank_admin when none does, e.g. `icon`).
 */
export function can_edit_asset_kind(
  role: role | null | undefined,
  kind: asset_kind,
  definitions: readonly Pick<setting_definition, 'type' | 'asset_kinds' | 'edit_role'>[],
): boolean {
  if (!role || !can(role, 'assets.edit')) return false;
  const roles = definitions.filter((d) => d.type === 'asset' && d.asset_kinds?.includes(kind)).map((d) => d.edit_role ?? 'bank_admin');
  const needed = roles.length ? roles.reduce((a, b) => (RANK[a] <= RANK[b] ? a : b)) : 'bank_admin';
  return rank_at_least(role, needed);
}
