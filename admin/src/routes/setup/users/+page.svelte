<script lang="ts">
  // Staff accounts (US3, T052). A bank admin gives any role below theirs; only a superadmin
  // gives bank_admin or superadmin (AS6), and accounts with those roles are theirs to manage.
  // An agent's counter is one of its branches' counters (AS7). Nobody deletes their own
  // account (AS8).
  import { api, call } from '$lib/api/client';
  import { fieldErrors } from '$lib/api/fieldErrors';
  import type { Counter, Role, User } from '$lib/api/types';
  import { ROLES } from '$lib/auth/permissions';
  import { session } from '$lib/auth/session.svelte';
  import { i18n, localized, t } from '$lib/i18n/index.svelte';
  import { describeError, fieldText, say } from '$lib/setup/text';
  import {
    ALL_BRANCH_ROLES,
    canManageUser,
    countersForBranches,
    grantableRoles,
    hasErrors,
    PASSWORD_MIN,
    USERNAME_MAX,
    validateUser,
    type FieldErrors,
    type UserDraft,
  } from '$lib/setup/validate';
  import { formatDateTime } from '$lib/time/format';
  import Button from '$lib/ui/Button.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import Field from '$lib/ui/Field.svelte';
  import FormDialog from '$lib/ui/FormDialog.svelte';
  import Table, { type Column } from '$lib/ui/Table.svelte';
  import { toasts } from '$lib/ui/toast.svelte';

  const me = $derived(session.user);
  const actor = $derived(me?.role);
  const branches = $derived(session.branches);
  const branchName = (id: string) => localized(branches.find((b) => b.id === id)?.name) || id;
  const timeZone = $derived(session.selectedBranch?.timezone ?? 'UTC');

  let users = $state<User[]>([]);
  let counters = $state<Counter[]>([]);
  let loaded = $state(false);
  let loadError = $state('');

  async function load() {
    try {
      const ids = session.branches.map((b) => b.id);
      const [u, ...cs] = await Promise.all([call(api.GET('/users')), ...ids.map((branchId) => call(api.GET('/counters', { params: { query: { branchId } } })))]);
      users = u.items;
      counters = cs.flatMap((c) => c.items);
      loadError = '';
    } catch (e) {
      loadError = describeError(e);
    }
    loaded = true;
  }
  $effect(() => {
    void load();
  });

  const counterById = $derived(new Map(counters.map((c) => [c.id, c])));
  const counterLabel = (c: Counter) => (branches.length > 1 ? `${branchName(c.branchId)} · ${localized(c.name)}` : localized(c.name));

  const canEdit = (u: User) => u.id === me?.id || canManageUser(actor, u.role);
  const canDelete = (u: User) => u.id !== me?.id && canManageUser(actor, u.role);

  // Search.
  let search = $state('');
  const matches = (u: User) => {
    const q = search.trim().toLowerCase();
    return !q || u.displayName.toLowerCase().includes(q) || u.username.toLowerCase().includes(q);
  };

  // Create / edit.
  let open = $state(false);
  let editing = $state<User | null>(null);
  let draft = $state<UserDraft>({ username: '', displayName: '', role: 'agent', password: '', active: true, branchIds: [], counterId: null });
  let errors = $state<FieldErrors>({});
  let formError = $state('');

  const isSelf = $derived(!!editing && editing.id === me?.id);
  /** Roles in the list: those this user may give, plus the account's own when editing it. */
  const roleChoices = $derived.by(() => {
    const allowed = grantableRoles(actor);
    return ROLES.filter((r) => allowed.includes(r) || r === editing?.role);
  });
  const counterChoices = $derived(countersForBranches(counters, draft.branchIds));

  function openForm(u: User | null) {
    editing = u;
    const firstBranch = session.selectedBranchId ? [session.selectedBranchId] : [];
    draft = u
      ? { username: u.username, displayName: u.displayName, role: u.role, password: '', active: u.active, branchIds: [...u.branchIds], counterId: u.counterId ?? null }
      : { username: '', displayName: '', role: 'agent', password: '', active: true, branchIds: firstBranch, counterId: null };
    errors = {};
    formError = '';
    open = true;
  }

  function toggleBranch(id: string, on: boolean) {
    draft.branchIds = on ? [...draft.branchIds, id] : draft.branchIds.filter((x) => x !== id);
    if (draft.counterId && !countersForBranches(counters, draft.branchIds).some((c) => c.id === draft.counterId)) draft.counterId = null;
  }

  async function save(): Promise<boolean> {
    errors = validateUser(draft, { mode: editing ? 'edit' : 'create', actor, users, selfId: editing?.id, currentRole: editing?.role, counters });
    formError = '';
    if (hasErrors(errors)) return false;
    const counterId = draft.role === 'agent' ? draft.counterId : null;
    const common = { displayName: draft.displayName.trim(), active: draft.active, branchIds: draft.branchIds, counterId };
    try {
      if (editing) {
        const body = { ...common, ...(draft.role !== editing.role ? { role: draft.role } : {}), ...(draft.password ? { password: draft.password } : {}) };
        await call(api.PATCH('/users/{userId}', { params: { path: { userId: editing.id } }, body }));
      } else {
        await call(api.POST('/users', { body: { ...common, username: draft.username.trim(), role: draft.role, password: draft.password } }));
      }
    } catch (e) {
      const r = fieldErrors(e);
      errors = r.fields;
      formError = say(r.form);
      return false;
    }
    toasts.push('success', t(editing ? 'setup.saved' : 'setup.created', { name: common.displayName }));
    await load();
    return true;
  }

  // Delete.
  let target = $state<User | null>(null);
  let deleteOpen = $state(false);
  async function confirmDelete() {
    const u = target!;
    await call(api.DELETE('/users/{userId}', { params: { path: { userId: u.id } } }));
    toasts.push('success', t('setup.deleted', { name: u.displayName }));
    await load();
  }

  const branchesText = (u: User) => (u.branchIds.length ? u.branchIds.map(branchName).join(', ') : t('setup.users.allBranches'));

  const columns: Column<User>[] = $derived([
    { key: 'name', label: t('setup.users.displayName'), sortValue: (r) => r.displayName, cell: nameCell },
    { key: 'username', label: t('setup.users.username'), sortValue: (r) => r.username, cell: usernameCell },
    { key: 'role', label: t('setup.users.role'), sortValue: (r) => ROLES.indexOf(r.role), cell: roleCell },
    { key: 'branches', label: t('setup.users.branches'), sortValue: branchesText, cell: branchesCell },
    { key: 'counter', label: t('setup.users.counter'), sortValue: (r) => counterById.get(r.counterId ?? '')?.number, cell: counterCell },
    { key: 'active', label: t('setup.active'), sortValue: (r) => Number(r.active), cell: activeCell },
    { key: 'login', label: t('setup.users.lastLogin'), sortValue: (r) => r.lastLoginAt ?? '', cell: loginCell },
    { key: 'actions', label: t('setup.actions'), cell: actionsCell, align: 'end' },
  ]);
</script>

{#snippet nameCell(r: User)}<span data-testid="user-row" data-username={r.username}><bdi>{r.displayName}</bdi>{#if r.id === me?.id} <span class="muted">({t('setup.users.you')})</span>{/if}</span>{/snippet}
{#snippet usernameCell(r: User)}<span dir="ltr">{r.username}</span>{/snippet}
{#snippet roleCell(r: User)}{t(`role.${r.role}`)}{/snippet}
{#snippet branchesCell(r: User)}<bdi>{branchesText(r)}</bdi>{/snippet}
{#snippet counterCell(r: User)}{@const c = counterById.get(r.counterId ?? '')}{#if c}<bdi>{counterLabel(c)}</bdi>{:else}—{/if}{/snippet}
{#snippet activeCell(r: User)}<span class="chip" class:on={r.active} class:off={!r.active}>{r.active ? t('setup.active') : t('setup.inactive')}</span>{/snippet}
{#snippet loginCell(r: User)}{#if r.lastLoginAt}<span class="num">{formatDateTime(r.lastLoginAt, timeZone, i18n.lang)}</span>{:else}<span class="muted">{t('setup.users.never')}</span>{/if}{/snippet}
{#snippet actionsCell(r: User)}
  {#if canEdit(r)}
    <Button variant="ghost" data-testid="edit" aria-label={t('setup.editNamed', { name: r.displayName })} onclick={() => openForm(r)}>{t('common.edit')}</Button>
  {/if}
  {#if canDelete(r)}
    <Button
      variant="ghost"
      data-testid="delete"
      aria-label={t('setup.deleteNamed', { name: r.displayName })}
      onclick={() => {
        target = r;
        deleteOpen = true;
      }}>{t('common.delete')}</Button
    >
  {/if}
{/snippet}

<div class="page-bar">
  <label class="search">
    <span class="visually-hidden">{t('common.search')}</span>
    <input type="search" name="search" placeholder={t('setup.users.search')} autocomplete="off" bind:value={search} />
  </label>
  <Button variant="primary" data-testid="setup-new" onclick={() => openForm(null)}>{t('setup.users.new')}</Button>
</div>

{#if loadError}
  <p class="alert-error" role="alert">{loadError} <Button onclick={load}>{t('common.retry')}</Button></p>
{:else if !loaded}
  <p class="muted">{t('common.loading')}</p>
{:else}
  <Table rows={users} {columns} filter={matches} rowKey={(r) => r.id} caption={t('setup.tab.users')} initialSort={{ key: 'name', dir: 1 }} />
{/if}

<FormDialog bind:open title={editing ? t('setup.users.edit') : t('setup.users.new')} onsubmit={save} {formError} wide testid="user-form">
  <div class="cols">
    <div>
      <Field label={t('setup.users.displayName')} required error={fieldText(errors, 'displayName')}>
        {#snippet children(a)}<input {...a} name="displayName" autocomplete="off" bind:value={draft.displayName} />{/snippet}
      </Field>
      <Field label={t('setup.users.username')} required={!editing} error={fieldText(errors, 'username')} help={editing ? t('setup.users.usernameFixed') : undefined} dir="ltr">
        {#snippet children(a)}<input {...a} name="username" autocomplete="off" maxlength={USERNAME_MAX} disabled={!!editing} bind:value={draft.username} />{/snippet}
      </Field>
      <Field
        label={editing ? t('setup.users.newPassword') : t('setup.users.password')}
        required={!editing}
        error={fieldText(errors, 'password')}
        help={t(editing ? 'setup.users.passwordKeep' : 'setup.users.passwordHelp', { min: PASSWORD_MIN })}
        dir="ltr"
      >
        {#snippet children(a)}<input {...a} name="password" type="password" autocomplete="new-password" bind:value={draft.password} />{/snippet}
      </Field>
      <Field label={t('setup.users.role')} required error={fieldText(errors, 'role')} help={isSelf ? t('setup.users.ownRole') : t('setup.users.roleHelp')}>
        {#snippet children(a)}
          <select {...a} name="role" disabled={isSelf} bind:value={draft.role}>
            {#each roleChoices as r (r)}<option value={r}>{t(`role.${r}`)}</option>{/each}
          </select>
        {/snippet}
      </Field>
      <label class="check"><input type="checkbox" name="active" disabled={isSelf} bind:checked={draft.active} /> {t('setup.users.activeLabel')}</label>
    </div>
    <div>
      <fieldset class="group" class:invalid={!!fieldText(errors, 'branchIds')} aria-describedby={fieldText(errors, 'branchIds') ? 'br-err' : undefined}>
        <legend>{t('setup.users.branches')}{#if !ALL_BRANCH_ROLES.includes(draft.role)}<span aria-hidden="true"> *</span>{/if}</legend>
        <small class="muted">{t(ALL_BRANCH_ROLES.includes(draft.role) ? 'setup.users.branchesAll' : 'setup.users.branchesHelp')}</small>
        {#each branches as b (b.id)}
          <label class="check">
            <input type="checkbox" name="branchIds" value={b.id} checked={draft.branchIds.includes(b.id)} onchange={(e) => toggleBranch(b.id, e.currentTarget.checked)} />
            <bdi>{localized(b.name)}</bdi>
          </label>
        {/each}
        {#if fieldText(errors, 'branchIds')}<small id="br-err" class="error" role="alert">{fieldText(errors, 'branchIds')}</small>{/if}
      </fieldset>
      {#if draft.role === 'agent'}
        <Field label={t('setup.users.counter')} error={fieldText(errors, 'counterId')} help={t('setup.users.counterHelp')}>
          {#snippet children(a)}
            <select {...a} name="counterId" value={draft.counterId ?? ''} onchange={(e) => (draft.counterId = e.currentTarget.value || null)}>
              <option value="">{t('setup.users.noCounter')}</option>
              {#each counterChoices as c (c.id)}<option value={c.id}>{counterLabel(c)}</option>{/each}
            </select>
          {/snippet}
        </Field>
      {/if}
    </div>
  </div>
</FormDialog>

<ConfirmDialog
  bind:open={deleteOpen}
  title={t('setup.users.deleteTitle')}
  message={t('setup.users.deleteMessage')}
  affected={target ? [`${target.displayName} (${target.username})`] : []}
  confirmLabel={t('common.delete')}
  danger
  irreversible
  onconfirm={confirmDelete}
  describeError={describeError}
/>

<style>
  .search {
    inline-size: min(24rem, 100%);
  }
  .cols {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 1.25rem;
  }
  .group {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding-block: 0.5rem;
    padding-inline: 0.75rem;
    margin-block: 0 0.85rem;
    margin-inline: 0;
  }
  .group.invalid {
    border-color: var(--danger);
  }
  .group legend {
    font-weight: 600;
    padding-inline: 0.25rem;
  }
  .group .check {
    margin-block: 0.35rem 0;
  }
  .error {
    color: var(--danger);
  }
</style>
