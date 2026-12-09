import { describe, expect, it } from 'vitest';
import { labelIndexes, niceTicks, segments } from '../../src/lib/charts/scale';

describe('chart scale', () => {
  it('rounds the axis up to a nice value', () => {
    expect(niceTicks(37)).toEqual([0, 10, 20, 30, 40]);
    expect(niceTicks(100)).toEqual([0, 50, 100]);
    expect(niceTicks(380)).toEqual([0, 100, 200, 300, 400]);
    expect(niceTicks(3)).toEqual([0, 1, 2, 3]);
    expect(niceTicks(0)).toEqual([0, 1]);
    expect(niceTicks(0.4)).toEqual([0, 1]);
  });

  it('counts durations in whole minutes', () => {
    expect(niceTicks(605, 4, 60)).toEqual([0, 300, 600, 900]);
    expect(niceTicks(380, 4, 60)).toEqual([0, 120, 240, 360, 480]);
    expect(niceTicks(45, 4, 60)).toEqual([0, 60]);
  });

  it('spreads labels and keeps the last one', () => {
    expect(labelIndexes(5, 8)).toEqual([0, 1, 2, 3, 4]);
    expect(labelIndexes(24, 8)).toEqual([0, 4, 8, 12, 16, 20, 23]);
    expect(labelIndexes(30, 8)).toEqual([0, 5, 10, 15, 20, 25, 29]);
    expect(labelIndexes(0, 8)).toEqual([]);
  });

  it('breaks the line on missing values', () => {
    expect(segments([1, 2, null, 4, null, null, 7])).toEqual([
      { start: 0, values: [1, 2] },
      { start: 3, values: [4] },
      { start: 6, values: [7] },
    ]);
    expect(segments([null, null])).toEqual([]);
  });
});
