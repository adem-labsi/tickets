// Audit query (US11, data-model §12): filters → `GET /audit` parameters, paging with
// `nextCursor`, the actions offered in the filter, the users offered in the filter.
// Pure functions; the page wires them to the contract.
import { isDate, periodBounds, type Period } from '$lib/time/period';

export const PAGE_SIZE = 50;

/** Default period of the page: the last 30 days, today included. */
export const DEFAULT_DAYS = 30;

export interface AuditFilters {
  period: Period;
  /** '' = anyone */
  userId: string;
  /** '' = any action */
  action: string;
  /** '' = every branch the user reaches (managers: server-filtered to theirs) */
  branchId: string;
}

export type FilterProblem = 'invalid' | 'order';

/** What is wrong with the period typed in the filters, or null. */
export function filterProblem(f: Pick<AuditFilters, 'period'>): FilterProblem | null {
  const { from, to } = f.period;
  if (!isDate(from) || !isDate(to)) return 'invalid';
  if (from > to) return 'order';
  return null;
}

export interface AuditParams {
  from: string;
  to: string;
  limit: number;
  userId?: string;
  action?: string;
  branchId?: string;
  cursor?: string;
}

/** `GET /audit` query of a page of results; empty filters are left out. */
export function auditParams(f: AuditFilters, timeZone: string, cursor: string | null = null): AuditParams {
  return {
    ...periodBounds(f.period, timeZone),
    limit: PAGE_SIZE,
    ...(f.userId && { userId: f.userId }),
    ...(f.action && { action: f.action }),
    ...(f.branchId && { branchId: f.branchId }),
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
  'clientProfile.import',
];

/** Dictionary key of an action's label, or null when it has none (show the raw name). */
export function actionKey(action: string): string | null {
  return KNOWN_ACTIONS.includes(action) ? `audit.action.${action}` : null;
}

export interface UserOption {
  id: string;
  name: string;
}

/**
 * Users offered in the filter: the user list when the role may read it (bank admins), else the
 * users met in the log so far. The chosen user always stays offered. Sorted by name.
 */
export function userOptions(
  listed: readonly UserOption[] | null,
  seen: readonly { userId: string | null; username: string }[],
  chosen: UserOption | null,
  collator: Intl.Collator,
): UserOption[] {
  const byId = new Map<string, UserOption>();
  if (listed) for (const u of listed) byId.set(u.id, u);
  else for (const e of seen) if (e.userId && !byId.has(e.userId)) byId.set(e.userId, { id: e.userId, name: e.username });
  if (chosen && !byId.has(chosen.id)) byId.set(chosen.id, chosen);
  return [...byId.values()].sort((a, b) => collator.compare(a.name, b.name));
}
