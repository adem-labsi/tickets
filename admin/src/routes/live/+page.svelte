<script lang="ts">
  // Live view of the selected branch (US2): queues per service, counters, today's tickets.
  // Everything comes from the branch store (snapshot + events, research R4); the page never
  // polls. Cancel and reset go through REST; their effect arrives as events.
  import { api, call } from '$lib/api/client';
  import { ApiError } from '$lib/api/errors';
  import type { Ticket } from '$lib/api/types';
  import { can } from '$lib/auth/permissions';
  import { session } from '$lib/auth/session.svelte';
  import { errorMessage } from '$lib/i18n/errors';
  import { i18n, localized, t } from '$lib/i18n/index.svelte';
  import { branchStore } from '$lib/live/branchStore.svelte';
  import { counterRows, filterTickets, isCancellable, serviceRows, TICKET_STATUSES, type ServiceRow, type TicketStatus } from '$lib/live/view';
  import { formatDuration, formatTime } from '$lib/time/format';
  import Button from '$lib/ui/Button.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import LiveBadge from '$lib/ui/LiveBadge.svelte';
  import Table, { type Column } from '$lib/ui/Table.svelte';
  import { toasts } from '$lib/ui/toast.svelte';

  /** Rows shown before "show more": a busy day has a few thousand tickets. */
  const PAGE = 200;

  const role = $derived(session.user?.role);
  const canCancel = $derived(can(role, 'ticket.cancel'));
  const canReset = $derived(can(role, 'queue.reset'));
  const data = $derived(branchStore.data);
  const timeZone = $derived(data?.branch.timezone ?? session.selectedBranch?.timezone ?? 'UTC');

  // Agent names: GET /users is for bank admins and above; other roles see "signed in".
  let agentNames = $state.raw<ReadonlyMap<string, string>>(new Map());
  $effect(() => {
    const branchId = branchStore.branchId;
    agentNames = new Map();
    if (!branchId || !can(role, 'setup.edit')) return;
    let stale = false;
    call(api.GET('/users', { params: { query: { branchId } } }))
      .then((r) => {
        if (!stale) agentNames = new Map(r.items.map((u) => [u.id, u.displayName]));
      })
      .catch(() => {
        /* names are a convenience; the counter row still shows the agent is there */
      });
    return () => (stale = true);
  });

  const services = $derived(data ? serviceRows(data) : []);
  const serviceById = $derived(new Map((data?.services ?? []).map((s) => [s.id, s])));
  const counters = $derived(data ? counterRows(data, agentNames) : []);
  const counterById = $derived(new Map((data?.counters ?? []).map((c) => [c.id, c])));

  // Ticket search and filters.
  let number = $state('');
  let serviceId = $state('');
  let status = $state<TicketStatus | ''>('');
  let limit = $state(PAGE);
  const tickets = $derived(data ? filterTickets(data.tickets, { number, serviceId, status: status || undefined }) : []);
  const shown = $derived(tickets.slice(0, limit));
  $effect(() => {
    void number, serviceId, status;
    limit = PAGE;
  });

  const describe = (e: unknown) => {
    const m = errorMessage(e instanceof ApiError ? e : { status: 0, code: 'unreachable' });
    return t(m.key, m.params);
  };
  const serviceName = (id: string) => localized(serviceById.get(id)?.name) || id;

  // Cancel one ticket.
  let cancelling = $state<Ticket | null>(null);
  let cancelOpen = $state(false);
  function askCancel(tk: Ticket) {
    cancelling = tk;
    cancelOpen = true;
  }
  async function confirmCancel() {
    const tk = cancelling!;
    await call(api.POST('/tickets/{ticketId}/cancel', { params: { path: { ticketId: tk.id } } }));
    toasts.push('success', t('live.cancel.done', { number: tk.number }));
  }

  // Reset a service's queue.
  let resetting = $state<ServiceRow | null>(null);
  let resetOpen = $state(false);
  function askReset(row: ServiceRow) {
    resetting = row;
    resetOpen = true;
  }
  async function confirmReset() {
    const row = resetting!;
    const branchId = branchStore.branchId!;
    const r = await call(api.POST('/services/{serviceId}/reset', { params: { path: { serviceId: row.service.id }, query: { branchId } } }));
    toasts.push('success', t('live.reset.done', { count: r.cancelled, service: localized(row.service.name) }));
  }

  const columns: Column<Ticket>[] = $derived([
    { key: 'number', label: t('live.tickets.number'), sortValue: (r) => r.number, cell: numberCell },
    { key: 'service', label: t('live.tickets.service'), sortValue: (r) => serviceName(r.serviceId), cell: serviceCell },
    { key: 'status', label: t('live.tickets.status'), sortValue: (r) => TICKET_STATUSES.indexOf(r.status), cell: statusCell },
    { key: 'issued', label: t('live.tickets.issuedAt'), sortValue: (r) => r.issuedAt, cell: issuedCell },
    { key: 'counter', label: t('live.tickets.counter'), sortValue: (r) => counterById.get(r.counterId ?? '')?.number, cell: counterCell },
    ...(canCancel ? [{ key: 'actions', label: t('live.tickets.actions'), cell: actionsCell, align: 'end' as const }] : []),
  ]);
</script>

{#snippet numberCell(r: Ticket)}<strong class="num" data-testid="ticket-number">{r.number}</strong>{/snippet}
{#snippet serviceCell(r: Ticket)}<bdi>{serviceName(r.serviceId)}</bdi>{/snippet}
{#snippet statusCell(r: Ticket)}<span class="status s-{r.status}" data-testid="ticket-status">{t(`ticket.status.${r.status}`)}</span>{/snippet}
{#snippet issuedCell(r: Ticket)}<span class="num">{formatTime(r.issuedAt, timeZone, i18n.lang)}</span>{/snippet}
{#snippet counterCell(r: Ticket)}{@const c = counterById.get(r.counterId ?? '')}{c ? c.number : '—'}{/snippet}
{#snippet actionsCell(r: Ticket)}
  {#if isCancellable(r)}
    <Button variant="ghost" data-testid="cancel-ticket" aria-label={t('live.cancel.label', { number: r.number })} onclick={() => askCancel(r)}>{t('live.cancel.action')}</Button>
  {/if}
{/snippet}

<header class="head">
  <h1>{t('live.title')} · <bdi data-testid="branch-name">{localized(data?.branch.name ?? session.selectedBranch?.name)}</bdi></h1>
  <LiveBadge status={branchStore.status} offlineSince={branchStore.offlineSince} {timeZone} />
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
            <dd class="num">{row.estimatedWait === null ? '—' : formatDuration(row.estimatedWait, i18n.lang)}</dd>
            <dt>{t('live.queues.lastCall')}</dt>
            <dd>
              {#if row.lastCall}
                <span class="num">{t('live.queues.lastCallValue', { number: row.lastCall.number, counter: row.lastCall.counterNumber, time: formatTime(row.lastCall.calledAt, timeZone, i18n.lang) })}</span>
              {:else}—{/if}
            </dd>
          </dl>
          {#if canReset}
            <Button variant="secondary" data-testid="reset-queue" disabled={row.waiting === 0} onclick={() => askReset(row)}>{t('live.reset.action')}</Button>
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
              {#if row.agentName}<bdi>{row.agentName}</bdi>
              {:else if row.agentUserId}<span class="muted">{t('live.counters.agentPresent')}</span>
              {:else}—{/if}
            </td>
            <td data-testid="counter-ticket">
              {#if row.currentTicket}
                <strong class="num">{row.currentTicket.number}</strong>
                <span class="muted">· {t(`ticket.status.${row.currentTicket.status}`)}</span>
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
        <span>{t('live.tickets.searchNumber')}</span>
        <input type="search" name="number" bind:value={number} autocomplete="off" dir="ltr" placeholder="A045" />
      </label>
      <label>
        <span>{t('live.tickets.service')}</span>
        <select name="service" bind:value={serviceId}>
          <option value="">{t('live.tickets.allServices')}</option>
          {#each data.services as s (s.id)}<option value={s.id}>{s.code} · {localized(s.name)}</option>{/each}
        </select>
      </label>
      <label>
        <span>{t('live.tickets.status')}</span>
        <select name="status" bind:value={status}>
          <option value="">{t('live.tickets.allStatuses')}</option>
          {#each TICKET_STATUSES as st (st)}<option value={st}>{t(`ticket.status.${st}`)}</option>{/each}
        </select>
      </label>
      <span class="muted count" data-testid="ticket-count">{t('live.tickets.count', { count: tickets.length })}</span>
    </div>

    {#if branchStore.ticketsError && branchStore.status === 'live'}
      <p class="err" role="alert">
        {describe(branchStore.ticketsError)}
        <Button onclick={() => branchStore.reloadTickets()}>{t('common.retry')}</Button>
      </p>
    {:else if !data.ticketsLoaded}
      <p class="muted" data-testid="tickets-loading">{t('live.tickets.loading')}</p>
    {/if}

    <Table rows={shown} {columns} rowKey={(r) => r.id} caption={t('live.tickets.title')} empty={t('live.tickets.none')} />
    {#if tickets.length > shown.length}
      <p><Button onclick={() => (limit += PAGE)}>{t('live.tickets.more', { count: tickets.length - shown.length })}</Button></p>
    {/if}
  </section>
{/if}

<ConfirmDialog
  bind:open={cancelOpen}
  title={t('live.cancel.title')}
  message={t('live.cancel.message')}
  affected={cancelling ? [`${cancelling.number} · ${serviceName(cancelling.serviceId)}`] : []}
  confirmLabel={t('live.cancel.confirm')}
  danger
  irreversible
  onconfirm={confirmCancel}
  describeError={describe}
/>

<ConfirmDialog
  bind:open={resetOpen}
  title={t('live.reset.title')}
  message={t('live.reset.message', { count: resetting?.waiting ?? 0 })}
  affected={resetting ? [localized(resetting.service.name)] : []}
  confirmLabel={t('live.reset.confirm')}
  danger
  irreversible
  onconfirm={confirmReset}
  describeError={describe}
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
