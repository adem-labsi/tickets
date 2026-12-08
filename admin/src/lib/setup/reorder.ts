// Reordering a list (services, and later ticket blocks and languages; research R18).

/** The list with the item at `from` moved to `to` (indexes clamped). */
export function move<T>(list: readonly T[], from: number, to: number): T[] {
  const out = [...list];
  if (from < 0 || from >= out.length) return out;
  const target = Math.max(0, Math.min(out.length - 1, to));
  const [item] = out.splice(from, 1);
  out.splice(target, 0, item!);
  return out;
}

export interface SortPatch {
  id: string;
  sortOrder: number;
}

/**
 * New `sortOrder` for a list in its new order: each item's position. Only items whose value
 * changes are returned, so a drag patches as few services as possible (data-model §4).
 */
export function sortOrderPatches(ordered: readonly { id: string; sortOrder: number }[]): SortPatch[] {
  return ordered.flatMap((item, i) => (item.sortOrder === i ? [] : [{ id: item.id, sortOrder: i }]));
}

/** Copy of a list sorted by `sortOrder`, ties kept in their order. */
export function bySortOrder<T extends { sortOrder: number }>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => a.sortOrder - b.sortOrder);
}
