<script lang="ts">
  // TV screens of the selected branch (US8 AS1–AS3, AS7; FR-032): live status and last seen from
  // the branch store, new screens flagged until someone names them, name / location / playlist,
  // the TV's own settings (overrides of the branch's), commands while online, delete.
  import { api, call } from '$lib/api/client';
  import { api_error } from '$lib/api/errors';
  import { field_errors } from '$lib/api/field_errors';
  import type { display, display_command_name, effective_settings, playlist, setting_definition } from '$lib/api/types';
  import { can } from '$lib/auth/permissions';
  import { session } from '$lib/auth/session.svelte';
  import {
    can_override, clean_overrides, clear_override, from_server_path, is_overridden, overridable_definitions, same_as_branch, set_override, validate_overrides, value_for,
    visible_overrides, type overrides_t,
  } from '$lib/displays/overrides';
  import { i18n, localized, t } from '$lib/i18n/index.svelte';
  import { branch_store } from '$lib/live/branch_store.svelte';
  import { FIELDS } from '$lib/settings/fields';
  import { load_schema } from '$lib/settings/form.svelte';
  import { groups_of, group_title } from '$lib/settings/groups';
  import { same } from '$lib/settings/resolve';
  import { describe_error, field_text, say } from '$lib/setup/text';
  import { has_errors, type field_errors_t } from '$lib/setup/validate';
  import { format_date_time } from '$lib/time/format';
  import Button from '$lib/ui/Button.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import Field from '$lib/ui/Field.svelte';
  import FormDialog from '$lib/ui/FormDialog.svelte';
  import LiveBadge from '$lib/ui/LiveBadge.svelte';
  import Table, { type column } from '$lib/ui/Table.svelte';
  import { toasts } from '$lib/ui/toast.svelte';

  /** Commands in the order offered; the disruptive ones ask first. */
  const COMMANDS: display_command_name[] = ['identify', 'reload', 'restartApp', 'clearCache'];
  const CONFIRM: ReadonlySet<display_command_name> = new Set(['restartApp', 'clearCache']);
  /** Groups opened first in the TV's own settings. */
  const MAIN_GROUPS = new Set(['display', 'announcement']);

  const role = $derived(session.user?.role);
  const may_edit = $derived(can(role, 'displays.edit'));
  const branch_id = $derived(session.selected_branch_id);
  const time_zone = $derived(session.selected_branch?.timezone ?? 'UTC');
  const displays = $derived(branch_store.branch_id === branch_id ? (branch_store.data?.displays ?? []) : []);

  let playlists = $state<playlist[]>([]);
  let defs = $state<setting_definition[]>([]);
  let branch_settings = $state<effective_settings>({});
  let loaded = $state(false);
  let load_error = $state('');

  async function read_branch_settings(id: number) {
    const r = await call(api.GET('/settings', { params: { query: { scope: 'branch', scope_id: id } } }));
    if (id === branch_id) branch_settings = r.effective;
  }
  async function load(id: number | null = branch_id) {
    if (!id) return;
    try {
      const [p, d] = await Promise.all([call(api.GET('/playlists', { params: { query: { branch_id: id } } })), load_schema(), read_branch_settings(id)]);
      if (id !== branch_id) return;
      playlists = p.items;
      defs = overridable_definitions(d);
      load_error = '';
    } catch (e) {
      load_error = describe_error(e);
    }
    loaded = true;
  }
  $effect(() => {
    loaded = false;
    void load(branch_id);
  });
  // The branch's values change under the TVs that follow them.
  $effect(() => branch_store.on('settings', () => branch_id && void read_branch_settings(branch_id).catch(() => {})));

  const playlist_name = (id: number | null) => (id ? (playlists.find((p) => p.id === id)?.name ?? String(id)) : '');
  const def_by_key = $derived(new Map(defs.map((d) => [d.key, d])));
  const own_settings = (d: display) => Object.keys(d.layout_overrides).filter((k) => def_by_key.has(k));

  // ------------------------------------------------------------------ commands
  let pending_command = $state<{ display: display; command: display_command_name } | null>(null);
  let confirm_command_open = $state(false);

  async function send(d: display, command: display_command_name) {
    await call(api.POST('/displays/{display_id}/command', { params: { path: { display_id: d.id } }, body: { command } }));
    toasts.push('success', t('displays.command_sent', { command: t(`displays.command.${command}`), name: d.name }));
  }
  async function command(d: display, c: display_command_name) {
    if (CONFIRM.has(c)) {
      pending_command = { display: d, command: c };
      confirm_command_open = true;
      return;
    }
    try {
      await send(d, c);
    } catch (e) {
      toasts.push('error', describe_error(e));
    }
  }

  // ------------------------------------------------------------------ edit
  let open = $state(false);
  let editing = $state<display | null>(null);
  let name = $state('');
  let location = $state('');
  let playlist_id = $state<number | null>(null);
  let overrides = $state<overrides_t>({});
  let errors = $state<field_errors_t>({});
  let form_error = $state('');

  function open_form(d: display) {
    editing = d;
    name = d.is_new ? '' : d.name;
    location = d.location;
    playlist_id = d.playlist_id;
    overrides = { ...d.layout_overrides };
    errors = {};
    form_error = '';
    open = true;
  }

  const shown = $derived(visible_overrides(defs, overrides, branch_settings));
  const groups = $derived(groups_of(shown));

  const without_errors_of = (key: string) => Object.fromEntries(Object.entries(errors).filter(([p]) => !(p === key || p.startsWith(key + '.'))));
  function set_value(key: string, value: unknown) {
    overrides = set_override(overrides, key, value, branch_settings);
    errors = { ...without_errors_of(key), ...validate_overrides(defs, { [key]: value }) };
  }
  function use_branch(key: string) {
    overrides = clear_override(overrides, key);
    errors = without_errors_of(key);
  }

  async function save(): Promise<boolean> {
    const d = editing;
    if (!d) return false;
    const own = clean_overrides(overrides, branch_settings);
    errors = validate_overrides(defs, own);
    if (!name.trim()) errors.name = { key: 'issue.required' };
    form_error = '';
    if (has_errors(errors)) return false;
    const body: { name: string; location: string; playlist_id: number | null; layout_overrides?: overrides_t } = {
      name: name.trim(),
      location: location.trim(),
      playlist_id,
    };
    if (!same(own, d.layout_overrides)) body.layout_overrides = own;
    try {
      const updated = await call(api.PATCH('/displays/{display_id}', { params: { path: { display_id: d.id } }, body }));
      branch_store.put_display(d.id, updated);
    } catch (e) {
      const r = field_errors(e);
      errors = Object.fromEntries(Object.entries(r.fields).map(([p, m]) => [from_server_path(p), m]));
      form_error = say(r.form);
      return false;
    }
    toasts.push('success', t('setup.saved', { name: body.name }));
    return true;
  }

  // ------------------------------------------------------------------ delete
  let target = $state<display | null>(null);
  let delete_open = $state(false);
  async function confirm_delete() {
    const d = target!;
    await call(api.DELETE('/displays/{display_id}', { params: { path: { display_id: d.id } } }));
    branch_store.put_display(d.id, null);
    toasts.push('success', t('setup.deleted', { name: d.name }));
  }

  const last_seen = (d: display) => (d.last_seen_at ? format_date_time(d.last_seen_at, time_zone, i18n.lang) : t('displays.never'));

  const columns: column<display>[] = $derived([
    { key: 'name', label: t('setup.name'), sort_value: (r) => (r.is_new ? '' : r.name), cell: name_cell },
    { key: 'location', label: t('displays.location'), sort_value: (r) => r.location, cell: location_cell },
    { key: 'status', label: t('displays.status'), sort_value: (r) => (r.status === 'online' ? 0 : 1), cell: status_cell },
    { key: 'last_seen', label: t('displays.last_seen'), sort_value: (r) => r.last_seen_at ?? '', cell: last_seen_cell },
    { key: 'playlist', label: t('displays.playlist'), sort_value: (r) => playlist_name(r.playlist_id), cell: playlist_cell },
    { key: 'layout', label: t('displays.own_settings'), cell: layout_cell },
    ...(may_edit ? [{ key: 'commands', label: t('displays.commands'), cell: commands_cell }, { key: 'actions', label: t('setup.actions'), cell: actions_cell, align: 'end' as const }] : []),
  ]);
</script>

{#snippet name_cell(r: display)}
  <span class="name" data-display={r.id}>
    <bdi>{r.name}</bdi>
    {#if r.is_new}<span class="chip off" data-testid="display-new">{t('displays.new')}</span>{/if}
  </span>
  {#if r.app_version}<small class="muted ver">v{r.app_version}</small>{/if}
{/snippet}
{#snippet location_cell(r: display)}<bdi>{r.location}</bdi>{/snippet}
{#snippet status_cell(r: display)}
  <span class="chip" class:on={r.status === 'online'} data-testid="display-status" data-status={r.status}><span class="dot" aria-hidden="true"></span>{t(`displays.status.${r.status}`)}</span>
{/snippet}
{#snippet last_seen_cell(r: display)}<span class="num" data-testid="display-last-seen">{r.status === 'online' ? t('displays.now') : last_seen(r)}</span>{/snippet}
{#snippet playlist_cell(r: display)}
  {#if r.playlist_id}<bdi>{playlist_name(r.playlist_id)}</bdi>{:else}<span class="muted">{t('displays.no_playlist')}</span>{/if}
{/snippet}
{#snippet layout_cell(r: display)}
  {@const own = own_settings(r)}
  {#if own.length}
    <span data-testid="display-own" title={own.map((k) => localized(def_by_key.get(k)?.label)).join(', ')}>{t('displays.own_count', { count: own.length })}</span>
  {:else}
    <span class="muted" data-testid="display-same">{t('displays.same_as_branch')}</span>
  {/if}
{/snippet}
{#snippet commands_cell(r: display)}
  {#if r.status === 'online'}
    <span class="commands" data-testid="display-commands">
      {#each COMMANDS as c (c)}
        <Button variant="ghost" data-command={c} aria-label={t('displays.command_named', { command: t(`displays.command.${c}`), name: r.name })} onclick={() => command(r, c)}
          >{t(`displays.command.${c}`)}</Button
        >
      {/each}
    </span>
  {:else}
    <span class="muted small" data-testid="display-no-commands">{t('displays.offline_no_commands')}</span>
  {/if}
{/snippet}
{#snippet actions_cell(r: display)}
  <Button variant={r.is_new ? 'primary' : 'ghost'} data-testid="edit" aria-label={t('setup.edit_named', { name: r.name })} onclick={() => open_form(r)}
    >{r.is_new ? t('displays.name') : t('common.edit')}</Button
  >
  <Button
    variant="ghost"
    data-testid="delete"
    aria-label={t('setup.delete_named', { name: r.name })}
    onclick={() => {
      target = r;
      delete_open = true;
    }}>{t('common.delete')}</Button
  >
{/snippet}

<div class="page-bar">
  <div>
    <h1>{t('nav.displays')}</h1>
    <p class="muted">{t('displays.intro', { branch: localized(session.selected_branch?.name) })}</p>
  </div>
  <LiveBadge status={branch_store.status} offline_since={branch_store.offline_since} {time_zone} />
</div>

{#if load_error}
  <p class="alert-error" role="alert">{load_error} <Button onclick={() => load()}>{t('common.retry')}</Button></p>
{:else if !loaded || !branch_store.data}
  <p class="muted">{t('common.loading')}</p>
{:else}
  <Table rows={displays} {columns} row_key={(r) => r.id} caption={t('nav.displays')} empty={t('displays.none')} initial_sort={{ key: 'name', dir: 1 }} />
{/if}

<FormDialog bind:open title={editing ? t('displays.edit', { name: editing.name }) : ''} onsubmit={save} {form_error} wide testid="display-form">
  <div class="cols">
    <Field label={t('setup.name')} required error={field_text(errors, 'name')} help={editing?.is_new ? t('displays.name_help_new', { name: editing.name }) : undefined}>
      {#snippet children(a)}<input {...a} name="name" bind:value={name} maxlength="80" />{/snippet}
    </Field>
    <Field label={t('displays.location')} error={field_text(errors, 'location')} help={t('displays.location_help')}>
      {#snippet children(a)}<input {...a} name="location" bind:value={location} maxlength="120" />{/snippet}
    </Field>
  </div>
  <Field label={t('displays.playlist')} error={field_text(errors, 'playlist_id')} help={t('displays.playlist_help')}>
    {#snippet children(a)}
      <select {...a} name="playlist_id" value={playlist_id ?? ''} onchange={(e) => (playlist_id = e.currentTarget.value ? Number(e.currentTarget.value) : null)}>
        <option value="">{t('displays.no_playlist')}</option>
        {#each playlists as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
      </select>
    {/snippet}
  </Field>

  <h3 class="own-title">{t('displays.own_settings')}</h3>
  <p class="muted">{t('displays.own_help')}</p>
  {#each groups as g (g.id)}
    {@const changed = g.definitions.some((d) => is_overridden(overrides, d.key))}
    <details class="group" open={MAIN_GROUPS.has(g.id) || changed} data-group={g.id}>
      <summary>{group_title(g.id)}{#if changed}<span class="chip own">{t('displays.own_count', { count: g.definitions.filter((d) => is_overridden(overrides, d.key)).length })}</span>{/if}</summary>
      {#each g.definitions as def (def.key)}
        {@const Control = FIELDS[def.type]}
        {@const id = `ovr-${def.key.replace(/\./g, '-')}`}
        {@const own = !same_as_branch(def.key, overrides, branch_settings)}
        {@const editable = can_override(role, def)}
        {@const err = errors[def.key] ? say(errors[def.key]) : undefined}
        <section class="override" class:own data-override={def.key}>
          <div class="head">
            <label class="label" id="{id}-label" for={id}>{localized(def.label)}</label>
            <span class="chip" data-testid="override-source" data-own={own}>{own ? t('displays.own_value') : t('displays.same_as_branch')}</span>
            {#if !editable}<span class="muted small">🔒 {t('settings.superadmin_only')}</span>{/if}
          </div>
          <Control
            {def}
            value={value_for(def.key, overrides, branch_settings)}
            set={(v: unknown) => set_value(def.key, v)}
            readonly={!editable}
            {id}
            describedby={err ? `${id}-err` : undefined}
            invalid={!!err}
            error_text={(p: string) => (errors[p] ? say(errors[p]) : undefined)}
            assets={[]}
          />
          {#if err}<small class="error" id="{id}-err" role="alert">{err}</small>{/if}
          {#if own && editable}
            <button type="button" class="link" data-testid="use-branch" onclick={() => use_branch(def.key)}>{t('displays.use_branch')}</button>
          {/if}
        </section>
      {/each}
    </details>
  {/each}
</FormDialog>

<ConfirmDialog
  bind:open={confirm_command_open}
  title={pending_command ? t(`displays.command.${pending_command.command}`) : ''}
  message={pending_command ? t(`displays.confirm.${pending_command.command}`) : ''}
  affected={pending_command ? [pending_command.display.name] : []}
  confirm_label={pending_command ? t(`displays.command.${pending_command.command}`) : undefined}
  onconfirm={() => pending_command && send(pending_command.display, pending_command.command)}
  {describe_error}
/>

<ConfirmDialog
  bind:open={delete_open}
  title={t('displays.delete_title')}
  message={t('displays.delete_message')}
  affected={target ? [target.name] : []}
  confirm_label={t('common.delete')}
  danger
  onconfirm={confirm_delete}
  {describe_error}
/>

<style>
  .page-bar {
    align-items: flex-start;
  }
  .name {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    font-weight: 600;
  }
  .ver {
    display: block;
    font-size: 0.8rem;
  }
  .dot {
    display: inline-block;
    inline-size: 0.5rem;
    block-size: 0.5rem;
    border-radius: 50%;
    background: currentColor;
    margin-inline-end: 0.35rem;
  }
  .commands {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 0.15rem;
  }
  .small {
    font-size: 0.85rem;
  }
  .cols {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0 1rem;
  }
  .own-title {
    margin-block: 1rem 0.2rem;
    font-size: 1.05rem;
  }
  .group {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding-block: 0.4rem;
    padding-inline: 0.75rem;
    margin-block-end: 0.6rem;
  }
  .group summary {
    cursor: pointer;
    font-weight: 600;
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }
  .override {
    padding-block: 0.6rem;
    border-block-end: 1px solid var(--border);
  }
  .override:last-child {
    border-block-end: 0;
  }
  .override.own {
    border-inline-start: 3px solid var(--primary);
    padding-inline-start: 0.6rem;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.5rem;
    margin-block-end: 0.3rem;
  }
  .label {
    font-weight: 600;
  }
  .chip.own,
  .chip[data-own='true'] {
    color: var(--primary);
    font-weight: 600;
  }
  .error {
    display: block;
    color: var(--danger);
    margin-block-start: 0.25rem;
  }
  .link {
    border: 0;
    background: none;
    padding: 0;
    margin-block-start: 0.35rem;
    color: var(--primary);
    cursor: pointer;
    text-decoration: underline;
  }
</style>
