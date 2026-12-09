// Audit query (US11, data-model §12): filters → `GET /audit` parameters, paging with
// `next_cursor`, the actions offered in the filter, the users offered in the filter.
// Pure functions; the page wires them to the contract.
import { is_date, period_bounds, type period } from '$lib/time/period';

export const PAGE_SIZE = 50;

/** Default period of the page: the last 30 days, today included. */
export const DEFAULT_DAYS = 30;

export interface audit_filters {
  period: period;
  /** '' = anyone */
  user_id: string;
  /** '' = any action */
  action: string;
  /** '' = every branch the user reaches (managers: server-filtered to theirs) */
  branch_id: string;
}

export type filter_problem = 'invalid' | 'order';

/** What is wrong with the period typed in the filters, or null. */
export function filter_problem(f: Pick<audit_filters, 'period'>): filter_problem | null {
  const { from, to } = f.period;
  if (!is_date(from) || !is_date(to)) return 'invalid';
  if (from > to) return 'order';
  return null;
}

export interface audit_params {
  from: string;
  to: string;
  limit: number;
  user_id?: number;
  action?: string;
  branch_id?: number;
  cursor?: string;
}

/** `GET /audit` query of a page of results; empty filters are left out. */
export function audit_params(f: audit_filters, time_zone: string, cursor: string | null = null): audit_params {
  return {
    ...period_bounds(f.period, time_zone),
    limit: PAGE_SIZE,
    ...(f.user_id && { user_id: Number(f.user_id) }),
    ...(f.action && { action: f.action }),
    ...(f.branch_id && { branch_id: Number(f.branch_id) }),
    ...(cursor && { cursor }),
  };
}

/**
 * Actions offered in the filter, grouped by what they touch. The contract leaves `action` open
 * (`service.create`, `settings.update`, `queue.reset`…); an action not listed here still shows
 * in the log under its own name.
 */
export const KNOWN_ACTIONS: readonly string[] = [
  'settings.update',
  'texts.update',
  'queue.reset',
  'day.close',
  'branch.create',
  'branch.update',
  'service.create',
  'service.update',
  'service.delete',
  'priority.create',
  'priority.update',
  'priority.delete',
  'counter.create',
  'counter.update',
  'counter.delete',
  'user.create',
  'user.update',
  'user.delete',
  'asset.create',
  'asset.delete',
  'display.register',
  'display.update',
  'display.delete',
  'display.command',
  'ad.create',
  'ad.delete',
  'playlist.create',
  'playlist.update',
  'playlist.delete',
  'client_profile.import',
];

/** Dictionary key of an action's label, or null when it has none (show the raw name). */
export function action_key(action: string): string | null {
  return KNOWN_ACTIONS.includes(action) ? `audit.action.${action}` : null;
}

export interface user_option {
  id: number;
  name: string;
}

/**
 * Users offered in the filter: the user list when the role may read it (bank admins), else the
 * users met in the log so far. The chosen user always stays offered. Sorted by name.
 */
export function user_options(
  listed: readonly user_option[] | null,
  seen: readonly { user_id: number | null; username: string }[],
  chosen: user_option | null,
  collator: Intl.Collator,
): user_option[] {
  const by_id = new Map<number, user_option>();
  if (listed) for (const u of listed) by_id.set(u.id, u);
  else for (const e of seen) if (e.user_id && !by_id.has(e.user_id)) by_id.set(e.user_id, { id: e.user_id, name: e.username });
  if (chosen && !by_id.has(chosen.id)) by_id.set(chosen.id, chosen);
  return [...by_id.values()].sort((a, b) => collator.compare(a.name, b.name));
}
