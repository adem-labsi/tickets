// /events only names the table that changed (contracts/README.md §2), so a form finds which
// keys changed by comparing what it had stored with what it read again.
import { same } from '$lib/settings/resolve';

type levels = object;
type values = Readonly<Record<string, unknown>>;

/** Keys whose stored value differs at any level, in the order they first appear. */
export function changed_keys(before: levels, after: levels): string[] {
  const at = (l: levels, level: string): values => ((l as Record<string, values | undefined>)[level] ?? {});
  const out = new Set<string>();
  for (const level of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = at(before, level);
    const b = at(after, level);
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (!same(a[k], b[k])) out.add(k);
  }
  return [...out];
}
