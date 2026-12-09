// Axis helpers for the hand-written charts (research R15).

/**
 * A round upper bound and evenly spaced ticks from 0 for values up to `max`, counted in
 * `unit`s (60 = whole minutes for durations in seconds). Ticks are whole units.
 */
export function nice_ticks(max: number, count = 4, unit = 1): number[] {
  if (unit !== 1) return nice_ticks(max / unit, count).map((v) => v * unit);
  if (!(max > 0) || !Number.isFinite(max)) return [0, 1];
  const raw = max / count;
  const mag = 10 ** Math.max(0, Math.floor(Math.log10(raw)));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const ticks: number[] = [];
  for (let v = 0; v < max + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  if (ticks.at(-1)! < max) ticks.push(ticks.at(-1)! + step);
  return ticks;
}

/** Indexes of at most `max` labels spread over `n` points, first and last included. */
export function label_indexes(n: number, max: number): number[] {
  if (n <= 0) return [];
  if (n <= max) return [...Array(n).keys()];
  const every = Math.ceil((n - 1) / (max - 1));
  const out: number[] = [];
  for (let i = 0; i < n; i += every) out.push(i);
  if (out.at(-1) !== n - 1) {
    if (n - 1 - out.at(-1)! < every / 2) out.pop();
    out.push(n - 1);
  }
  return out;
}

/** Runs of consecutive non-null values: a null breaks the line instead of drawing a zero. */
export function segments<T>(values: readonly (T | null)[]): { start: number; values: T[] }[] {
  const out: { start: number; values: T[] }[] = [];
  let cur: { start: number; values: T[] } | null = null;
  values.forEach((v, i) => {
    if (v === null) cur = null;
    else {
      if (!cur) out.push((cur = { start: i, values: [] }));
      cur.values.push(v);
    }
  });
  return out;
}
