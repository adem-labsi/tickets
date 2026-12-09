<script lang="ts">
  // One audit entry (US11 AS3): who, when, what, and the values before and after side by side.
  // Changed fields first; unchanged ones on demand.
  import type { audit_entry } from '$lib/api/types';
  import { i18n, t } from '$lib/i18n/index.svelte';
  import { format_date_time } from '$lib/time/format';
  import Dialog from '$lib/ui/Dialog.svelte';
  import { changes, diff, type diff_row } from './diff';

  interface props {
    open: boolean;
    entry: audit_entry | null;
    action_label: (action: string) => string;
    branch_label: (branch_id: number | null) => string;
    user_label: (entry: audit_entry) => string;
    time_zone: (entry: audit_entry) => string;
  }
  let { open = $bindable(), entry, action_label, branch_label, user_label, time_zone }: props = $props();

  let show_same = $state(false);
  $effect(() => {
    if (entry) show_same = false;
  });

  const rows = $derived(entry ? diff(entry.before, entry.after) : []);
  const changed = $derived(changes(rows));
  const shown = $derived(show_same ? rows : changed);

  function show(v: unknown): string {
    if (v === undefined || v === null) return '—';
    if (typeof v === 'boolean') return t(v ? 'audit.true' : 'audit.false');
    if (typeof v === 'string') return v;
    if (typeof v === 'number') return String(v);
    return JSON.stringify(v);
  }
  const label = (r: diff_row) => r.path || t('audit.detail.value');
</script>

<Dialog bind:open title={t('audit.detail.title')} wide>
  {#if entry}
    <div data-testid="audit-detail">
      <dl class="meta">
        <dt>{t('audit.col.when')}</dt>
        <dd class="num">{format_date_time(entry.at, time_zone(entry), i18n.lang)}</dd>
        <dt>{t('audit.col.user')}</dt>
        <dd><bdi>{user_label(entry)}</bdi></dd>
        <dt>{t('audit.col.action')}</dt>
        <dd>{action_label(entry.action)}</dd>
        <dt>{t('audit.col.branch')}</dt>
        <dd><bdi>{branch_label(entry.branch_id)}</bdi></dd>
        {#if entry.entity_id}
          <dt>{t('audit.col.object')}</dt>
          <dd><span dir="ltr" class="code">{entry.entity} · {entry.entity_id}</span></dd>
        {/if}
      </dl>

      {#if rows.length === 0}
        <p class="muted" data-testid="audit-no-values">{t('audit.detail.no_values')}</p>
      {:else}
        {#if changed.length === 0 && !show_same}
          <p class="muted">{t('audit.detail.no_change')}</p>
        {/if}
        {#if shown.length}
          <table class="diff">
            <caption class="visually-hidden">{t('audit.detail.title')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('audit.detail.field')}</th>
                <th scope="col">{t('audit.detail.before')}</th>
                <th scope="col">{t('audit.detail.after')}</th>
              </tr>
            </thead>
            <tbody>
              {#each shown as r (r.path)}
                <tr data-testid="diff-row" data-path={r.path} data-kind={r.kind} class={r.kind}>
                  <th scope="row">
                    <span dir="ltr" class="code">{label(r)}</span>
                    <span class="kind">{t(`audit.kind.${r.kind}`)}</span>
                  </th>
                  <td data-testid="diff-before" class:none={r.before === undefined}><bdi>{show(r.before)}</bdi></td>
                  <td data-testid="diff-after" class:none={r.after === undefined}><bdi>{show(r.after)}</bdi></td>
                </tr>
              {/each}
            </tbody>
          </table>
        {/if}
        {#if rows.length > changed.length}
          <label class="check"><input type="checkbox" name="show-same" bind:checked={show_same} /> {t('audit.detail.show_same')}</label>
        {/if}
      {/if}
    </div>
  {/if}
</Dialog>

<style>
  .meta {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 0.3rem 1rem;
    margin: 0 0 1rem;
  }
  .meta dt {
    color: var(--text-muted);
  }
  .meta dd {
    margin: 0;
  }
  .code {
    font-family: ui-monospace, monospace;
    font-size: 0.9em;
    overflow-wrap: anywhere;
  }
  .diff {
    inline-size: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    margin-block-end: 0.75rem;
  }
  .diff th,
  .diff td {
    padding-block: 0.4rem;
    padding-inline: 0.6rem;
    border-block-end: 1px solid var(--border);
    text-align: start;
    vertical-align: top;
    overflow-wrap: anywhere;
  }
  .diff thead th {
    background: var(--surface-2);
  }
  .diff tbody th {
    font-weight: normal;
  }
  .kind {
    display: block;
    font-size: 0.8em;
    color: var(--text-muted);
  }
  tr.added td:last-child,
  tr.changed td:last-child {
    background: var(--success-bg);
  }
  tr.removed td:nth-child(2),
  tr.changed td:nth-child(2) {
    background: var(--danger-bg);
  }
  tr.same {
    color: var(--text-muted);
  }
  td.none {
    color: var(--text-muted);
  }
</style>
