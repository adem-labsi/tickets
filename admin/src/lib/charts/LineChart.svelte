<script lang="ts">
  // One figure over time (research R15): hand-written SVG, axis labels from the caller (Intl),
  // time runs right to left in Arabic, a missing value breaks the line instead of drawing a
  // zero, and the same numbers are available as a table.
  import { i18n, t } from '$lib/i18n/index.svelte';
  import { labelIndexes, niceTicks, segments } from './scale';

  interface Point {
    t: string;
    value: number | null;
  }
  interface Props {
    points: Point[];
    /** Name of the figure (axis title, table header) */
    label: string;
    /** Label of a point's time (axis and table) */
    formatX: (t: string) => string;
    /** A value as read by people (count or duration) */
    formatY: (v: number) => string;
    /** Column header of the time in the table view */
    xLabel: string;
    /** Ticks in whole units of this size (60 for durations in seconds) */
    unit?: number;
  }
  let { points, label, formatX, formatY, xLabel, unit = 1 }: Props = $props();

  const W = 760;
  const H = 260;
  const PAD = { top: 12, bottom: 34, side: 64, end: 16 };
  const plotW = W - PAD.side - PAD.end;
  const plotH = H - PAD.top - PAD.bottom;

  const rtl = $derived(i18n.lang === 'ar');
  const ticks = $derived(niceTicks(Math.max(0, ...points.map((p) => p.value ?? 0)), 4, unit));
  const top = $derived(ticks.at(-1)!);

  /** x of point i; in Arabic the axis starts on the right. */
  const x = (i: number) => {
    const n = points.length;
    const pos = n <= 1 ? plotW / 2 : (i * plotW) / (n - 1);
    return rtl ? left + plotW - pos : left + pos;
  };
  // Text inherits the page direction (Arabic labels read right to left), so `end` is the side
  // away from the plot for value labels, and inward for the last time label, in both directions.
  const y = (v: number) => PAD.top + plotH - (v / top) * plotH;
  /** Inline-start edge of the plot: the value axis sits on the inline-start side. */
  const left = $derived(rtl ? PAD.end : PAD.side);
  const axisX = $derived(rtl ? left + plotW : left);

  const runs = $derived(segments(points.map((p, i) => (p.value === null ? null : { i, v: p.value }))));
  const lines = $derived(runs.map((r) => r.values.map((p) => `${x(p.i)},${y(p.v)}`).join(' ')));
  const areas = $derived(
    runs.map((r) => {
      const first = r.values[0]!;
      const last = r.values.at(-1)!;
      return `M${x(first.i)},${y(0)} ${r.values.map((p) => `L${x(p.i)},${y(p.v)}`).join(' ')} L${x(last.i)},${y(0)}Z`;
    }),
  );
  const xLabels = $derived(labelIndexes(points.length, 8));
</script>

<figure class="chart">
  <svg viewBox="0 0 {W} {H}" role="img" aria-label={label}>
    <g class="grid">
      {#each ticks as v (v)}
        <line x1={left} x2={left + plotW} y1={y(v)} y2={y(v)} />
        <text x={rtl ? axisX + 8 : axisX - 8} y={y(v)} dy="0.35em" text-anchor="end">{formatY(v)}</text>
      {/each}
    </g>
    {#each areas as d, i (i)}<path class="area" {d} />{/each}
    {#each lines as pts, i (i)}<polyline class="line" points={pts} />{/each}
    {#each points as p, i (p.t)}
      {#if p.value !== null}
        <circle class="dot" cx={x(i)} cy={y(p.value)} r="3"><title>{formatX(p.t)} · {formatY(p.value)}</title></circle>
      {/if}
    {/each}
    <g class="xaxis">
      {#each xLabels as i (i)}
        <text x={x(i)} y={H - 10} text-anchor={i === points.length - 1 && i > 0 ? 'end' : 'middle'}>{formatX(points[i]!.t)}</text>
      {/each}
    </g>
  </svg>

  <details class="as-table">
    <summary>{t('chart.asTable')}</summary>
    <table>
      <thead><tr><th scope="col">{xLabel}</th><th scope="col">{label}</th></tr></thead>
      <tbody>
        {#each points as p (p.t)}
          <tr><td class="num">{formatX(p.t)}</td><td class="num">{p.value === null ? '—' : formatY(p.value)}</td></tr>
        {/each}
      </tbody>
    </table>
  </details>
</figure>

<style>
  .chart {
    margin: 0;
  }
  svg {
    inline-size: 100%;
    block-size: auto;
    display: block;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
  .grid line {
    stroke: var(--border);
  }
  text {
    fill: var(--text-muted);
  }
  .line {
    fill: none;
    stroke: var(--primary);
    stroke-width: 2;
    stroke-linejoin: round;
  }
  .area {
    fill: var(--primary);
    opacity: 0.08;
  }
  .dot {
    fill: var(--surface);
    stroke: var(--primary);
    stroke-width: 2;
  }
  .as-table summary {
    cursor: pointer;
    color: var(--primary);
    margin-block-start: 0.4rem;
  }
  .as-table table {
    border-collapse: collapse;
    margin-block-start: 0.4rem;
  }
  .as-table th,
  .as-table td {
    padding-block: 0.2rem;
    padding-inline: 0.6rem;
    border-block-end: 1px solid var(--border);
    text-align: start;
  }
</style>
