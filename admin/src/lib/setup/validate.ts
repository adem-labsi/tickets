// Client checks of the setup forms (data-model §4), run before anything is sent. The server
// checks the same rules; its answers are mapped onto the same fields by `field_errors.ts`.
// Every function returns `path → message`, with paths named as the server names them (CR-1).
import type { asset, branch_t, counter, i18n_text, role, service } from '$lib/api/types';
import { can, ROLES } from '$lib/auth/permissions';
import { issue_message, type message } from '$lib/i18n/errors';

export type field_errors_t = Record<string, message>;

/** Text in up to three languages while it is being typed (`fr` may still be empty). */
export interface i18n_draft {
  fr: string;
  en?: string;
  ar?: string;
}

const issue = (code: string, params?: Record<string, unknown>): message => issue_message({ code: code as never, params });
const blank = (s: string | null | undefined) => !s || !s.trim();

/** Trimmed text with empty languages left out; null when even French is empty. */
export function clean_i18n(d: i18n_draft | null | undefined): i18n_text | null {
  if (!d || blank(d.fr)) return null;
  const out: i18n_text = { fr: d.fr.trim() };
  if (!blank(d.en)) out.en = d.en!.trim();
  if (!blank(d.ar)) out.ar = d.ar!.trim();
  return out;
}

function require_fr(errors: field_errors_t, path: string, d: i18n_draft | null | undefined): void {
  if (blank(d?.fr)) errors[`${path}.fr`] = issue('required');
}

// ------------------------------------------------------------------ branch

export interface branch_draft {
  code: string;
  name: i18n_draft;
  timezone: string;
  active: boolean;
}

export const BRANCH_CODE_MAX = 16;

export function validate_branch(d: branch_draft, ctx: { branches: readonly Pick<branch_t, 'id' | 'code'>[]; self_id?: number; timezones: readonly string[] }): field_errors_t {
  const e: field_errors_t = {};
  const code = d.code.trim();
  if (!code) e.code = issue('required');
  else if (code.length > BRANCH_CODE_MAX) e.code = issue('too_long', { max_length: BRANCH_CODE_MAX });
  else if (ctx.branches.some((b) => b.code === code && b.id !== ctx.self_id)) e.code = { key: 'error.duplicate_code' };
  require_fr(e, 'name', d.name);
  if (!d.timezone) e.timezone = issue('required');
  else if (!ctx.timezones.includes(d.timezone)) e.timezone = issue('invalid_format', { format: 'timezone' });
  return e;
}

/** IANA zones the browser knows, plus the ones already in use (they stay selectable). */
export function timezones(in_use: readonly string[] = []): string[] {
  let list: string[] = [];
  try {
    list = (Intl as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('time_zone') ?? [];
  } catch {
    list = [];
  }
  return [...new Set([...list, 'UTC', ...in_use.filter(Boolean)])].sort();
}

// ------------------------------------------------------------------ service

export interface service_draft {
  code: string;
  name: i18n_draft;
  color: string;
  icon: number | null;
  active: boolean;
}

export const SERVICE_CODE = /^[A-Z]{1,2}$/;
export const COLOR = /^#[0-9A-Fa-f]{6}$/;

export function validate_service(d: service_draft, ctx: { services: readonly Pick<service, 'id' | 'code'>[]; self_id?: number; assets: readonly Pick<asset, 'id' | 'kind'>[] }): field_errors_t {
  const e: field_errors_t = {};
  if (!d.code) e.code = issue('required');
  else if (!SERVICE_CODE.test(d.code)) e.code = { key: 'setup.services.code_format' };
  else if (ctx.services.some((s) => s.code === d.code && s.id !== ctx.self_id)) e.code = { key: 'error.duplicate_code' };
  require_fr(e, 'name', d.name);
  if (d.color && !COLOR.test(d.color)) e.color = issue('invalid_format', { format: '#RRGGBB' });
  if (d.icon) {
    const a = ctx.assets.find((x) => x.id === d.icon);
    if (!a) e.icon = issue('asset_not_found');
    else if (a.kind !== 'icon') e.icon = issue('asset_kind', { allowed: ['icon'] });
  }
  return e;
}

// ------------------------------------------------------------------ priority category

export interface priority_draft {
  name: i18n_draft;
  weight: number;
  active: boolean;
}

export const WEIGHT_MIN = 1;
export const WEIGHT_MAX = 10;

export function validate_priority(d: priority_draft): field_errors_t {
  const e: field_errors_t = {};
  require_fr(e, 'name', d.name);
  if (!Number.isInteger(d.weight) || d.weight < WEIGHT_MIN || d.weight > WEIGHT_MAX) e.weight = issue('out_of_range', { min: WEIGHT_MIN, max: WEIGHT_MAX });
  return e;
}

// ------------------------------------------------------------------ counter

export interface counter_draft {
  number: number;
  name: i18n_draft;
  service_ids: number[];
  active: boolean;
}

export function validate_counter(d: counter_draft, ctx: { counters: readonly Pick<counter, 'id' | 'number'>[]; self_id?: number; services: readonly Pick<service, 'id'>[] }): field_errors_t {
  const e: field_errors_t = {};
  if (!Number.isInteger(d.number) || d.number < 1) e.number = issue('out_of_range', { min: 1 });
  else if (ctx.counters.some((c) => c.number === d.number && c.id !== ctx.self_id)) e.number = { key: 'error.duplicate_number' };
  // The name is optional (the server names it after the number), but French comes first.
  if (blank(d.name.fr) && (!blank(d.name.en) || !blank(d.name.ar))) e['name.fr'] = issue('required');
  if (d.service_ids.length === 0) e.service_ids = { key: 'setup.counters.services_required' };
  else if (d.service_ids.some((id) => !ctx.services.some((s) => s.id === id))) e.service_ids = issue('unknown_reference', { entity: 'service' });
  return e;
}

// ------------------------------------------------------------------ user

export interface user_draft {
  username: string;
  display_name: string;
  role: role;
  password: string;
  active: boolean;
  branch_ids: number[];
  counter_id: number | null;
}

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 64;
export const PASSWORD_MIN = 8;

/** Roles the dashboard can give (agents included: the counter UI is theirs). */
export function grantable_roles(actor: role | null | undefined): role[] {
  const all = ROLES.filter((r) => r !== 'bank_admin' && r !== 'superadmin');
  return can(actor, 'user.grantAdmin') ? [...ROLES] : all;
}

/** May `actor` edit or delete an account that has `target`'s role? Only if they could grant it. */
export function can_manage_user(actor: role | null | undefined, target: role): boolean {
  return can(actor, 'setup.edit') && grantable_roles(actor).includes(target);
}

/** Roles that reach every branch with an empty list; others must name their branches. */
export const ALL_BRANCH_ROLES: readonly role[] = ['bank_admin', 'superadmin'];

/** Counters an account may sit at: those of its branches (every branch when the list is empty). */
export function counters_for_branches<C extends Pick<counter, 'branch_id'>>(counters: readonly C[], branch_ids: readonly number[]): C[] {
  return branch_ids.length ? counters.filter((c) => branch_ids.includes(c.branch_id)) : [...counters];
}

export function validate_user(
  d: user_draft,
  ctx: {
    mode: 'create' | 'edit';
    actor: role | null | undefined;
    users: readonly { id: number; username: string }[];
    self_id?: number;
    /** On edit, the account's role now: keeping it is always allowed (an admin editing themself). */
    current_role?: role;
    counters: readonly Pick<counter, 'id' | 'branch_id'>[];
  },
): field_errors_t {
  const e: field_errors_t = {};
  if (ctx.mode === 'create') {
    const u = d.username.trim();
    if (!u) e.username = issue('required');
    else if (u.length < USERNAME_MIN) e.username = issue('too_short', { minLength: USERNAME_MIN });
    else if (u.length > USERNAME_MAX) e.username = issue('too_long', { max_length: USERNAME_MAX });
    else if (ctx.users.some((x) => x.username === u && x.id !== ctx.self_id)) e.username = { key: 'error.duplicate_username' };
  }
  if (blank(d.display_name)) e.display_name = issue('required');
  if (d.role !== ctx.current_role && !grantable_roles(ctx.actor).includes(d.role)) e.role = { key: 'error.forbidden' };
  if (ctx.mode === 'create' && !d.password) e.password = issue('required');
  else if (d.password && d.password.length < PASSWORD_MIN) e.password = issue('too_short', { minLength: PASSWORD_MIN });
  if (!ALL_BRANCH_ROLES.includes(d.role) && d.branch_ids.length === 0) e.branch_ids = { key: 'setup.users.branches_required' };
  if (d.role === 'agent' && d.counter_id && !counters_for_branches(ctx.counters, d.branch_ids).some((c) => c.id === d.counter_id)) {
    e.counter_id = { key: 'setup.users.counter_outside_branches' };
  }
  return e;
}

/** First error at `path` or under it (`service_ids` also shows `service_ids.2`). */
export function error_at(errors: field_errors_t, path: string): message | undefined {
  if (errors[path]) return errors[path];
  const key = Object.keys(errors).find((k) => k.startsWith(path + '.'));
  return key ? errors[key] : undefined;
}

export const has_errors = (e: field_errors_t) => Object.keys(e).length > 0;
