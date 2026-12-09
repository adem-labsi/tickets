<script lang="ts">
  // Horizontal bars for a breakdown (research R15). Each bar is a small SVG scaled to its
  // share of the largest value; the row is laid out with logical properties, so bars grow
  // from the inline start and mirror in Arabic without extra code. A missing value shows a
  // dash, not an empty bar. The caller shows the full numbers as a table next to it.
  interface row {
    key: string;
    label: string;
    value: number | null;
  }
  interface props {
    rows: row[];
    label: string;
    format: (v: number) => string;
  }
  let { rows, label, format }: props = $props();

  const max = $derived(Math.max(0, ...rows.map((r) => r.value ?? 0)));
  const share = (v: number | null) => (v && max > 0 ? v / max : 0);
</script>

<ul class="bars" aria-label={label}>
  {#each rows as r (r.key)}
    <li data-bar={r.key}>
      <bdi class="name" title={r.label}>{r.label}</bdi>
      <svg class="bar" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
        <rect class="track" width="100" height="10" rx="1" />
        {#if share(r.value) > 0}<rect class="fill" width={share(r.value) * 100} height="10" rx="1" />{/if}
      </svg>
      <span class="num value">{r.value === null ? '—' : format(r.value)}</span>
    </li>
  {/each}
</ul>

<style>
  .bars {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.35rem;
  }
  li {
    display: grid;
    grid-template-columns: minmax(8rem, 14rem) 1fr 6rem;
    align-items: center;
    gap: 0.75rem;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .bar {
    inline-size: 100%;
    block-size: 0.9rem;
  }
  /* The SVG's own x axis runs left to right: flip it so bars start at the inline start. */
  .bar:dir(rtl) {
    transform: scaleX(-1);
  }
  .track {
    fill: var(--surface-2);
  }
  .fill {
    fill: var(--primary);
  }
  .value {
    text-align: end;
  }
</style>
