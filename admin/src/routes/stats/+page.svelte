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
  import { isAbort } from '$lib/api/errors';
  import type { StatsBreakdownRow, StatsSeries, StatsSummary } from '$lib/api/types';
  import { session } from '$lib/auth/session.svelte';
  import BarChart from '$lib/charts/BarChart.svelte';
  import LineChart from '$lib/charts/LineChart.svelte';
  import { i18n, localized, t } from '$lib/i18n/index.svelte';
  import { describeError } from '$lib/setup/text';
  import {
    baseParams,
    breakdownsFor,
    exportFileName,
    intervalFor,
    isDurationMetric,
    isEmpty,
    MAX_DAYS,
    METRICS,
    periodProblem,
    pickBreakdown,
    presetOf,
    presetPeriod,
    PRESETS,
    type BreakdownBy,
    type ExportFormat,
    type Metric,
    type Preset,
    type StatsQuery,
  } from '$lib/stats/query';
  import { formatDayMonth, formatDuration, formatTime, locale } from '$lib/time/format';
  import { serverClock } from '$lib/time/serverClock';
  import Button from '$lib/ui/Button.svelte';
  import Table, { type Column } from '$lib/ui/Table.svelte';
  import { toasts } from '$lib/ui/toast.svelte';

  // ------------------------------------------------------------------ what is asked

  const timeZone = $derived(session.selectedBranch?.timezone ?? session.branches[0]?.timezone ?? 'UTC');
  const several = $derived(session.branches.length > 1);
  const allBranches = $derived(several && page.url.searchParams.get('scope') === 'all');

  // Last 7 days by default, taken once from the server clock.
  let from = $state('');
  let to = $state('');
  {
    const p = presetPeriod('last7', serverClock.now(), session.selectedBranch?.timezone ?? session.branches[0]?.timezone ?? 'UTC');
    from = p.from;
    to = p.to;
  }
  const period = $derived({ from, to });
  const problem = $derived(periodProblem(period));
  const preset = $derived(problem ? null : presetOf(period, serverClock.now(), timeZone));

  let metric = $state<Metric>('issued');
  let wantedBy = $state<BreakdownBy | null>(null);
  const offered = $derived(breakdownsFor(session.user?.role, allBranches));
  const by = $derived(pickBreakdown(wantedBy, offered));
  let format = $state<ExportFormat>('xlsx');

  const query = $derived<StatsQuery | null>(
    problem || (!allBranches && !session.selectedBranchId) ? null : { period, branchId: allBranches ? null : session.selectedBranchId, timeZone },
  );
  const interval = $derived(intervalFor(period));

  function choosePreset(p: Preset | 'custom') {
    if (p === 'custom') return;
    const next = presetPeriod(p, serverClock.now(), timeZone);
    from = next.from;
    to = next.to;
  }

  function chooseScope(scope: string) {
    const q = new URLSearchParams(page.url.searchParams);
    if (scope === 'all') q.set('scope', 'all');
    else q.delete('scope');
    const s = q.toString();
    void goto(`${base}/stats${s ? `?${s}` : ''}`, { replaceState: true, keepFocus: true, noScroll: true });
  }

  // ------------------------------------------------------------------ server answers

  let summary = $state<StatsSummary | null>(null);
  let series = $state<StatsSeries | null>(null);
  let rows = $state<StatsBreakdownRow[] | null>(null);
  let rowsBy = $state<BreakdownBy | null>(null);
  let loadError = $state<string | null>(null);
  let retries = $state(0);

  /** Run one `/stats/*` read; a newer one aborts it (its answer is dropped). */
  function read<D>(run: (signal: AbortSignal) => Promise<D>, done: (d: D) => void): () => void {
    const ctrl = new AbortController();
    run(ctrl.signal).then(
      (d) => {
        if (!ctrl.signal.aborted) done(d);
      },
      (e) => {
        if (!isAbort(e) && !ctrl.signal.aborted) loadError = describeError(e);
      },
    );
    return () => ctrl.abort();
  }

  $effect(() => {
    void retries;
    if (!query) return;
    const params = baseParams(query);
    summary = null;
    loadError = null;
    return read((signal) => call(api.GET('/stats/summary', { params: { query: params }, signal })), (d) => (summary = d));
  });

  $effect(() => {
    void retries;
    if (!query) return;
    const params = { ...baseParams(query), metric, interval: intervalFor(query.period) };
    return read((signal) => call(api.GET('/stats/timeseries', { params: { query: params }, signal })), (d) => (series = d));
  });

  $effect(() => {
    void retries;
    if (!query) return;
    const params = { ...baseParams(query), by };
    const asked = by;
    return read(
      (signal) => call(api.GET('/stats/breakdown', { params: { query: params }, signal })),
      (d) => {
        rows = d.items;
        rowsBy = asked;
      },
    );
  });

  // Branch and service names in the interface language (the server's labels are French).
  let serviceNames = $state<Map<string, string>>(new Map());
  $effect(() => {
    void call(api.GET('/services')).then(
      (r) => (serviceNames = new Map(r.items.map((s) => [s.id, localized(s.name)]))),
      () => {},
    );
  });
  function rowLabel(r: StatsBreakdownRow, kind: BreakdownBy): string {
    if (kind === 'branch') {
      const b = session.branches.find((x) => x.id === r.key);
      if (b) return localized(b.name);
    }
    if (kind === 'service') return serviceNames.get(r.key) ?? r.label;
    return r.label;
  }

  // ------------------------------------------------------------------ display

  const empty = $derived(summary !== null && isEmpty(summary));
  const numberFormat = $derived(new Intl.NumberFormat(locale(i18n.lang)));
  const show = (v: number | null | undefined, duration: boolean) => (v == null ? '—' : duration ? formatDuration(v, i18n.lang) : numberFormat.format(v));

  const FIGURES = ['issued', 'served', 'missed', 'cancelled', 'transferred', 'avgWaitSec', 'p90WaitSec', 'maxWaitSec', 'avgServiceSec'] as const;

  const formatX = (iso: string) => (series?.interval === 'hour' ? formatTime(iso, timeZone, i18n.lang) : formatDayMonth(iso, timeZone, i18n.lang));
  const formatY = (v: number) => show(v, isDurationMetric(metric));
  const seriesReady = $derived(series !== null && series.metric === metric && series.interval === interval);

  type Row = StatsBreakdownRow & { name: string };
  const shownRows = $derived.by<Row[]>(() => {
    if (!rows || !rowsBy) return [];
    const list = rows.map((r) => ({ ...r, name: rowLabel(r, rowsBy!) }));
    // Hours stay in clock order; everything else, the busiest first.
    return rowsBy === 'hourOfDay' ? list : list.sort((a, b) => b.issued - a.issued);
  });

  const columns: Column<Row>[] = $derived([
    { key: 'name', label: t(`stats.by.${rowsBy ?? by}`), sortValue: (r) => r.name, cell: nameCell },
    { key: 'issued', label: t('stats.figure.issued'), sortValue: (r) => r.issued, cell: issuedCell, align: 'end' },
    { key: 'served', label: t('stats.figure.served'), sortValue: (r) => r.served, cell: servedCell, align: 'end' },
    { key: 'missed', label: t('stats.figure.missed'), sortValue: (r) => r.missed, cell: missedCell, align: 'end' },
    { key: 'avgWaitSec', label: t('stats.figure.avgWaitSec'), sortValue: (r) => r.avgWaitSec, cell: waitCell, align: 'end' },
    { key: 'avgServiceSec', label: t('stats.figure.avgServiceSec'), sortValue: (r) => r.avgServiceSec, cell: serviceCell, align: 'end' },
  ]);

  // ------------------------------------------------------------------ export

  let exporting = $state(false);
  async function exportFile() {
    if (!query) return;
    exporting = true;
    const name = exportFileName(query.period, format);
    try {
      const blob = await call(api.GET('/stats/export', { params: { query: { ...baseParams(query), format } }, parseAs: 'blob' }));
      const url = URL.createObjectURL(blob as Blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      toasts.push('error', describeError(e));
    } finally {
      exporting = false;
    }
  }
</script>

{#snippet nameCell(r: Row)}<bdi>{r.name}</bdi>{/snippet}
{#snippet issuedCell(r: Row)}<span class="num">{show(r.issued, false)}</span>{/snippet}
{#snippet servedCell(r: Row)}<span class="num">{show(r.served, false)}</span>{/snippet}
{#snippet missedCell(r: Row)}<span class="num">{show(r.missed, false)}</span>{/snippet}
{#snippet waitCell(r: Row)}<span class="num">{show(r.avgWaitSec, true)}</span>{/snippet}
{#snippet serviceCell(r: Row)}<span class="num">{show(r.avgServiceSec, true)}</span>{/snippet}

<h1>{t('nav.stats')}</h1>
<p class="muted intro">{t('stats.intro')}</p>

<form class="filters" onsubmit={(e) => e.preventDefault()} aria-label={t('stats.period')}>
  {#if several}
    <label>
      <span>{t('stats.scope')}</span>
      <select name="scope" value={allBranches ? 'all' : 'branch'} onchange={(e) => chooseScope(e.currentTarget.value)}>
        <option value="branch">{localized(session.selectedBranch?.name)}</option>
        <option value="all">{t('stats.scope.all')}</option>
      </select>
    </label>
  {/if}
  <label>
    <span>{t('stats.preset')}</span>
    <select name="preset" value={preset ?? 'custom'} onchange={(e) => choosePreset(e.currentTarget.value as Preset | 'custom')}>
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
{:else if loadError}
  <p class="alert-error" role="alert">{loadError} <Button onclick={() => retries++}>{t('common.retry')}</Button></p>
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
    {#if seriesReady && series}
      <div data-testid="stats-chart" data-metric={series.metric} data-interval={series.interval}>
        <LineChart points={series.points} label={t(`stats.figure.${series.metric}`)} xLabel={t(series.interval === 'hour' ? 'stats.hour' : 'stats.day')} unit={isDurationMetric(series.metric) ? 60 : 1} {formatX} {formatY} />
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
        <select name="by" value={by} onchange={(e) => (wantedBy = e.currentTarget.value as BreakdownBy)}>
          {#each offered as b (b)}<option value={b}>{t(`stats.by.${b}`)}</option>{/each}
        </select>
      </label>
    </div>
    {#if rows && rowsBy === by}
      <div data-testid="stats-breakdown" data-by={rowsBy}>
        <BarChart rows={shownRows.map((r) => ({ key: r.key, label: r.name, value: r[metric] }))} label={t(`stats.figure.${metric}`)} format={formatY} />
        <div class="table">
          <Table rows={shownRows} {columns} rowKey={(r) => r.key} caption={t('stats.breakdown.title')} empty={t('stats.breakdown.none')} />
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
      <Button variant="primary" data-testid="stats-export" busy={exporting} onclick={exportFile}>{t('stats.export.action')}</Button>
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
