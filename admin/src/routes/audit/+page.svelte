<script lang="ts">
  // Audit log (US11, FR-036): admin actions newest first, filtered by period, user, action and
  // branch, older pages on demand ("load older" follows `nextCursor`), each entry's before and
  // after side by side. Branch managers get only their branches' entries: the server filters.
  import { api, call } from '$lib/api/client';
  import type { AuditEntry } from '$lib/api/types';
  import AuditDetail from '$lib/audit/AuditDetail.svelte';
  import { actionKey, auditParams, DEFAULT_DAYS, filterProblem, KNOWN_ACTIONS, userOptions, type AuditFilters, type UserOption } from '$lib/audit/query';
  import { can } from '$lib/auth/permissions';
  import { session } from '$lib/auth/session.svelte';
  import { i18n, localized, t } from '$lib/i18n/index.svelte';
  import { describeError } from '$lib/setup/text';
  import { formatDateTime } from '$lib/time/format';
  import { lastDays } from '$lib/time/period';
  import { serverClock } from '$lib/time/serverClock';
  import Button from '$lib/ui/Button.svelte';
  import Table, { type Column } from '$lib/ui/Table.svelte';
  import { untrack } from 'svelte';

  const branches = $derived(session.branches);
  const multiBranch = $derived(branches.length > 1);
  /** Dates of the filters are days of the selected branch. */
  const timeZone = $derived(session.selectedBranch?.timezone ?? branches[0]?.timezone ?? 'UTC');
  const collator = $derived(new Intl.Collator(i18n.lang, { sensitivity: 'base' }));

  const fresh = (): AuditFilters => ({ period: lastDays(DEFAULT_DAYS, serverClock.now(), timeZone), userId: '', action: '', branchId: '' });

  /** What the form shows; `applied` is what the list shows. */
  let draft = $state<AuditFilters>(fresh());
  let applied = $state<AuditFilters>(fresh());
  const problem = $derived(filterProblem(draft));

  let entries = $state<AuditEntry[]>([]);
  let nextCursor = $state<string | null>(null);
  let loaded = $state(false);
  let loading = $state(false);
  let loadError = $state('');
  /** Answers of a replaced query are dropped. */
  let generation = 0;

  /** Users met in the log so far, for the user filter of managers (they cannot list users). */
  let seen = $state<{ userId: string | null; username: string }[]>([]);

  async function load(more = false) {
    const gen = more ? generation : ++generation;
    const query = auditParams(applied, timeZone, more ? nextCursor : null);
    loading = true;
    try {
      const res = await call(api.GET('/audit', { params: { query } }));
      if (gen !== generation) return;
      entries = more ? [...entries, ...res.items] : res.items;
      nextCursor = res.nextCursor;
      const known = new Set(seen.map((u) => u.userId));
      for (const e of res.items)
        if (e.userId && !known.has(e.userId)) {
          known.add(e.userId);
          seen.push({ userId: e.userId, username: e.username });
        }
      loadError = '';
      loaded = true;
    } catch (e) {
      if (gen !== generation) return;
      loadError = describeError(e);
    } finally {
      if (gen === generation) loading = false;
    }
  }

  // A new query whenever the applied filters (or the branch timezone of their dates) change.
  $effect(() => {
    void applied;
    void timeZone;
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
  let listed = $state<UserOption[] | null>(null);
  $effect(() => {
    if (!can(session.user?.role, 'setup.edit')) return;
    call(api.GET('/users'), { quiet: true })
      .then((r) => (listed = r.items.map((u) => ({ id: u.id, name: u.displayName ? `${u.displayName} (${u.username})` : u.username }))))
      .catch(() => (listed = null));
  });
  const users = $derived(
    userOptions(listed, seen, draft.userId ? { id: draft.userId, name: seen.find((s) => s.userId === draft.userId)?.username ?? draft.userId } : null, collator),
  );

  const actions = $derived(
    [...KNOWN_ACTIONS, ...(draft.action && !KNOWN_ACTIONS.includes(draft.action) ? [draft.action] : [])].map((a) => ({ value: a, label: actionLabel(a) })),
  );

  function actionLabel(action: string): string {
    const key = actionKey(action);
    return key ? t(key) : action;
  }
  function branchLabel(id: string | null): string {
    if (!id) return t('audit.bankWide');
    return localized(branches.find((b) => b.id === id)?.name) || id;
  }
  const userLabel = (e: AuditEntry) => (e.userId ? e.username : t('audit.system'));
  /** An entry's time is read in its branch's timezone; bank-wide ones in the selected branch's. */
  const entryZone = (e: AuditEntry) => branches.find((b) => b.id === e.branchId)?.timezone ?? timeZone;
  const when = (e: AuditEntry) => formatDateTime(e.at, entryZone(e), i18n.lang);

  let detailOpen = $state(false);
  let detail = $state<AuditEntry | null>(null);
  function openDetail(e: AuditEntry) {
    detail = e;
    detailOpen = true;
  }

  // Newest first as the server sends them: no column sort, so "load older" appends below.
  const columns: Column<AuditEntry>[] = $derived([
    { key: 'at', label: t('audit.col.when'), cell: whenCell },
    { key: 'user', label: t('audit.col.user'), cell: userCell },
    { key: 'action', label: t('audit.col.action'), cell: actionCell },
    ...(multiBranch ? [{ key: 'branch', label: t('audit.col.branch'), cell: branchCell }] : []),
    { key: 'object', label: t('audit.col.object'), cell: objectCell },
    { key: 'details', label: t('audit.col.details'), cell: detailsCell, align: 'end' as const },
  ]);
</script>

{#snippet whenCell(e: AuditEntry)}<span class="num" data-testid="audit-when">{when(e)}</span>{/snippet}
{#snippet userCell(e: AuditEntry)}<bdi data-testid="audit-user" class:muted={!e.userId}>{userLabel(e)}</bdi>{/snippet}
{#snippet actionCell(e: AuditEntry)}<span data-testid="audit-action" data-action={e.action}>{actionLabel(e.action)}</span>{/snippet}
{#snippet branchCell(e: AuditEntry)}<bdi data-testid="audit-branch" class:muted={!e.branchId}>{branchLabel(e.branchId)}</bdi>{/snippet}
{#snippet objectCell(e: AuditEntry)}{#if e.entityId}<span dir="ltr" class="code">{e.entityId}</span>{/if}{/snippet}
{#snippet detailsCell(e: AuditEntry)}
  <Button variant="ghost" data-testid="audit-open" aria-label={t('audit.openNamed', { action: actionLabel(e.action), user: userLabel(e), when: when(e) })} onclick={() => openDetail(e)}>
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
    <select name="user" bind:value={draft.userId}>
      <option value="">{t('audit.anyUser')}</option>
      {#each users as u (u.id)}<option value={u.id}>{u.name}</option>{/each}
    </select>
  </label>
  <label>
    <span>{t('audit.action')}</span>
    <select name="action" bind:value={draft.action}>
      <option value="">{t('audit.anyAction')}</option>
      {#each actions as a (a.value)}<option value={a.value}>{a.label}</option>{/each}
    </select>
  </label>
  {#if multiBranch}
    <label>
      <span>{t('audit.branch')}</span>
      <select name="branch" bind:value={draft.branchId}>
        <option value="">{t('audit.allBranches')}</option>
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

{#if loadError && !loaded}
  <p class="alert-error" role="alert">{loadError} <Button onclick={() => load()}>{t('common.retry')}</Button></p>
{:else if !loaded}
  <p class="muted">{t('common.loading')}</p>
{:else}
  <div data-testid="audit-list" aria-busy={loading || undefined}>
    <Table rows={entries} {columns} rowKey={(e) => e.id} caption={t('audit.caption')} empty={t('audit.empty')} />
  </div>
  <div class="more">
    {#if entries.length}<span class="muted" data-testid="audit-count">{t('audit.shown', { count: entries.length })}</span>{/if}
    {#if loadError}
      <p class="alert-error" role="alert">{loadError} <Button onclick={() => load(!!nextCursor)}>{t('common.retry')}</Button></p>
    {:else if nextCursor}
      <Button data-testid="audit-older" busy={loading} onclick={() => load(true)}>{t('audit.loadOlder')}</Button>
    {:else if entries.length}
      <span class="muted" data-testid="audit-end">{t('audit.end')}</span>
    {/if}
  </div>
{/if}

<AuditDetail bind:open={detailOpen} entry={detail} {actionLabel} {branchLabel} {userLabel} timeZone={entryZone} />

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
