// Client checks of the setup forms (data-model §4), run before anything is sent. The server
// checks the same rules; its answers are mapped onto the same fields by `fieldErrors.ts`.
// Every function returns `path → message`, with paths named as the server names them (CR-1).
import type { Asset, Branch, Counter, I18nText, Role, Service } from '$lib/api/types';
import { can, ROLES } from '$lib/auth/permissions';
import { issueMessage, type Message } from '$lib/i18n/errors';

export type FieldErrors = Record<string, Message>;

/** Text in up to three languages while it is being typed (`fr` may still be empty). */
export interface I18nDraft {
  fr: string;
  en?: string;
  ar?: string;
}

const issue = (code: string, params?: Record<string, unknown>): Message => issueMessage({ code: code as never, params });
const blank = (s: string | null | undefined) => !s || !s.trim();

/** Trimmed text with empty languages left out; null when even French is empty. */
export function cleanI18n(d: I18nDraft | null | undefined): I18nText | null {
  if (!d || blank(d.fr)) return null;
  const out: I18nText = { fr: d.fr.trim() };
  if (!blank(d.en)) out.en = d.en!.trim();
  if (!blank(d.ar)) out.ar = d.ar!.trim();
  return out;
}

function requireFr(errors: FieldErrors, path: string, d: I18nDraft | null | undefined): void {
  if (blank(d?.fr)) errors[`${path}.fr`] = issue('required');
}

// ------------------------------------------------------------------ branch

export interface BranchDraft {
  code: string;
  name: I18nDraft;
  timezone: string;
  active: boolean;
}

export const BRANCH_CODE_MAX = 16;

export function validateBranch(d: BranchDraft, ctx: { branches: readonly Pick<Branch, 'id' | 'code'>[]; selfId?: string; timezones: readonly string[] }): FieldErrors {
  const e: FieldErrors = {};
  const code = d.code.trim();
  if (!code) e.code = issue('required');
  else if (code.length > BRANCH_CODE_MAX) e.code = issue('too_long', { maxLength: BRANCH_CODE_MAX });
  else if (ctx.branches.some((b) => b.code === code && b.id !== ctx.selfId)) e.code = { key: 'error.duplicate_code' };
  requireFr(e, 'name', d.name);
  if (!d.timezone) e.timezone = issue('required');
  else if (!ctx.timezones.includes(d.timezone)) e.timezone = issue('invalid_format', { format: 'timezone' });
  return e;
}

/** IANA zones the browser knows, plus the ones already in use (they stay selectable). */
export function timezones(inUse: readonly string[] = []): string[] {
  let list: string[] = [];
  try {
    list = (Intl as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  } catch {
    list = [];
  }
  return [...new Set([...list, 'UTC', ...inUse.filter(Boolean)])].sort();
}

// ------------------------------------------------------------------ service

export interface ServiceDraft {
  code: string;
  name: I18nDraft;
  color: string;
  icon: string | null;
  active: boolean;
}

export const SERVICE_CODE = /^[A-Z]{1,2}$/;
export const COLOR = /^#[0-9A-Fa-f]{6}$/;

export function validateService(d: ServiceDraft, ctx: { services: readonly Pick<Service, 'id' | 'code'>[]; selfId?: string; assets: readonly Pick<Asset, 'id' | 'kind'>[] }): FieldErrors {
  const e: FieldErrors = {};
  if (!d.code) e.code = issue('required');
  else if (!SERVICE_CODE.test(d.code)) e.code = { key: 'setup.services.codeFormat' };
  else if (ctx.services.some((s) => s.code === d.code && s.id !== ctx.selfId)) e.code = { key: 'error.duplicate_code' };
  requireFr(e, 'name', d.name);
  if (d.color && !COLOR.test(d.color)) e.color = issue('invalid_format', { format: '#RRGGBB' });
  if (d.icon) {
    const a = ctx.assets.find((x) => x.id === d.icon);
    if (!a) e.icon = issue('asset_not_found');
    else if (a.kind !== 'icon') e.icon = issue('asset_kind', { allowed: ['icon'] });
  }
  return e;
}

// ------------------------------------------------------------------ priority category

export interface PriorityDraft {
  name: I18nDraft;
  weight: number;
  active: boolean;
}

export const WEIGHT_MIN = 1;
export const WEIGHT_MAX = 10;

export function validatePriority(d: PriorityDraft): FieldErrors {
  const e: FieldErrors = {};
  requireFr(e, 'name', d.name);
  if (!Number.isInteger(d.weight) || d.weight < WEIGHT_MIN || d.weight > WEIGHT_MAX) e.weight = issue('out_of_range', { min: WEIGHT_MIN, max: WEIGHT_MAX });
  return e;
}

// ------------------------------------------------------------------ counter

export interface CounterDraft {
  number: number;
  name: I18nDraft;
  serviceIds: string[];
  active: boolean;
}

export function validateCounter(d: CounterDraft, ctx: { counters: readonly Pick<Counter, 'id' | 'number'>[]; selfId?: string; services: readonly Pick<Service, 'id'>[] }): FieldErrors {
  const e: FieldErrors = {};
  if (!Number.isInteger(d.number) || d.number < 1) e.number = issue('out_of_range', { min: 1 });
  else if (ctx.counters.some((c) => c.number === d.number && c.id !== ctx.selfId)) e.number = { key: 'error.duplicate_number' };
  // The name is optional (the server names it after the number), but French comes first.
  if (blank(d.name.fr) && (!blank(d.name.en) || !blank(d.name.ar))) e['name.fr'] = issue('required');
  if (d.serviceIds.length === 0) e.serviceIds = { key: 'setup.counters.servicesRequired' };
  else if (d.serviceIds.some((id) => !ctx.services.some((s) => s.id === id))) e.serviceIds = issue('unknown_reference', { entity: 'service' });
  return e;
}

// ------------------------------------------------------------------ user

export interface UserDraft {
  username: string;
  displayName: string;
  role: Role;
  password: string;
  active: boolean;
  branchIds: string[];
  counterId: string | null;
}

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 64;
export const PASSWORD_MIN = 8;

/** Roles the dashboard can give (agents included: the counter UI is theirs). */
export function grantableRoles(actor: Role | null | undefined): Role[] {
  const all = ROLES.filter((r) => r !== 'bank_admin' && r !== 'superadmin');
  return can(actor, 'user.grantAdmin') ? [...ROLES] : all;
}

/** May `actor` edit or delete an account that has `target`'s role? Only if they could grant it. */
export function canManageUser(actor: Role | null | undefined, target: Role): boolean {
  return can(actor, 'setup.edit') && grantableRoles(actor).includes(target);
}

/** Roles that reach every branch with an empty list; others must name their branches. */
export const ALL_BRANCH_ROLES: readonly Role[] = ['bank_admin', 'superadmin'];

/** Counters an account may sit at: those of its branches (every branch when the list is empty). */
export function countersForBranches<C extends Pick<Counter, 'branchId'>>(counters: readonly C[], branchIds: readonly string[]): C[] {
  return branchIds.length ? counters.filter((c) => branchIds.includes(c.branchId)) : [...counters];
}

export function validateUser(
  d: UserDraft,
  ctx: {
    mode: 'create' | 'edit';
    actor: Role | null | undefined;
    users: readonly { id: string; username: string }[];
    selfId?: string;
    /** On edit, the account's role now: keeping it is always allowed (an admin editing themself). */
    currentRole?: Role;
    counters: readonly Pick<Counter, 'id' | 'branchId'>[];
  },
): FieldErrors {
  const e: FieldErrors = {};
  if (ctx.mode === 'create') {
    const u = d.username.trim();
    if (!u) e.username = issue('required');
    else if (u.length < USERNAME_MIN) e.username = issue('too_short', { minLength: USERNAME_MIN });
    else if (u.length > USERNAME_MAX) e.username = issue('too_long', { maxLength: USERNAME_MAX });
    else if (ctx.users.some((x) => x.username === u && x.id !== ctx.selfId)) e.username = { key: 'error.duplicate_username' };
  }
  if (blank(d.displayName)) e.displayName = issue('required');
  if (d.role !== ctx.currentRole && !grantableRoles(ctx.actor).includes(d.role)) e.role = { key: 'error.forbidden' };
  if (ctx.mode === 'create' && !d.password) e.password = issue('required');
  else if (d.password && d.password.length < PASSWORD_MIN) e.password = issue('too_short', { minLength: PASSWORD_MIN });
  if (!ALL_BRANCH_ROLES.includes(d.role) && d.branchIds.length === 0) e.branchIds = { key: 'setup.users.branchesRequired' };
  if (d.role === 'agent' && d.counterId && !countersForBranches(ctx.counters, d.branchIds).some((c) => c.id === d.counterId)) {
    e.counterId = { key: 'setup.users.counterOutsideBranches' };
  }
  return e;
}

/** First error at `path` or under it (`serviceIds` also shows `serviceIds.2`). */
export function errorAt(errors: FieldErrors, path: string): Message | undefined {
  if (errors[path]) return errors[path];
  const key = Object.keys(errors).find((k) => k.startsWith(path + '.'));
  return key ? errors[key] : undefined;
}

export const hasErrors = (e: FieldErrors) => Object.keys(e).length > 0;
