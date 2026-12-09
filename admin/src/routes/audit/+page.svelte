<script lang="ts">
  // Audit log (US11, FR-036): admin actions newest first, filtered by period, user, action and
  // branch, older pages on demand ("load older" follows `next_cursor`), each entry's before and
  // after side by side. Branch managers get only their branches' entries: the server filters.
  import { api, call } from '$lib/api/client';
  import type { audit_entry } from '$lib/api/types';
  import AuditDetail from '$lib/audit/AuditDetail.svelte';
  import { action_key, audit_params, DEFAULT_DAYS, filter_problem, KNOWN_ACTIONS, user_options, type audit_filters, type user_option } from '$lib/audit/query';
  import { can } from '$lib/auth/permissions';
  import { session } from '$lib/auth/session.svelte';
  import { i18n, localized, t } from '$lib/i18n/index.svelte';
  import { describe_error } from '$lib/setup/text';
  import { format_date_time } from '$lib/time/format';
  import { last_days } from '$lib/time/period';
  import { server_clock } from '$lib/time/server_clock';
  import Button from '$lib/ui/Button.svelte';
  import Table, { type column } from '$lib/ui/Table.svelte';
  import { untrack } from 'svelte';

  const branches = $derived(session.branches);
  const multi_branch = $derived(branches.length > 1);
  /** Dates of the filters are days of the selected branch. */
  const time_zone = $derived(session.selected_branch?.timezone ?? branches[0]?.timezone ?? 'UTC');
  const collator = $derived(new Intl.Collator(i18n.lang, { sensitivity: 'base' }));

  const fresh = (): audit_filters => ({ period: last_days(DEFAULT_DAYS, server_clock.now(), time_zone), user_id: '', action: '', branch_id: '' });

  /** What the form shows; `applied` is what the list shows. */
  let draft = $state<audit_filters>(fresh());
  let applied = $state<audit_filters>(fresh());
  const problem = $derived(filter_problem(draft));

  let entries = $state<audit_entry[]>([]);
  let next_cursor = $state<string | null>(null);
  let loaded = $state(false);
  let loading = $state(false);
  let load_error = $state('');
  /** Answers of a replaced query are dropped. */
  let generation = 0;

  /** Users met in the log so far, for the user filter of managers (they cannot list users). */
  let seen = $state<{ user_id: number | null; username: string }[]>([]);

  async function load(more = false) {
    const gen = more ? generation : ++generation;
    const query = audit_params(applied, time_zone, more ? next_cursor : null);
    loading = true;
    try {
      const res = await call(api.GET('/audit', { params: { query } }));
      if (gen !== generation) return;
      entries = more ? [...entries, ...res.items] : res.items;
      next_cursor = res.next_cursor;
      const known = new Set(seen.map((u) => u.user_id));
      for (const e of res.items)
        if (e.user_id && !known.has(e.user_id)) {
          known.add(e.user_id);
          seen.push({ user_id: e.user_id, username: e.username });
        }
      load_error = '';
      loaded = true;
    } catch (e) {
      if (gen !== generation) return;
      load_error = describe_error(e);
    } finally {
      if (gen === generation) loading = false;
    }
  }

  // A new query whenever the applied filters (or the branch timezone of their dates) change.
  $effect(() => {
    void applied;
    void time_zone;
    untrack(() => load());
  });

  function apply(e: SubmitEvent) {
    e.preventDefault();
    if (problem) return;
    applied = $state.snapshot(draft);
  }

  function clear() {
    draft = fresh();
    applied = fresh();
  }

  // Users offered in the filter: the user list for bank admins (GET /users), else `seen`.
  let listed = $state<user_option[] | null>(null);
  $effect(() => {
    if (!can(session.user?.role, 'setup.edit')) return;
    call(api.GET('/users'), { quiet: true })
      .then((r) => (listed = r.items.map((u) => ({ id: u.id, name: u.display_name ? `${u.display_name} (${u.username})` : u.username }))))
      .catch(() => (listed = null));
  });
  const users = $derived(
    user_options(
      listed,
      seen,
      draft.user_id ? { id: Number(draft.user_id), name: seen.find((s) => s.user_id === Number(draft.user_id))?.username ?? draft.user_id } : null,
      collator,
    ),
  );

  const actions = $derived(
    [...KNOWN_ACTIONS, ...(draft.action && !KNOWN_ACTIONS.includes(draft.action) ? [draft.action] : [])].map((a) => ({ value: a, label: action_label(a) })),
  );

  function action_label(action: string): string {
    const key = action_key(action);
    return key ? t(key) : action;
  }
  function branch_label(id: number | null): string {
    if (id === null) return t('audit.bank_wide');
    return localized(branches.find((b) => b.id === id)?.name) || String(id);
  }
  const user_label = (e: audit_entry) => (e.user_id ? e.username : t('audit.system'));
  /** An entry's time is read in its branch's timezone; bank-wide ones in the selected branch's. */
  const entry_zone = (e: audit_entry) => branches.find((b) => b.id === e.branch_id)?.timezone ?? time_zone;
  const when = (e: audit_entry) => format_date_time(e.at, entry_zone(e), i18n.lang);

  let detail_open = $state(false);
  let detail = $state<audit_entry | null>(null);
  function open_detail(e: audit_entry) {
    detail = e;
    detail_open = true;
  }

  // Newest first as the server sends them: no column sort, so "load older" appends below.
  const columns: column<audit_entry>[] = $derived([
    { key: 'at', label: t('audit.col.when'), cell: when_cell },
    { key: 'user', label: t('audit.col.user'), cell: user_cell },
    { key: 'action', label: t('audit.col.action'), cell: action_cell },
    ...(multi_branch ? [{ key: 'branch', label: t('audit.col.branch'), cell: branch_cell }] : []),
    { key: 'object', label: t('audit.col.object'), cell: object_cell },
    { key: 'details', label: t('audit.col.details'), cell: details_cell, align: 'end' as const },
  ]);
</script>

{#snippet when_cell(e: audit_entry)}<span class="num" data-testid="audit-when">{when(e)}</span>{/snippet}
{#snippet user_cell(e: audit_entry)}<bdi data-testid="audit-user" class:muted={!e.user_id}>{user_label(e)}</bdi>{/snippet}
{#snippet action_cell(e: audit_entry)}<span data-testid="audit-action" data-action={e.action}>{action_label(e.action)}</span>{/snippet}
{#snippet branch_cell(e: audit_entry)}<bdi data-testid="audit-branch" class:muted={!e.branch_id}>{branch_label(e.branch_id)}</bdi>{/snippet}
{#snippet object_cell(e: audit_entry)}{#if e.entity_id}<span dir="ltr" class="code">{e.entity_id}</span>{/if}{/snippet}
{#snippet details_cell(e: audit_entry)}
  <Button variant="ghost" data-testid="audit-open" aria-label={t('audit.open_named', { action: action_label(e.action), user: user_label(e), when: when(e) })} onclick={() => open_detail(e)}>
    {t('audit.open')}
  </Button>
{/snippet}

<h1>{t('nav.audit')}</h1>
<p class="muted">{t('audit.intro')}</p>

<form class="filters card" data-testid="audit-filters" onsubmit={apply} aria-label={t('audit.filters')}>
  <label>
    <span>{t('audit.from')}</span>
    <input type="date" name="from" bind:value={draft.period.from} max={draft.period.to} required aria-invalid={problem ? 'true' : undefined} />
  </label>
  <label>
    <span>{t('audit.to')}</span>
    <input type="date" name="to" bind:value={draft.period.to} min={draft.period.from} required aria-invalid={problem ? 'true' : undefined} />
  </label>
  <label>
    <span>{t('audit.user')}</span>
    <select name="user" bind:value={draft.user_id}>
      <option value="">{t('audit.any_user')}</option>
      {#each users as u (u.id)}<option value={u.id}>{u.name}</option>{/each}
    </select>
  </label>
  <label>
    <span>{t('audit.action')}</span>
    <select name="action" bind:value={draft.action}>
      <option value="">{t('audit.any_action')}</option>
      {#each actions as a (a.value)}<option value={a.value}>{a.label}</option>{/each}
    </select>
  </label>
  {#if multi_branch}
    <label>
      <span>{t('audit.branch')}</span>
      <select name="branch" bind:value={draft.branch_id}>
        <option value="">{t('audit.all_branches')}</option>
        {#each branches as b (b.id)}<option value={b.id}>{localized(b.name)}</option>{/each}
      </select>
    </label>
  {/if}
  <div class="buttons">
    <Button type="submit" variant="primary" data-testid="audit-apply" disabled={!!problem}>{t('audit.apply')}</Button>
    <Button variant="ghost" data-testid="audit-clear" onclick={clear}>{t('audit.clear')}</Button>
  </div>
  {#if problem}<p class="alert-error problem" role="alert">{t(`audit.problem.${problem}`)}</p>{/if}
</form>

{#if load_error && !loaded}
  <p class="alert-error" role="alert">{load_error} <Button onclick={() => load()}>{t('common.retry')}</Button></p>
{:else if !loaded}
  <p class="muted">{t('common.loading')}</p>
{:else}
  <div data-testid="audit-list" aria-busy={loading || undefined}>
    <Table rows={entries} {columns} row_key={(e) => e.id} caption={t('audit.caption')} empty={t('audit.empty')} />
  </div>
  <div class="more">
    {#if entries.length}<span class="muted" data-testid="audit-count">{t('audit.shown', { count: entries.length })}</span>{/if}
    {#if load_error}
      <p class="alert-error" role="alert">{load_error} <Button onclick={() => load(!!next_cursor)}>{t('common.retry')}</Button></p>
    {:else if next_cursor}
      <Button data-testid="audit-older" busy={loading} onclick={() => load(true)}>{t('audit.load_older')}</Button>
    {:else if entries.length}
      <span class="muted" data-testid="audit-end">{t('audit.end')}</span>
    {/if}
  </div>
{/if}

<AuditDetail bind:open={detail_open} entry={detail} {action_label} {branch_label} {user_label} time_zone={entry_zone} />

<style>
  .filters {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 0.75rem 1rem;
    margin-block: 1rem;
  }
  .filters label {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .filters label span {
    font-size: 0.9rem;
    font-weight: 600;
  }
  .buttons {
    display: flex;
    gap: 0.5rem;
  }
  .problem {
    flex-basis: 100%;
    margin: 0;
  }
  .code {
    font-family: ui-monospace, monospace;
    font-size: 0.9em;
  }
  .more {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    margin-block-start: 0.75rem;
  }
</style>
