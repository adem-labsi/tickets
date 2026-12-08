// /events only names the table that changed (contracts/README.md §2), so a form finds which
// keys changed by comparing what it had stored with what it read again.
import { same } from '$lib/settings/resolve';

type Levels = object;
type Values = Readonly<Record<string, unknown>>;

/** Keys whose stored value differs at any level, in the order they first appear. */
export function changedKeys(before: Levels, after: Levels): string[] {
  const at = (l: Levels, level: string): Values => ((l as Record<string, Values | undefined>)[level] ?? {});
  const out = new Set<string>();
  for (const level of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = at(before, level);
    const b = at(after, level);
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (!same(a[k], b[k])) out.add(k);
  }
  return [...out];
}
