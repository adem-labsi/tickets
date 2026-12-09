<script lang="ts">
  // Live view of the selected branch (US2): queues per service, counters, today's tickets.
  // Everything comes from the branch store (snapshot + events, research R4); the page never
  // polls. Cancel and reset go through REST; their effect arrives as events.
  import { api, call } from '$lib/api/client';
  import { api_error } from '$lib/api/errors';
  import type { ticket_t } from '$lib/api/types';
  import { can } from '$lib/auth/permissions';
  import { session } from '$lib/auth/session.svelte';
  import { error_message } from '$lib/i18n/errors';
  import { i18n, localized, t } from '$lib/i18n/index.svelte';
  import { branch_store } from '$lib/live/branch_store.svelte';
  import { counter_rows, filter_tickets, is_cancellable, service_rows, TICKET_STATUSES, type service_row, type ticket_status } from '$lib/live/view';
  import { format_duration, format_time } from '$lib/time/format';
  import Button from '$lib/ui/Button.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import LiveBadge from '$lib/ui/LiveBadge.svelte';
  import Table, { type column } from '$lib/ui/Table.svelte';
  import { toasts } from '$lib/ui/toast.svelte';

  /** Rows shown before "show more": a busy day has a few thousand tickets. */
  const PAGE = 200;

  const role = $derived(session.user?.role);
  const can_cancel = $derived(can(role, 'ticket.cancel'));
  const can_reset = $derived(can(role, 'queue.reset'));
  const data = $derived(branch_store.data);
  const time_zone = $derived(data?.branch.timezone ?? session.selected_branch?.timezone ?? 'UTC');

  const services = $derived(data ? service_rows(data) : []);
  const service_by_id = $derived(new Map((data?.services ?? []).map((s) => [s.id, s])));
  const counters = $derived(data ? counter_rows(data, branch_store.agents) : []);
  const counter_by_id = $derived(new Map((data?.counters ?? []).map((c) => [c.id, c])));

  // Ticket search and filters.
  let number = $state('');
  let service_id = $state('');
  let status = $state<ticket_status | ''>('');
  let limit = $state(PAGE);
  const tickets = $derived(data ? filter_tickets(data.tickets, { number, service_id: service_id ? Number(service_id) : undefined, status: status || undefined }) : []);
  const shown = $derived(tickets.slice(0, limit));
  $effect(() => {
    void number, service_id, status;
    limit = PAGE;
  });

  const describe = (e: unknown) => {
    const m = error_message(e instanceof api_error ? e : { status: 0, code: 'unreachable' });
    return t(m.key, m.params);
  };
  const service_name = (id: number) => localized(service_by_id.get(id)?.name) || String(id);

  // Cancel one ticket.
  let cancelling = $state<ticket_t | null>(null);
  let cancel_open = $state(false);
  function ask_cancel(tk: ticket_t) {
    cancelling = tk;
    cancel_open = true;
  }
  async function confirm_cancel() {
    const tk = cancelling!;
    await call(api.POST('/tickets/{ticket_id}/cancel', { params: { path: { ticket_id: tk.id } } }));
    toasts.push('success', t('live.cancel.done', { number: tk.number }));
  }

  // Reset a service's queue.
  let resetting = $state<service_row | null>(null);
  let reset_open = $state(false);
  function ask_reset(row: service_row) {
    resetting = row;
    reset_open = true;
  }
  async function confirm_reset() {
    const row = resetting!;
    const branch_id = branch_store.branch_id!;
    const r = await call(api.POST('/services/{service_id}/reset', { params: { path: { service_id: row.service.id }, query: { branch_id } } }));
    toasts.push('success', t('live.reset.done', { count: r.cancelled, service: localized(row.service.name) }));
  }

  const columns: column<ticket_t>[] = $derived([
    { key: 'number', label: t('live.tickets.number'), sort_value: (r) => r.number, cell: number_cell },
    { key: 'service', label: t('live.tickets.service'), sort_value: (r) => service_name(r.service_id), cell: service_cell },
    { key: 'status', label: t('live.tickets.status'), sort_value: (r) => TICKET_STATUSES.indexOf(r.status), cell: status_cell },
    { key: 'issued', label: t('live.tickets.issued_at'), sort_value: (r) => r.issued_at, cell: issued_cell },
    { key: 'counter', label: t('live.tickets.counter'), sort_value: (r) => (r.counter_id ? counter_by_id.get(r.counter_id)?.number : undefined), cell: counter_cell },
    ...(can_cancel ? [{ key: 'actions', label: t('live.tickets.actions'), cell: actions_cell, align: 'end' as const }] : []),
  ]);
</script>

{#snippet number_cell(r: ticket_t)}<strong class="num" data-testid="ticket-number">{r.number}</strong>{/snippet}
{#snippet service_cell(r: ticket_t)}<bdi>{service_name(r.service_id)}</bdi>{/snippet}
{#snippet status_cell(r: ticket_t)}<span class="status s-{r.status}" data-testid="ticket-status">{t(`ticket.status.${r.status}`)}</span>{/snippet}
{#snippet issued_cell(r: ticket_t)}<span class="num">{format_time(r.issued_at, time_zone, i18n.lang)}</span>{/snippet}
{#snippet counter_cell(r: ticket_t)}{@const c = r.counter_id ? counter_by_id.get(r.counter_id) : undefined}{c ? c.number : '—'}{/snippet}
{#snippet actions_cell(r: ticket_t)}
  {#if is_cancellable(r)}
    <Button variant="ghost" data-testid="cancel-ticket" aria-label={t('live.cancel.label', { number: r.number })} onclick={() => ask_cancel(r)}>{t('live.cancel.action')}</Button>
  {/if}
{/snippet}

<header class="head">
  <h1>{t('live.title')} · <bdi data-testid="branch-name">{localized(data?.branch.name ?? session.selected_branch?.name)}</bdi></h1>
  <LiveBadge status={branch_store.status} offline_since={branch_store.offline_since} {time_zone} />
</header>

{#if !data}
  <p class="muted">{t('common.loading')}</p>
{:else}
  <section aria-labelledby="h-queues">
    <h2 id="h-queues">{t('live.queues.title')}</h2>
    {#if services.length === 0}
      <p class="muted">{t('live.queues.none')}</p>
    {/if}
    <ul class="cards">
      {#each services as row (row.service.id)}
        <li class="card svc" data-testid="service-card" data-service={row.service.id}>
          <div class="svc-head">
            <span class="code" style:background={row.service.color ?? 'var(--primary)'}>{row.service.code}</span>
            <bdi class="svc-name">{localized(row.service.name)}</bdi>
          </div>
          <div class="waiting">
            <span class="big num" data-testid="waiting-count">{row.waiting}</span>
            <span class="muted">{t('live.queues.waiting', { count: row.waiting })}</span>
          </div>
          <dl>
            <dt>{t('live.queues.estimate')}</dt>
            <dd class="num">{row.estimated_wait === null ? '—' : format_duration(row.estimated_wait, i18n.lang)}</dd>
            <dt>{t('live.queues.last_call')}</dt>
            <dd>
              {#if row.last_call}
                <span class="num">{t('live.queues.last_call_value', { number: row.last_call.number, counter: row.last_call.counter_number, time: format_time(row.last_call.called_at, time_zone, i18n.lang) })}</span>
              {:else}—{/if}
            </dd>
          </dl>
          {#if can_reset}
            <Button variant="secondary" data-testid="reset-queue" disabled={row.waiting === 0} onclick={() => ask_reset(row)}>{t('live.reset.action')}</Button>
          {/if}
        </li>
      {/each}
    </ul>
  </section>

  <section aria-labelledby="h-counters">
    <h2 id="h-counters">{t('live.counters.title')}</h2>
    <table class="counters">
      <thead>
        <tr>
          <th scope="col">{t('live.counters.counter')}</th>
          <th scope="col">{t('live.counters.status')}</th>
          <th scope="col">{t('live.counters.agent')}</th>
          <th scope="col">{t('live.counters.current')}</th>
        </tr>
      </thead>
      <tbody>
        {#each counters as row (row.counter.id)}
          <tr data-testid="counter-row" data-counter={row.counter.id}>
            <td><bdi>{localized(row.counter.name)}</bdi></td>
            <td><span class="status c-{row.status}" data-testid="counter-status">{t(`counter.status.${row.status}`)}</span></td>
            <td>
              {#if row.agent_name}<bdi>{row.agent_name}</bdi>
              {:else if row.agent_user_id}<span class="muted">{t('live.counters.agent_present')}</span>
              {:else}—{/if}
            </td>
            <td data-testid="counter-ticket">
              {#if row.current_ticket}
                <strong class="num">{row.current_ticket.number}</strong>
                <span class="muted">· {t(`ticket.status.${row.current_ticket.status}`)}</span>
              {:else}—{/if}
            </td>
          </tr>
        {:else}
          <tr><td colspan="4" class="muted">{t('live.counters.none')}</td></tr>
        {/each}
      </tbody>
    </table>
  </section>

  <section aria-labelledby="h-tickets">
    <h2 id="h-tickets">{t('live.tickets.title')}</h2>
    <div class="toolbar" role="search">
      <label>
        <span>{t('live.tickets.search_number')}</span>
        <input type="search" name="number" bind:value={number} autocomplete="off" dir="ltr" placeholder="A045" />
      </label>
      <label>
        <span>{t('live.tickets.service')}</span>
        <select name="service" bind:value={service_id}>
          <option value="">{t('live.tickets.all_services')}</option>
          {#each data.services as s (s.id)}<option value={s.id}>{s.code} · {localized(s.name)}</option>{/each}
        </select>
      </label>
      <label>
        <span>{t('live.tickets.status')}</span>
        <select name="status" bind:value={status}>
          <option value="">{t('live.tickets.all_statuses')}</option>
          {#each TICKET_STATUSES as st (st)}<option value={st}>{t(`ticket.status.${st}`)}</option>{/each}
        </select>
      </label>
      <span class="muted count" data-testid="ticket-count">{t('live.tickets.count', { count: tickets.length })}</span>
    </div>

    {#if branch_store.tickets_error && branch_store.status === 'live'}
      <p class="err" role="alert">
        {describe(branch_store.tickets_error)}
        <Button onclick={() => branch_store.reload_tickets()}>{t('common.retry')}</Button>
      </p>
    {:else if !data.tickets_loaded}
      <p class="muted" data-testid="tickets-loading">{t('live.tickets.loading')}</p>
    {/if}

    <Table rows={shown} {columns} row_key={(r) => r.id} caption={t('live.tickets.title')} empty={t('live.tickets.none')} />
    {#if tickets.length > shown.length}
      <p><Button onclick={() => (limit += PAGE)}>{t('live.tickets.more', { count: tickets.length - shown.length })}</Button></p>
    {/if}
  </section>
{/if}

<ConfirmDialog
  bind:open={cancel_open}
  title={t('live.cancel.title')}
  message={t('live.cancel.message')}
  affected={cancelling ? [`${cancelling.number} · ${service_name(cancelling.service_id)}`] : []}
  confirm_label={t('live.cancel.confirm')}
  danger
  irreversible
  onconfirm={confirm_cancel}
  describe_error={describe}
/>

<ConfirmDialog
  bind:open={reset_open}
  title={t('live.reset.title')}
  message={t('live.reset.message', { count: resetting?.waiting ?? 0 })}
  affected={resetting ? [localized(resetting.service.name)] : []}
  confirm_label={t('live.reset.confirm')}
  danger
  irreversible
  onconfirm={confirm_reset}
  describe_error={describe}
/>

<style>
  .head {
    display: flex;
    align-items: center;
    gap: 1rem;
    flex-wrap: wrap;
  }
  .head h1 {
    margin: 0;
  }
  section {
    margin-block-start: 1.5rem;
  }
  h2 {
    font-size: 1.1rem;
    margin-block: 0 0.6rem;
  }
  .cards {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr));
    gap: var(--gap);
  }
  .svc {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .svc-head {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .code {
    color: #fff;
    font-weight: 700;
    border-radius: var(--radius);
    padding-inline: 0.5rem;
    min-inline-size: 1.8rem;
    text-align: center;
  }
  .svc-name {
    font-weight: 600;
  }
  .waiting {
    display: flex;
    align-items: baseline;
    gap: 0.4rem;
  }
  .big {
    font-size: 2.2rem;
    font-weight: 700;
    line-height: 1;
  }
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0.2rem 0.75rem;
    margin: 0;
    font-size: 0.9rem;
  }
  dt {
    color: var(--text-muted);
  }
  dd {
    margin: 0;
  }
  .counters {
    inline-size: 100%;
    border-collapse: collapse;
    background: var(--surface);
  }
  .counters th,
  .counters td {
    padding-block: 0.45rem;
    padding-inline: 0.6rem;
    border-block-end: 1px solid var(--border);
    text-align: start;
  }
  .counters th {
    background: var(--surface-2);
  }
  .status {
    display: inline-block;
    padding-inline: 0.5rem;
    border-radius: 999px;
    font-size: 0.85rem;
    background: var(--surface-2);
  }
  .s-waiting,
  .c-paused {
    background: var(--warning-bg);
    color: var(--warning);
  }
  .s-called,
  .s-serving,
  .c-open {
    background: var(--success-bg);
    color: var(--success);
  }
  .s-missed,
  .s-cancelled {
    background: var(--danger-bg);
    color: var(--danger);
  }
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: var(--gap);
    margin-block-end: 0.6rem;
  }
  .toolbar label {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    font-size: 0.85rem;
  }
  .count {
    margin-inline-start: auto;
  }
  .err {
    color: var(--danger);
    background: var(--danger-bg);
    padding: 0.5rem 0.75rem;
    border-radius: var(--radius);
    display: flex;
    gap: 0.75rem;
    align-items: center;
  }
</style>
