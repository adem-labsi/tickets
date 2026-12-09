<script lang="ts">
  // Staff accounts (US3, T052). A bank admin gives any role below theirs; only a superadmin
  // gives bank_admin or superadmin (AS6), and accounts with those roles are theirs to manage.
  // An agent's counter is one of its branches' counters (AS7). Nobody deletes their own
  // account (AS8).
  import { api, call } from '$lib/api/client';
  import { field_errors } from '$lib/api/field_errors';
  import type { counter, role, user } from '$lib/api/types';
  import { ROLES } from '$lib/auth/permissions';
  import { session } from '$lib/auth/session.svelte';
  import { i18n, localized, t } from '$lib/i18n/index.svelte';
  import { describe_error, field_text, say } from '$lib/setup/text';
  import {
    ALL_BRANCH_ROLES,
    can_manage_user,
    counters_for_branches,
    grantable_roles,
    has_errors,
    PASSWORD_MIN,
    USERNAME_MAX,
    validate_user,
    type field_errors_t,
    type user_draft,
  } from '$lib/setup/validate';
  import { format_date_time } from '$lib/time/format';
  import Button from '$lib/ui/Button.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import Field from '$lib/ui/Field.svelte';
  import FormDialog from '$lib/ui/FormDialog.svelte';
  import Table, { type column } from '$lib/ui/Table.svelte';
  import { toasts } from '$lib/ui/toast.svelte';

  const me = $derived(session.user);
  const actor = $derived(me?.role);
  const branches = $derived(session.branches);
  const branch_name = (id: number) => localized(branches.find((b) => b.id === id)?.name) || String(id);
  const time_zone = $derived(session.selected_branch?.timezone ?? 'UTC');

  let users = $state<user[]>([]);
  let counters = $state<counter[]>([]);
  let loaded = $state(false);
  let load_error = $state('');

  async function load() {
    try {
      const ids = session.branches.map((b) => b.id);
      const [u, ...cs] = await Promise.all([call(api.GET('/users')), ...ids.map((branch_id) => call(api.GET('/counters', { params: { query: { branch_id } } })))]);
      users = u.items;
      counters = cs.flatMap((c) => c.items);
      load_error = '';
    } catch (e) {
      load_error = describe_error(e);
    }
    loaded = true;
  }
  $effect(() => {
    void load();
  });

  const counter_by_id = $derived(new Map(counters.map((c) => [c.id, c])));
  const counter_label = (c: counter) => (branches.length > 1 ? `${branch_name(c.branch_id)} · ${localized(c.name)}` : localized(c.name));

  const can_edit = (u: user) => u.id === me?.id || can_manage_user(actor, u.role);
  const can_delete = (u: user) => u.id !== me?.id && can_manage_user(actor, u.role);

  // Search.
  let search = $state('');
  const matches = (u: user) => {
    const q = search.trim().toLowerCase();
    return !q || u.display_name.toLowerCase().includes(q) || u.username.toLowerCase().includes(q);
  };

  // Create / edit.
  let open = $state(false);
  let editing = $state<user | null>(null);
  let draft = $state<user_draft>({ username: '', display_name: '', role: 'agent', password: '', active: true, branch_ids: [], counter_id: null });
  let errors = $state<field_errors_t>({});
  let form_error = $state('');

  const is_self = $derived(!!editing && editing.id === me?.id);
  /** Roles in the list: those this user may give, plus the account's own when editing it. */
  const role_choices = $derived.by(() => {
    const allowed = grantable_roles(actor);
    return ROLES.filter((r) => allowed.includes(r) || r === editing?.role);
  });
  const counter_choices = $derived(counters_for_branches(counters, draft.branch_ids));

  function open_form(u: user | null) {
    editing = u;
    const first_branch = session.selected_branch_id ? [session.selected_branch_id] : [];
    draft = u
      ? { username: u.username, display_name: u.display_name, role: u.role, password: '', active: u.active, branch_ids: [...u.branch_ids], counter_id: u.counter_id ?? null }
      : { username: '', display_name: '', role: 'agent', password: '', active: true, branch_ids: first_branch, counter_id: null };
    errors = {};
    form_error = '';
    open = true;
  }

  function toggle_branch(id: number, on: boolean) {
    draft.branch_ids = on ? [...draft.branch_ids, id] : draft.branch_ids.filter((x) => x !== id);
    if (draft.counter_id && !counters_for_branches(counters, draft.branch_ids).some((c) => c.id === draft.counter_id)) draft.counter_id = null;
  }

  async function save(): Promise<boolean> {
    errors = validate_user(draft, { mode: editing ? 'edit' : 'create', actor, users, self_id: editing?.id, current_role: editing?.role, counters });
    form_error = '';
    if (has_errors(errors)) return false;
    const counter_id = draft.role === 'agent' ? draft.counter_id : null;
    const common = { display_name: draft.display_name.trim(), active: draft.active, branch_ids: draft.branch_ids, counter_id };
    try {
      if (editing) {
        const body = { ...common, ...(draft.role !== editing.role ? { role: draft.role } : {}), ...(draft.password ? { password: draft.password } : {}) };
        await call(api.PATCH('/users/{user_id}', { params: { path: { user_id: editing.id } }, body }));
      } else {
        await call(api.POST('/users', { body: { ...common, username: draft.username.trim(), role: draft.role, password: draft.password } }));
      }
    } catch (e) {
      const r = field_errors(e);
      errors = r.fields;
      form_error = say(r.form);
      return false;
    }
    toasts.push('success', t(editing ? 'setup.saved' : 'setup.created', { name: common.display_name }));
    await load();
    return true;
  }

  // Delete.
  let target = $state<user | null>(null);
  let delete_open = $state(false);
  async function confirm_delete() {
    const u = target!;
    await call(api.DELETE('/users/{user_id}', { params: { path: { user_id: u.id } } }));
    toasts.push('success', t('setup.deleted', { name: u.display_name }));
    await load();
  }

  const branches_text = (u: user) => (u.branch_ids.length ? u.branch_ids.map(branch_name).join(', ') : t('setup.users.all_branches'));

  const columns: column<user>[] = $derived([
    { key: 'name', label: t('setup.users.display_name'), sort_value: (r) => r.display_name, cell: name_cell },
    { key: 'username', label: t('setup.users.username'), sort_value: (r) => r.username, cell: username_cell },
    { key: 'role', label: t('setup.users.role'), sort_value: (r) => ROLES.indexOf(r.role), cell: role_cell },
    { key: 'branches', label: t('setup.users.branches'), sort_value: branches_text, cell: branches_cell },
    { key: 'counter', label: t('setup.users.counter'), sort_value: (r) => (r.counter_id ? counter_by_id.get(r.counter_id)?.number : undefined), cell: counter_cell },
    { key: 'active', label: t('setup.active'), sort_value: (r) => Number(r.active), cell: active_cell },
    { key: 'login', label: t('setup.users.last_login'), sort_value: (r) => r.last_login_at ?? '', cell: login_cell },
    { key: 'actions', label: t('setup.actions'), cell: actions_cell, align: 'end' },
  ]);
</script>

{#snippet name_cell(r: user)}<span data-testid="user-row" data-username={r.username}><bdi>{r.display_name}</bdi>{#if r.id === me?.id} <span class="muted">({t('setup.users.you')})</span>{/if}</span>{/snippet}
{#snippet username_cell(r: user)}<span dir="ltr">{r.username}</span>{/snippet}
{#snippet role_cell(r: user)}{t(`role.${r.role}`)}{/snippet}
{#snippet branches_cell(r: user)}<bdi>{branches_text(r)}</bdi>{/snippet}
{#snippet counter_cell(r: user)}{@const c = r.counter_id ? counter_by_id.get(r.counter_id) : undefined}{#if c}<bdi>{counter_label(c)}</bdi>{:else}—{/if}{/snippet}
{#snippet active_cell(r: user)}<span class="chip" class:on={r.active} class:off={!r.active}>{r.active ? t('setup.active') : t('setup.inactive')}</span>{/snippet}
{#snippet login_cell(r: user)}{#if r.last_login_at}<span class="num">{format_date_time(r.last_login_at, time_zone, i18n.lang)}</span>{:else}<span class="muted">{t('setup.users.never')}</span>{/if}{/snippet}
{#snippet actions_cell(r: user)}
  {#if can_edit(r)}
    <Button variant="ghost" data-testid="edit" aria-label={t('setup.edit_named', { name: r.display_name })} onclick={() => open_form(r)}>{t('common.edit')}</Button>
  {/if}
  {#if can_delete(r)}
    <Button
      variant="ghost"
      data-testid="delete"
      aria-label={t('setup.delete_named', { name: r.display_name })}
      onclick={() => {
        target = r;
        delete_open = true;
      }}>{t('common.delete')}</Button
    >
  {/if}
{/snippet}

<div class="page-bar">
  <label class="search">
    <span class="visually-hidden">{t('common.search')}</span>
    <input type="search" name="search" placeholder={t('setup.users.search')} autocomplete="off" bind:value={search} />
  </label>
  <Button variant="primary" data-testid="setup-new" onclick={() => open_form(null)}>{t('setup.users.new')}</Button>
</div>

{#if load_error}
  <p class="alert-error" role="alert">{load_error} <Button onclick={load}>{t('common.retry')}</Button></p>
{:else if !loaded}
  <p class="muted">{t('common.loading')}</p>
{:else}
  <Table rows={users} {columns} filter={matches} row_key={(r) => r.id} caption={t('setup.tab.users')} initial_sort={{ key: 'name', dir: 1 }} />
{/if}

<FormDialog bind:open title={editing ? t('setup.users.edit') : t('setup.users.new')} onsubmit={save} {form_error} wide testid="user-form">
  <div class="cols">
    <div>
      <Field label={t('setup.users.display_name')} required error={field_text(errors, 'display_name')}>
        {#snippet children(a)}<input {...a} name="display_name" autocomplete="off" bind:value={draft.display_name} />{/snippet}
      </Field>
      <Field label={t('setup.users.username')} required={!editing} error={field_text(errors, 'username')} help={editing ? t('setup.users.username_fixed') : undefined} dir="ltr">
        {#snippet children(a)}<input {...a} name="username" autocomplete="off" maxlength={USERNAME_MAX} disabled={!!editing} bind:value={draft.username} />{/snippet}
      </Field>
      <Field
        label={editing ? t('setup.users.new_password') : t('setup.users.password')}
        required={!editing}
        error={field_text(errors, 'password')}
        help={t(editing ? 'setup.users.password_keep' : 'setup.users.password_help', { min: PASSWORD_MIN })}
        dir="ltr"
      >
        {#snippet children(a)}<input {...a} name="password" type="password" autocomplete="new-password" bind:value={draft.password} />{/snippet}
      </Field>
      <Field label={t('setup.users.role')} required error={field_text(errors, 'role')} help={is_self ? t('setup.users.own_role') : t('setup.users.role_help')}>
        {#snippet children(a)}
          <select {...a} name="role" disabled={is_self} bind:value={draft.role}>
            {#each role_choices as r (r)}<option value={r}>{t(`role.${r}`)}</option>{/each}
          </select>
        {/snippet}
      </Field>
      <label class="check"><input type="checkbox" name="active" disabled={is_self} bind:checked={draft.active} /> {t('setup.users.active_label')}</label>
    </div>
    <div>
      <fieldset class="group" class:invalid={!!field_text(errors, 'branch_ids')} aria-describedby={field_text(errors, 'branch_ids') ? 'br-err' : undefined}>
        <legend>{t('setup.users.branches')}{#if !ALL_BRANCH_ROLES.includes(draft.role)}<span aria-hidden="true"> *</span>{/if}</legend>
        <small class="muted">{t(ALL_BRANCH_ROLES.includes(draft.role) ? 'setup.users.branches_all' : 'setup.users.branches_help')}</small>
        {#each branches as b (b.id)}
          <label class="check">
            <input type="checkbox" name="branch_ids" value={b.id} checked={draft.branch_ids.includes(b.id)} onchange={(e) => toggle_branch(b.id, e.currentTarget.checked)} />
            <bdi>{localized(b.name)}</bdi>
          </label>
        {/each}
        {#if field_text(errors, 'branch_ids')}<small id="br-err" class="error" role="alert">{field_text(errors, 'branch_ids')}</small>{/if}
      </fieldset>
      {#if draft.role === 'agent'}
        <Field label={t('setup.users.counter')} error={field_text(errors, 'counter_id')} help={t('setup.users.counter_help')}>
          {#snippet children(a)}
            <select {...a} name="counter_id" value={draft.counter_id ?? ''} onchange={(e) => (draft.counter_id = e.currentTarget.value ? Number(e.currentTarget.value) : null)}>
              <option value="">{t('setup.users.no_counter')}</option>
              {#each counter_choices as c (c.id)}<option value={c.id}>{counter_label(c)}</option>{/each}
            </select>
          {/snippet}
        </Field>
      {/if}
    </div>
  </div>
</FormDialog>

<ConfirmDialog
  bind:open={delete_open}
  title={t('setup.users.delete_title')}
  message={t('setup.users.delete_message')}
  affected={target ? [`${target.display_name} (${target.username})`] : []}
  confirm_label={t('common.delete')}
  danger
  irreversible
  onconfirm={confirm_delete}
  describe_error={describe_error}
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
