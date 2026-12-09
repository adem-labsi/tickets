// data-model §4: a drag gives new sort_order values; only the services that change are patched.
import { describe, expect, it } from 'vitest';
import { by_sort_order, move, sort_order_patches } from '../../src/lib/setup/reorder';

describe('move', () => {
  it('moves an item forward and back', () => {
    expect(move(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(move(['a', 'b', 'c', 'd'], 3, 1)).toEqual(['a', 'd', 'b', 'c']);
  });

  it('clamps the target and ignores a bad source', () => {
    expect(move(['a', 'b'], 0, 9)).toEqual(['b', 'a']);
    expect(move(['a', 'b'], 1, -3)).toEqual(['b', 'a']);
    expect(move(['a', 'b'], 5, 0)).toEqual(['a', 'b']);
  });

  it('does not change the input', () => {
    const list = ['a', 'b'];
    move(list, 0, 1);
    expect(list).toEqual(['a', 'b']);
  });
});

describe('sort_order_patches', () => {
  const s = (id: number, sort_order: number) => ({ id, sort_order });

  it('patches only what moved', () => {
    const before = [s(1, 0), s(2, 1), s(3, 2), s(4, 3)];
    const after = move(before, 3, 1); // A D B C
    expect(sort_order_patches(after)).toEqual([
      { id: 4, sort_order: 1 },
      { id: 2, sort_order: 2 },
      { id: 3, sort_order: 3 },
    ]);
  });

  it('no change → nothing to send', () => expect(sort_order_patches([s(1, 0), s(2, 1)])).toEqual([]));

  it('closes gaps left by deleted services', () => {
    expect(sort_order_patches([s(1, 0), s(3, 2), s(5, 4)])).toEqual([
      { id: 3, sort_order: 1 },
      { id: 5, sort_order: 2 },
    ]);
  });

  it('by_sort_order sorts a copy', () => {
    const list = [s(2, 1), s(1, 0)];
    expect(by_sort_order(list).map((x) => x.id)).toEqual([1, 2]);
    expect(list[0]!.id).toBe(2);
  });
});
