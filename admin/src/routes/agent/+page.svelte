<script lang="ts">
  // Counter screen (guichet): the agent opens, pauses or closes the counter, calls the next
  // customer (or one from the queue), calls again, starts, finishes, marks absent or transfers.
  // State comes from GET /live?client=counter, read again on each /events event; actions are
  // POST /counters/{id}/…; the server decides, a refusal is shown in the agent's language.
  import { onDestroy } from 'svelte';
  import { api, call, report_auth_error } from '$lib/api/client';
  import { api_error, error_from_response, unreachable_error } from '$lib/api/errors';
  import type { live, ticket_t } from '$lib/api/types';
  import { session, sign_out, unauthorized } from '$lib/auth/session.svelte';
  import { get_token } from '$lib/auth/token';
  import { actions_of, pick_counter, queues_of, waiting_total, type counter_action } from '$lib/guichet/counter';
  import { error_message } from '$lib/i18n/errors';
  import { localized, t } from '$lib/i18n/index.svelte';
  import { branch_store_t } from '$lib/live/branch_store.svelte';
  import Button from '$lib/ui/Button.svelte';
  import LanguageSwitch from '$lib/ui/LanguageSwitch.svelte';
  import LiveBadge from '$lib/ui/LiveBadge.svelte';
  import { toasts } from '$lib/ui/toast.svelte';

  const COUNTER_KEY = 'bq.guichet.counter';

  const store = new branch_store_t({
    fetch_live: (branch_id) => call(api.GET('/live', { params: { query: { client: 'counter', branch_id } } }), { quiet: true }) as Promise<live>,
    fetch_agents: async () => [], // the counter screen names no agents
  });
  store.set_hooks({ on_unauthorized: unauthorized });
  onDestroy(() => store.stop());

  function stored_counter(): number | null {
    try {
      const v = Number(localStorage.getItem(COUNTER_KEY));
      return Number.isInteger(v) && v > 0 ? v : null;
    } catch {
      return null;
    }
  }

  let chosen = $state<number | null>(stored_counter());
  /** Chosen here when the agent has several branches; else the first (the session may load them after this page). */
  let chosen_branch = $state<number | null>(null);
  const branch_id = $derived(session.branches.find((b) => b.id === chosen_branch)?.id ?? session.branches[0]?.id ?? null);
  $effect(() => store.select(branch_id));

  const data = $derived(store.data);
  const counters = $derived((data?.counters ?? []).filter((c) => c.active).toSorted((a, b) => a.number - b.number));
  const counter = $derived(pick_counter(counters, chosen, session.user?.counter_id ?? null));
  /** The answer of the last action, until the tickets read again have it. */
  let last_ticket = $state.raw<ticket_t | null>(null);
  const current = $derived.by(() => {
    const id = counter?.current_ticket_id;
    if (!id) return null;
    return data?.tickets.get(id) ?? (last_ticket?.id === id ? last_ticket : null);
  });
  const actions = $derived(counter ? actions_of(counter, current) : new Set<counter_action>());
  const queues = $derived(counter && data ? queues_of(counter, data.queues) : []);
  const services = $derived(data?.services ?? []);
  const service_name = (id: number | null | undefined) => localized(services.find((s) => s.id === id)?.name);
  const transfer_enabled = $derived(data?.settings['transfer.enabled'] !== false);
  const time_zone = $derived(data?.branch.timezone ?? session.branches[0]?.timezone ?? 'UTC');

  let busy = $state<counter_action | `call-${number}` | null>(null);
  let transfer_to = $state<number | null>(null);
  let transfer_position = $state<'front' | 'back'>('back');
  const transfer_targets = $derived(services.filter((s) => s.active && s.id !== current?.service_id));

  function choose(id: number) {
    chosen = id;
    try {
      localStorage.setItem(COUNTER_KEY, String(id));
    } catch {
      /* this tab only */
    }
  }

  /** POST an action of the counter; the answer (a ticket or the counter), or null after an error shown to the agent. */
  async function post(action: string, body: object = {}): Promise<unknown> {
    const token = get_token();
    let res: Response;
    try {
      res = await fetch(`/counters/${counter!.id}/${action}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
        body: JSON.stringify(body),
      });
    } catch (e) {
      throw unreachable_error(e);
    }
    if (!res.ok) {
      const error = await error_from_response(res);
      report_auth_error(error);
      throw error;
    }
    return res.json();
  }

  async function act(action: counter_action | `call-${number}`, path: string, body: object = {}) {
    if (!counter || busy) return;
    busy = action;
    try {
      const answer = (await post(path, body)) as Record<string, unknown>;
      if (typeof answer.number === 'string') last_ticket = answer as unknown as ticket_t;
      if (path === 'transfer') {
        toasts.push('success', t('guichet.transferred', { number: String(answer.number ?? ''), service: service_name(Number(answer.service_id)) }));
        transfer_to = null;
      }
      store.resync();
    } catch (e) {
      if (e instanceof api_error) {
        if (e.status !== 401) {
          const m = error_message(e);
          toasts.push('error', t(m.key, m.params));
        }
      } else throw e;
    } finally {
      busy = null;
    }
  }

  const ago = (iso: string | null | undefined) => {
    if (!iso) return '';
    const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
    return t('guichet.minutes', { count: min });
  };
</script>

<div class="screen" data-testid="guichet-page">
  <header class="top">
    <strong data-testid="guichet-title">
      {#if counter}{t('guichet.title', { number: counter.number })}{:else}{t('nav.agent')}{/if}
    </strong>
    {#if session.branches.length > 1}
      <select name="branch" value={branch_id} onchange={(e) => (chosen_branch = Number(e.currentTarget.value))} aria-label={t('guichet.branch')}>
        {#each session.branches as b (b.id)}<option value={b.id}>{localized(b.name)}</option>{/each}
      </select>
    {/if}
    <LiveBadge status={store.status} offline_since={store.offline_since} {time_zone} />
    <span class="spacer"></span>
    <LanguageSwitch />
    {#if session.user}<span class="user"><bdi>{session.user.display_name}</bdi></span>{/if}
    <Button onclick={() => sign_out()}>{t('shell.sign_out')}</Button>
  </header>

  {#if !data}
    <p class="muted center">{t('live.badge.connecting')}</p>
  {:else}
    <div class="pick">
      <label>
        {t('guichet.choose_counter')}
        <select name="counter" data-testid="counter-select" value={counter?.id ?? ''} onchange={(e) => choose(Number(e.currentTarget.value))}>
          {#if !counter}<option value="" disabled>—</option>{/if}
          {#each counters as c (c.id)}
            <option value={c.id}>{t('guichet.title', { number: c.number })} · {c.service_ids.map((id) => services.find((s) => s.id === id)?.code ?? '').join(' ')}</option>
          {/each}
        </select>
      </label>
    </div>

    {#if !counter}
      <p class="card center" data-testid="no-counter">{t('guichet.no_counter')}</p>
    {:else}
      <div class="grid">
        <section class="card main" aria-labelledby="current-h">
          <div class="state">
            <span class="status {counter.status}" data-testid="counter-status" data-status={counter.status}>{t(`counter.status.${counter.status}`)}</span>
            <span class="spacer"></span>
            {#if actions.has('open')}<Button data-testid="action-open" busy={busy === 'open'} onclick={() => act('open', 'open', { agent_user_id: session.user?.id })}>{t('guichet.open')}</Button>{/if}
            {#if actions.has('pause')}<Button data-testid="action-pause" busy={busy === 'pause'} onclick={() => act('pause', 'pause')}>{t('guichet.pause')}</Button>{/if}
            {#if actions.has('close')}<Button data-testid="action-close" busy={busy === 'close'} onclick={() => act('close', 'close')}>{t('guichet.close')}</Button>{/if}
          </div>

          <h2 id="current-h">{t('guichet.current')}</h2>
          {#if counter.current_ticket_id}
            <div class="ticket" data-testid="current-ticket" data-status={current?.status ?? ''}>
              <span class="number num" data-testid="current-number">{current?.number ?? '…'}</span>
              <span>{service_name(current?.service_id)}</span>
              {#if current}
                <span class="muted" data-testid="current-status">{t(`ticket.status.${current.status}`)}{#if current.recall_count > 0} · {t('guichet.recalls', { count: current.recall_count })}{/if}</span>
              {/if}
            </div>
          {:else}
            <p class="muted" data-testid="no-current">{counter.status === 'open' ? t('guichet.none') : t('guichet.closed_hint')}</p>
          {/if}

          <div class="actions">
            {#if actions.has('recall')}<Button data-testid="action-recall" busy={busy === 'recall'} onclick={() => act('recall', 'recall')}>{t('guichet.recall')}</Button>{/if}
            {#if actions.has('start')}<Button variant="primary" data-testid="action-start" busy={busy === 'start'} onclick={() => act('start', 'start')}>{t('guichet.start')}</Button>{/if}
            {#if actions.has('complete')}<Button variant="primary" data-testid="action-complete" busy={busy === 'complete'} onclick={() => act('complete', 'complete')}>{t('guichet.complete')}</Button>{/if}
            {#if actions.has('miss')}<Button variant="danger" data-testid="action-miss" busy={busy === 'miss'} onclick={() => act('miss', 'miss')}>{t('guichet.miss')}</Button>{/if}
          </div>

          {#if actions.has('transfer') && transfer_enabled && transfer_targets.length}
            <form class="transfer" data-testid="transfer" onsubmit={(e) => (e.preventDefault(), transfer_to && act('transfer', 'transfer', { to_service_id: transfer_to, position: transfer_position }))}>
              <label>
                {t('guichet.transfer_to')}
                <select name="to_service" value={transfer_to ?? ''} onchange={(e) => (transfer_to = Number(e.currentTarget.value) || null)}>
                  <option value="">—</option>
                  {#each transfer_targets as s (s.id)}<option value={s.id}>{s.code} · {localized(s.name)}</option>{/each}
                </select>
              </label>
              <label>
                <select name="position" bind:value={transfer_position}>
                  <option value="back">{t('guichet.transfer_back')}</option>
                  <option value="front">{t('guichet.transfer_front')}</option>
                </select>
              </label>
              <Button type="submit" data-testid="action-transfer" disabled={!transfer_to} busy={busy === 'transfer'}>{t('guichet.transfer')}</Button>
            </form>
          {/if}

          <Button
            variant="primary"
            class="btn primary next"
            data-testid="action-call-next"
            disabled={!actions.has('call-next') || waiting_total(queues) === 0}
            busy={busy === 'call-next'}
            onclick={() => act('call-next', 'call-next')}
          >
            {t('guichet.call_next')}
          </Button>
        </section>

        <section class="card queue" aria-labelledby="queue-h">
          <h2 id="queue-h">{t('guichet.queue')} <span class="muted num" data-testid="waiting-total">({waiting_total(queues)})</span></h2>
          {#each queues as q (q.service_id)}
            <div class="service" data-testid="queue-service" data-service={q.service_id}>
              <h3>
                {service_name(q.service_id)}
                <span class="muted">· {t('guichet.waiting', { count: q.waiting_count })}</span>
              </h3>
              {#if q.next_tickets.length === 0}
                <p class="muted">{t('guichet.empty')}</p>
              {:else}
                <ul>
                  {#each q.next_tickets as tk (tk.id)}
                    <li data-testid="waiting-ticket" data-ticket={tk.id}>
                      <span class="num strong">{tk.number}</span>
                      <span class="muted">{ago(tk.issued_at)}</span>
                      <span class="spacer"></span>
                      <Button
                        data-testid="call-ticket"
                        disabled={!actions.has('call-next')}
                        busy={busy === `call-${tk.id}`}
                        onclick={() => act(`call-${tk.id}`, 'call-ticket', { ticket_id: tk.id })}
                      >
                        {t('guichet.call_this')}
                      </Button>
                    </li>
                  {/each}
                </ul>
              {/if}
            </div>
          {/each}
        </section>
      </div>
    {/if}
  {/if}
</div>

<style>
  .screen {
    min-block-size: 100vh;
    display: flex;
    flex-direction: column;
    gap: 1rem;
    padding-block-end: 1rem;
  }
  .top {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding-block: 0.5rem;
    padding-inline: 1rem;
    background: var(--surface);
    border-block-end: 1px solid var(--border);
  }
  .top strong {
    font-size: 1.15rem;
  }
  .spacer {
    flex: 1;
  }
  .pick {
    padding-inline: 1rem;
  }
  .pick select {
    inline-size: auto;
    margin-inline-start: 0.5rem;
  }
  .center {
    text-align: center;
    margin-inline: 1rem;
  }
  .grid {
    display: grid;
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
    gap: 1rem;
    padding-inline: 1rem;
  }
  @media (max-width: 800px) {
    .grid {
      grid-template-columns: 1fr;
    }
  }
  .card {
    padding: 1rem;
  }
  .main {
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
  }
  .state,
  .actions,
  .transfer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  .transfer select {
    inline-size: auto;
  }
  .status {
    font-weight: 600;
    padding-block: 0.15rem;
    padding-inline: 0.6rem;
    border-radius: 999px;
    background: var(--surface-2);
  }
  .status.open {
    background: #d8f0dc;
    color: #1d5e2a;
  }
  .status.paused {
    background: #fff0c8;
    color: #6b4e00;
  }
  h2 {
    margin: 0;
    font-size: 1rem;
  }
  .ticket {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .number {
    font-size: 3.5rem;
    font-weight: 700;
    line-height: 1.1;
  }
  .main :global(.next) {
    justify-content: center;
    font-size: 1.3rem;
    padding-block: 0.9rem;
  }
  .queue h3 {
    font-size: 0.95rem;
    margin-block: 0.75rem 0.4rem;
  }
  .queue ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .queue li {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding-block: 0.3rem;
    border-block-end: 1px solid var(--border);
  }
  .strong {
    font-weight: 600;
  }
</style>
