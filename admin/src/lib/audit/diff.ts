// Key-by-key diff of an audit entry's `before` and `after` (US11, data-model §12). Plain
// objects are walked to their leaves (`name.fr`, `hours.mon.open`); arrays and scalars are
// compared whole. A key that is missing or `null` has no value: null → value is "added",
// value → null is "removed" (a setting reset to its default sends `null`).

export type diff_kind = 'added' | 'removed' | 'changed' | 'same';

export interface diff_row {
  /** Dotted path of the field; '' when before/after are single values. */
  path: string;
  kind: diff_kind;
  /** undefined = no value on that side */
  before: unknown;
  after: unknown;
}

const is_object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const has_value = (v: unknown) => v !== undefined && v !== null;

/** Deep equality of JSON values (object key order ignored). */
export function same_value(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same_value(x, b[i]));
  if (is_object(a) && is_object(b)) {
    const ka = Object.keys(a).filter((k) => has_value(a[k]));
    const kb = Object.keys(b).filter((k) => has_value(b[k]));
    return ka.length === kb.length && ka.every((k) => same_value(a[k], b[k]));
  }
  return false;
}

/** Keys of both objects: `before`'s order, then the keys only `after` has. */
function keys_of(a: Record<string, unknown>, b: Record<string, unknown>): string[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])];
}

function walk(path: string, before: unknown, after: unknown, out: diff_row[]): void {
  const b = has_value(before) ? before : undefined;
  const a = has_value(after) ? after : undefined;
  if (is_object(b) || is_object(a)) {
    // Both sides are objects, or one is missing: one row per leaf of either side.
    if ((b === undefined || is_object(b)) && (a === undefined || is_object(a))) {
      const bo = b ?? {};
      const ao = a ?? {};
      for (const k of keys_of(bo, ao)) walk(path ? `${path}.${k}` : k, bo[k], ao[k], out);
      return;
    }
  }
  // Nothing on either side: no field to show.
  if (b === undefined && a === undefined) return;
  const kind: diff_kind = b === undefined ? 'added' : a === undefined ? 'removed' : same_value(b, a) ? 'same' : 'changed';
  out.push({ path, kind, before: b, after: a });
}

/** Every field of `before` and `after`, with what happened to it. */
export function diff(before: unknown, after: unknown): diff_row[] {
  const out: diff_row[] = [];
  walk('', before, after, out);
  return out;
}

/** The rows that changed (added, removed or changed). */
export const changes = (rows: readonly diff_row[]): diff_row[] => rows.filter((r) => r.kind !== 'same');
