<script lang="ts" module>
  import type { Snippet } from 'svelte';

  export interface column<R> {
    key: string;
    label: string;
    /** Value used to sort; no value = not sortable. */
    sort_value?: (row: R) => string | number | null | undefined;
    cell: Snippet<[R]>;
    align?: 'start' | 'end' | 'center';
  }
</script>

<script lang="ts" generics="T">
  // Table with client-side sort and an optional row filter (research R18).
  import { t, i18n } from '$lib/i18n/index.svelte';

  interface props {
    rows: T[];
    columns: column<T>[];
    row_key: (row: T) => string | number;
    filter?: (row: T) => boolean;
    empty?: string;
    caption?: string;
    initial_sort?: { key: string; dir: 1 | -1 };
  }
  let { rows, columns, row_key, filter, empty, caption, initial_sort }: props = $props();

  let sort = $state<{ key: string; dir: 1 | -1 } | null>(null);
  $effect.pre(() => {
    if (sort === null && initial_sort) sort = { ...initial_sort };
  });

  const collator = $derived(new Intl.Collator(i18n.lang, { numeric: true, sensitivity: 'base' }));
  const shown = $derived.by(() => {
    const list = filter ? rows.filter(filter) : [...rows];
    const col = sort && columns.find((c) => c.key === sort!.key);
    if (!sort || !col?.sort_value) return list;
    const { dir } = sort;
    const val = col.sort_value;
    return list.sort((a, b) => {
      const x = val(a);
      const y = val(b);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return (typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y))) * dir;
    });
  });

  function toggle(key: string) {
    sort = sort?.key === key ? { key, dir: sort.dir === 1 ? -1 : 1 } : { key, dir: 1 };
  }
</script>

<table>
  {#if caption}<caption class="visually-hidden">{caption}</caption>{/if}
  <thead>
    <tr>
      {#each columns as c (c.key)}
        <th
          scope="col"
          style:text-align={c.align ?? 'start'}
          aria-sort={sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}
        >
          {#if c.sort_value}
            <button type="button" class="sort" onclick={() => toggle(c.key)} title={sort?.key === c.key && sort.dir === 1 ? t('common.sort_desc') : t('common.sort_asc')}>
              {c.label}<span aria-hidden="true">{sort?.key === c.key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}</span>
            </button>
          {:else}
            {c.label}
          {/if}
        </th>
      {/each}
    </tr>
  </thead>
  <tbody>
    {#each shown as row (row_key(row))}
      <tr data-key={row_key(row)}>
        {#each columns as c (c.key)}<td style:text-align={c.align ?? 'start'}>{@render c.cell(row)}</td>{/each}
      </tr>
    {:else}
      <tr><td colspan={columns.length} class="empty muted">{empty ?? t('common.no_results')}</td></tr>
    {/each}
  </tbody>
</table>

<style>
  table {
    inline-size: 100%;
    border-collapse: collapse;
    background: var(--surface);
  }
  th,
  td {
    padding-block: 0.45rem;
    padding-inline: 0.6rem;
    border-block-end: 1px solid var(--border);
    vertical-align: middle;
  }
  th {
    font-weight: 600;
    background: var(--surface-2);
  }
  .sort {
    border: 0;
    background: none;
    padding: 0;
    font: inherit;
    cursor: pointer;
    color: inherit;
  }
  .empty {
    text-align: center;
    padding: 1.25rem;
  }
</style>
