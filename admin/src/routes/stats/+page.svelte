<script lang="ts">
  // Statistics (US10, FR-034, FR-035): key figures, one figure over time and a breakdown for a
  // period of the selected branch, or of every branch the user reaches (`?scope=all`). Dates
  // are days in the branch timezone; "today" comes from the server clock (R7). The figures
  // are the server's (/stats/*); a period without tickets says so instead of showing zeros.
  // Per-agent figures are offered to bank admins only; the server also leaves the agent
  // column out of their exports.
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import { page } from '$app/state';
  import { api, call } from '$lib/api/client';
  import { is_abort } from '$lib/api/errors';
  import type { stats_breakdown_row, stats_series, stats_summary } from '$lib/api/types';
  import { session } from '$lib/auth/session.svelte';
  import BarChart from '$lib/charts/BarChart.svelte';
  import LineChart from '$lib/charts/LineChart.svelte';
  import { i18n, localized, t } from '$lib/i18n/index.svelte';
  import { describe_error } from '$lib/setup/text';
  import {
    base_params,
    breakdowns_for,
    export_file_name,
    interval_for,
    is_duration_metric,
    is_empty,
    MAX_DAYS,
    METRICS,
    period_problem,
    pick_breakdown,
    preset_of,
    preset_period,
    PRESETS,
    type breakdown_by,
    type export_format,
    type metric_t,
    type preset_t,
    type stats_query,
  } from '$lib/stats/query';
  import { format_day_month, format_duration, format_time, locale } from '$lib/time/format';
  import { server_clock } from '$lib/time/server_clock';
  import Button from '$lib/ui/Button.svelte';
  import Table, { type column } from '$lib/ui/Table.svelte';
  import { toasts } from '$lib/ui/toast.svelte';

  // ------------------------------------------------------------------ what is asked

  const time_zone = $derived(session.selected_branch?.timezone ?? session.branches[0]?.timezone ?? 'UTC');
  const several = $derived(session.branches.length > 1);
  const all_branches = $derived(several && page.url.searchParams.get('scope') === 'all');

  // Last 7 days by default, taken once from the server clock.
  let from = $state('');
  let to = $state('');
  {
    const p = preset_period('last7', server_clock.now(), session.selected_branch?.timezone ?? session.branches[0]?.timezone ?? 'UTC');
    from = p.from;
    to = p.to;
  }
  const period = $derived({ from, to });
  const problem = $derived(period_problem(period));
  const preset = $derived(problem ? null : preset_of(period, server_clock.now(), time_zone));

  let metric = $state<metric_t>('issued');
  let wanted_by = $state<breakdown_by | null>(null);
  const offered = $derived(breakdowns_for(session.user?.role, all_branches));
  const by = $derived(pick_breakdown(wanted_by, offered));
  let format = $state<export_format>('xlsx');

  const query = $derived<stats_query | null>(
    problem || (!all_branches && !session.selected_branch_id) ? null : { period, branch_id: all_branches ? null : session.selected_branch_id, time_zone },
  );
  const interval = $derived(interval_for(period));

  function choose_preset(p: preset_t | 'custom') {
    if (p === 'custom') return;
    const next = preset_period(p, server_clock.now(), time_zone);
    from = next.from;
    to = next.to;
  }

  function choose_scope(scope: string) {
    const q = new URLSearchParams(page.url.searchParams);
    if (scope === 'all') q.set('scope', 'all');
    else q.delete('scope');
    const s = q.toString();
    void goto(`${base}/stats${s ? `?${s}` : ''}`, { replaceState: true, keepFocus: true, noScroll: true });
  }

  // ------------------------------------------------------------------ server answers

  let summary = $state<stats_summary | null>(null);
  let series = $state<stats_series | null>(null);
  let rows = $state<stats_breakdown_row[] | null>(null);
  let rows_by = $state<breakdown_by | null>(null);
  let load_error = $state<string | null>(null);
  let retries = $state(0);

  /** Run one `/stats/*` read; a newer one aborts it (its answer is dropped). */
  function read<D>(run: (signal: AbortSignal) => Promise<D>, done: (d: D) => void): () => void {
    const ctrl = new AbortController();
    run(ctrl.signal).then(
      (d) => {
        if (!ctrl.signal.aborted) done(d);
      },
      (e) => {
        if (!is_abort(e) && !ctrl.signal.aborted) load_error = describe_error(e);
      },
    );
    return () => ctrl.abort();
  }

  $effect(() => {
    void retries;
    if (!query) return;
    const params = base_params(query);
    summary = null;
    load_error = null;
    return read((signal) => call(api.GET('/stats/summary', { params: { query: params }, signal })), (d) => (summary = d));
  });

  $effect(() => {
    void retries;
    if (!query) return;
    const params = { ...base_params(query), metric, interval: interval_for(query.period) };
    return read((signal) => call(api.GET('/stats/timeseries', { params: { query: params }, signal })), (d) => (series = d));
  });

  $effect(() => {
    void retries;
    if (!query) return;
    const params = { ...base_params(query), by };
    const asked = by;
    return read(
      (signal) => call(api.GET('/stats/breakdown', { params: { query: params }, signal })),
      (d) => {
        rows = d.items;
        rows_by = asked;
      },
    );
  });

  // Branch and service names in the interface language (the server's labels are French).
  let service_names = $state<Map<string, string>>(new Map());
  $effect(() => {
    void call(api.GET('/services')).then(
      (r) => (service_names = new Map(r.items.map((s) => [String(s.id), localized(s.name)]))),
      () => {},
    );
  });
  function row_label(r: stats_breakdown_row, kind: breakdown_by): string {
    if (kind === 'branch') {
      const b = session.branches.find((x) => String(x.id) === r.key);
      if (b) return localized(b.name);
    }
    if (kind === 'service') return service_names.get(r.key) ?? r.label;
    return r.label;
  }

  // ------------------------------------------------------------------ display

  const empty = $derived(summary !== null && is_empty(summary));
  const number_format = $derived(new Intl.NumberFormat(locale(i18n.lang)));
  const show = (v: number | null | undefined, duration: boolean) => (v == null ? '—' : duration ? format_duration(v, i18n.lang) : number_format.format(v));

  const FIGURES = ['issued', 'served', 'missed', 'cancelled', 'transferred', 'avg_wait_sec', 'p90_wait_sec', 'max_wait_sec', 'avg_service_sec'] as const;

  const format_x = (iso: string) => (series?.interval === 'hour' ? format_time(iso, time_zone, i18n.lang) : format_day_month(iso, time_zone, i18n.lang));
  const format_y = (v: number) => show(v, is_duration_metric(metric));
  const series_ready = $derived(series !== null && series.metric === metric && series.interval === interval);

  type row = stats_breakdown_row & { name: string };
  const shown_rows = $derived.by<row[]>(() => {
    if (!rows || !rows_by) return [];
    const list = rows.map((r) => ({ ...r, name: row_label(r, rows_by!) }));
    // Hours stay in clock order; everything else, the busiest first.
    return rows_by === 'hourOfDay' ? list : list.sort((a, b) => b.issued - a.issued);
  });

  const columns: column<row>[] = $derived([
    { key: 'name', label: t(`stats.by.${rows_by ?? by}`), sort_value: (r) => r.name, cell: name_cell },
    { key: 'issued', label: t('stats.figure.issued'), sort_value: (r) => r.issued, cell: issued_cell, align: 'end' },
    { key: 'served', label: t('stats.figure.served'), sort_value: (r) => r.served, cell: served_cell, align: 'end' },
    { key: 'missed', label: t('stats.figure.missed'), sort_value: (r) => r.missed, cell: missed_cell, align: 'end' },
    { key: 'avg_wait_sec', label: t('stats.figure.avg_wait_sec'), sort_value: (r) => r.avg_wait_sec, cell: wait_cell, align: 'end' },
    { key: 'avg_service_sec', label: t('stats.figure.avg_service_sec'), sort_value: (r) => r.avg_service_sec, cell: service_cell, align: 'end' },
  ]);

  // ------------------------------------------------------------------ export

  let exporting = $state(false);
  async function export_file() {
    if (!query) return;
    exporting = true;
    const name = export_file_name(query.period, format);
    try {
      const blob = await call(api.GET('/stats/export', { params: { query: { ...base_params(query), format } }, parseAs: 'blob' }));
      const url = URL.createObjectURL(blob as Blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      toasts.push('error', describe_error(e));
    } finally {
      exporting = false;
    }
  }
</script>

{#snippet name_cell(r: row)}<bdi>{r.name}</bdi>{/snippet}
{#snippet issued_cell(r: row)}<span class="num">{show(r.issued, false)}</span>{/snippet}
{#snippet served_cell(r: row)}<span class="num">{show(r.served, false)}</span>{/snippet}
{#snippet missed_cell(r: row)}<span class="num">{show(r.missed, false)}</span>{/snippet}
{#snippet wait_cell(r: row)}<span class="num">{show(r.avg_wait_sec, true)}</span>{/snippet}
{#snippet service_cell(r: row)}<span class="num">{show(r.avg_service_sec, true)}</span>{/snippet}

<h1>{t('nav.stats')}</h1>
<p class="muted intro">{t('stats.intro')}</p>

<form class="filters" onsubmit={(e) => e.preventDefault()} aria-label={t('stats.period')}>
  {#if several}
    <label>
      <span>{t('stats.scope')}</span>
      <select name="scope" value={all_branches ? 'all' : 'branch'} onchange={(e) => choose_scope(e.currentTarget.value)}>
        <option value="branch">{localized(session.selected_branch?.name)}</option>
        <option value="all">{t('stats.scope.all')}</option>
      </select>
    </label>
  {/if}
  <label>
    <span>{t('stats.preset')}</span>
    <select name="preset" value={preset ?? 'custom'} onchange={(e) => choose_preset(e.currentTarget.value as preset_t | 'custom')}>
      {#each PRESETS as p (p)}<option value={p}>{t(`stats.preset.${p}`)}</option>{/each}
      <option value="custom" disabled={preset !== null}>{t('stats.preset.custom')}</option>
    </select>
  </label>
  <label>
    <span>{t('stats.from')}</span>
    <input type="date" name="from" bind:value={from} max={to || undefined} aria-invalid={problem ? 'true' : undefined} aria-describedby={problem ? 'period-error' : undefined} />
  </label>
  <label>
    <span>{t('stats.to')}</span>
    <input type="date" name="to" bind:value={to} min={from || undefined} aria-invalid={problem ? 'true' : undefined} aria-describedby={problem ? 'period-error' : undefined} />
  </label>
  {#if problem}
    <p class="error" id="period-error" role="alert" data-testid="stats-period-error">{t(`stats.problem.${problem}`, { max: MAX_DAYS })}</p>
  {/if}
</form>

{#if problem}
  <!-- nothing to ask until the period is right -->
{:else if load_error}
  <p class="alert-error" role="alert">{load_error} <Button onclick={() => retries++}>{t('common.retry')}</Button></p>
{:else if !summary}
  <p class="muted" aria-live="polite">{t('common.loading')}</p>
{:else if empty}
  <section class="card empty" data-testid="stats-empty">
    <h2>{t('stats.empty.title')}</h2>
    <p class="muted">{t('stats.empty.body')}</p>
  </section>
{:else}
  <section aria-labelledby="figures-title">
    <h2 id="figures-title" class="visually-hidden">{t('stats.figures')}</h2>
    <dl class="figures" data-testid="stats-summary">
      {#each FIGURES as f (f)}
        <div class="card figure" data-figure={f} data-value={summary[f] ?? ''}>
          <dt class="muted">{t(`stats.figure.${f}`)}</dt>
          <dd class="num">{show(summary[f], f.endsWith('Sec'))}</dd>
        </div>
      {/each}
    </dl>
  </section>

  <section class="card block" aria-labelledby="chart-title">
    <div class="block-bar">
      <h2 id="chart-title">{t('stats.chart.title')}</h2>
      <label>
        <span>{t('stats.metric')}</span>
        <select name="metric" bind:value={metric}>
          {#each METRICS as m (m)}<option value={m}>{t(`stats.figure.${m}`)}</option>{/each}
        </select>
      </label>
    </div>
    {#if series_ready && series}
      <div data-testid="stats-chart" data-metric={series.metric} data-interval={series.interval}>
        <LineChart points={series.points} label={t(`stats.figure.${series.metric}`)} x_label={t(series.interval === 'hour' ? 'stats.hour' : 'stats.day')} unit={is_duration_metric(series.metric) ? 60 : 1} {format_x} {format_y} />
      </div>
    {:else}
      <p class="muted">{t('common.loading')}</p>
    {/if}
  </section>

  <section class="card block" aria-labelledby="breakdown-title">
    <div class="block-bar">
      <h2 id="breakdown-title">{t('stats.breakdown.title')}</h2>
      <label>
        <span>{t('stats.by')}</span>
        <select name="by" value={by} onchange={(e) => (wanted_by = e.currentTarget.value as breakdown_by)}>
          {#each offered as b (b)}<option value={b}>{t(`stats.by.${b}`)}</option>{/each}
        </select>
      </label>
    </div>
    {#if rows && rows_by === by}
      <div data-testid="stats-breakdown" data-by={rows_by}>
        <BarChart rows={shown_rows.map((r) => ({ key: r.key, label: r.name, value: r[metric] }))} label={t(`stats.figure.${metric}`)} format={format_y} />
        <div class="table">
          <Table rows={shown_rows} {columns} row_key={(r) => r.key} caption={t('stats.breakdown.title')} empty={t('stats.breakdown.none')} />
        </div>
      </div>
    {:else}
      <p class="muted">{t('common.loading')}</p>
    {/if}
  </section>

  <section class="card block export" aria-labelledby="export-title">
    <h2 id="export-title">{t('stats.export.title')}</h2>
    <p class="muted">{t('stats.export.body')}</p>
    <div class="export-bar">
      <label>
        <span>{t('stats.export.format')}</span>
        <select name="format" bind:value={format}>
          <option value="xlsx">{t('stats.export.xlsx')}</option>
          <option value="csv">{t('stats.export.csv')}</option>
        </select>
      </label>
      <Button variant="primary" data-testid="stats-export" busy={exporting} onclick={export_file}>{t('stats.export.action')}</Button>
    </div>
  </section>
{/if}

<style>
  .intro {
    margin-block: 0 1rem;
  }
  .filters {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 0.6rem 1rem;
    margin-block-end: 1rem;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .filters .error {
    flex-basis: 100%;
    margin: 0;
  }
  .error {
    color: var(--danger);
  }
  .figures {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr));
    gap: var(--gap);
    margin: 0 0 1rem;
  }
  .figure {
    padding-block: 0.6rem;
  }
  .figure dt {
    font-size: 0.85rem;
  }
  .figure dd {
    margin: 0.2rem 0 0;
    font-size: 1.5rem;
    font-weight: 600;
  }
  .block {
    margin-block-end: 1rem;
  }
  .block-bar {
    display: flex;
    align-items: end;
    justify-content: space-between;
    gap: 1rem;
    margin-block-end: 0.75rem;
  }
  .block-bar h2 {
    margin: 0;
  }
  .table {
    margin-block-start: 1rem;
  }
  .export-bar {
    display: flex;
    align-items: end;
    gap: 1rem;
  }
  .empty h2 {
    margin-block-end: 0.4rem;
  }
  .empty p {
    margin: 0;
  }
</style>
