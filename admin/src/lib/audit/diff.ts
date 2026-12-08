// Key-by-key diff of an audit entry's `before` and `after` (US11, data-model §12). Plain
// objects are walked to their leaves (`name.fr`, `hours.mon.open`); arrays and scalars are
// compared whole. A key that is missing or `null` has no value: null → value is "added",
// value → null is "removed" (a setting reset to its default sends `null`).

export type DiffKind = 'added' | 'removed' | 'changed' | 'same';

export interface DiffRow {
  /** Dotted path of the field; '' when before/after are single values. */
  path: string;
  kind: DiffKind;
  /** undefined = no value on that side */
  before: unknown;
  after: unknown;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const hasValue = (v: unknown) => v !== undefined && v !== null;

/** Deep equality of JSON values (object key order ignored). */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => sameValue(x, b[i]));
  if (isObject(a) && isObject(b)) {
    const ka = Object.keys(a).filter((k) => hasValue(a[k]));
    const kb = Object.keys(b).filter((k) => hasValue(b[k]));
    return ka.length === kb.length && ka.every((k) => sameValue(a[k], b[k]));
  }
  return false;
}

/** Keys of both objects: `before`'s order, then the keys only `after` has. */
function keysOf(a: Record<string, unknown>, b: Record<string, unknown>): string[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])];
}

function walk(path: string, before: unknown, after: unknown, out: DiffRow[]): void {
  const b = hasValue(before) ? before : undefined;
  const a = hasValue(after) ? after : undefined;
  if (isObject(b) || isObject(a)) {
    // Both sides are objects, or one is missing: one row per leaf of either side.
    if ((b === undefined || isObject(b)) && (a === undefined || isObject(a))) {
      const bo = b ?? {};
      const ao = a ?? {};
      for (const k of keysOf(bo, ao)) walk(path ? `${path}.${k}` : k, bo[k], ao[k], out);
      return;
    }
  }
  // Nothing on either side: no field to show.
  if (b === undefined && a === undefined) return;
  const kind: DiffKind = b === undefined ? 'added' : a === undefined ? 'removed' : sameValue(b, a) ? 'same' : 'changed';
  out.push({ path, kind, before: b, after: a });
}

/** Every field of `before` and `after`, with what happened to it. */
export function diff(before: unknown, after: unknown): DiffRow[] {
  const out: DiffRow[] = [];
  walk('', before, after, out);
  return out;
}

/** The rows that changed (added, removed or changed). */
export const changes = (rows: readonly DiffRow[]): DiffRow[] => rows.filter((r) => r.kind !== 'same');
