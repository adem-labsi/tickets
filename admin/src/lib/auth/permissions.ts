// The role table of contract README §6, as data (research R5). The menu, the route guard and
// every action button use it; the server enforces the same rules. Full matrix:
// specs/002-admin-dashboard/contracts/routes-and-roles.md.
import type { AssetKind, Role, SettingDefinition } from '$lib/api/types';

export const ROLES: readonly Role[] = ['viewer', 'agent', 'branch_manager', 'bank_admin', 'superadmin'];

/** viewer < agent < branch_manager < bank_admin < superadmin */
export const RANK: Record<Role, number> = { viewer: 0, agent: 1, branch_manager: 2, bank_admin: 3, superadmin: 4 };

const STAFF: readonly Role[] = ['viewer', 'branch_manager', 'bank_admin', 'superadmin'];
const MANAGERS: readonly Role[] = ['branch_manager', 'bank_admin', 'superadmin'];
const ADMINS: readonly Role[] = ['bank_admin', 'superadmin'];
const SUPER: readonly Role[] = ['superadmin'];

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
} as const satisfies Record<string, readonly Role[]>;

export type Action = keyof typeof ACTIONS;

export function can(role: Role | null | undefined, action: Action): boolean {
  return !!role && (ACTIONS[action] as readonly Role[]).includes(role);
}

/** Pages of the dashboard, in menu order. `menu: false` pages are reachable but not listed. */
export interface RouteDef {
  path: string;
  /** dictionary key of the menu label */
  label: string;
  roles: readonly Role[];
  menu: boolean;
  /** the page works on the selected branch (`?branch=` follows it) */
  branchScoped: boolean;
}

export const ROUTES: readonly RouteDef[] = [
  { path: '/live', label: 'nav.live', roles: STAFF, menu: true, branchScoped: true },
  { path: '/setup', label: 'nav.setup', roles: ADMINS, menu: true, branchScoped: true },
  { path: '/settings', label: 'nav.settings', roles: STAFF, menu: true, branchScoped: true },
  { path: '/branding', label: 'nav.branding', roles: ADMINS, menu: true, branchScoped: true },
  { path: '/texts', label: 'nav.texts', roles: STAFF, menu: true, branchScoped: true },
  { path: '/kiosk', label: 'nav.kiosk', roles: ADMINS, menu: true, branchScoped: true },
  { path: '/ticket', label: 'nav.ticket', roles: ADMINS, menu: true, branchScoped: true },
  { path: '/displays', label: 'nav.displays', roles: MANAGERS, menu: true, branchScoped: true },
  { path: '/ads', label: 'nav.ads', roles: MANAGERS, menu: true, branchScoped: true },
  { path: '/playlists', label: 'nav.playlists', roles: MANAGERS, menu: true, branchScoped: true },
  { path: '/voice', label: 'nav.voice', roles: ADMINS, menu: true, branchScoped: true },
  { path: '/stats', label: 'nav.stats', roles: STAFF, menu: true, branchScoped: true },
  { path: '/audit', label: 'nav.audit', roles: MANAGERS, menu: true, branchScoped: true },
  { path: '/profile', label: 'nav.profile', roles: ADMINS, menu: true, branchScoped: false },
  { path: '/no-branch', label: 'nav.noBranch', roles: STAFF, menu: false, branchScoped: false },
  { path: '/agent', label: 'nav.agent', roles: ['agent'], menu: false, branchScoped: false },
];

export const PUBLIC_ROUTES = ['/login'] as const;

/** The page definition that owns a path (`/setup/users` → `/setup`), or undefined. */
export function routeOf(path: string): RouteDef | undefined {
  const p = path.length > 1 ? path.replace(/\/+$/, '') : path;
  return ROUTES.find((r) => p === r.path || p.startsWith(r.path + '/'));
}

/**
 * May this role open this path? Paths the dashboard does not know are left to the router
 * (it shows "not found"), except for agents, who only have `/agent`.
 */
export function canOpen(role: Role | null | undefined, path: string): boolean {
  if (!role) return false;
  const r = routeOf(path);
  if (!r) return role !== 'agent';
  return r.roles.includes(role);
}

export function menuFor(role: Role | null | undefined): RouteDef[] {
  return ROUTES.filter((r) => r.menu && !!role && r.roles.includes(role));
}

export function rankAtLeast(role: Role, min: Role): boolean {
  return RANK[role] >= RANK[min];
}

/** CR-6: may this role set or clear this setting? (`editRole` absent = bank_admin) */
export function canEditSetting(role: Role | null | undefined, def: Pick<SettingDefinition, 'editRole'>): boolean {
  return !!role && can(role, 'settings.edit') && rankAtLeast(role, def.editRole ?? 'bank_admin');
}

/**
 * CR-6: may this role upload or delete assets of this kind? The lowest `editRole` among the
 * asset settings that accept the kind decides (bank_admin when none does, e.g. `icon`).
 */
export function canEditAssetKind(
  role: Role | null | undefined,
  kind: AssetKind,
  definitions: readonly Pick<SettingDefinition, 'type' | 'assetKinds' | 'editRole'>[],
): boolean {
  if (!role || !can(role, 'assets.edit')) return false;
  const roles = definitions.filter((d) => d.type === 'asset' && d.assetKinds?.includes(kind)).map((d) => d.editRole ?? 'bank_admin');
  const needed = roles.length ? roles.reduce((a, b) => (RANK[a] <= RANK[b] ? a : b)) : 'bank_admin';
  return rankAtLeast(role, needed);
}
