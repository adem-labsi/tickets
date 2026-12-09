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

export interface sort_patch {
  id: string;
  sort_order: number;
}

/**
 * New `sort_order` for a list in its new order: each item's position. Only items whose value
 * changes are returned, so a drag patches as few services as possible (data-model §4).
 */
export function sort_order_patches(ordered: readonly { id: string; sort_order: number }[]): sort_patch[] {
  return ordered.flatMap((item, i) => (item.sort_order === i ? [] : [{ id: item.id, sort_order: i }]));
}

/** Copy of a list sorted by `sort_order`, ties kept in their order. */
export function by_sort_order<T extends { sort_order: number }>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => a.sort_order - b.sort_order);
}
