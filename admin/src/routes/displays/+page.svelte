<script lang="ts">
  // TV screens of the selected branch (US8 AS1–AS3, AS7; FR-032): live status and last seen from
  // the branch store, new screens flagged until someone names them, name / location / playlist,
  // the TV's own settings (overrides of the branch's), commands while online, delete.
  import { api, call } from '$lib/api/client';
  import { ApiError } from '$lib/api/errors';
  import { fieldErrors } from '$lib/api/fieldErrors';
  import type { Display, DisplayCommandName, EffectiveSettings, Playlist, SettingDefinition } from '$lib/api/types';
  import { can } from '$lib/auth/permissions';
  import { session } from '$lib/auth/session.svelte';
  import {
    canOverride, cleanOverrides, clearOverride, fromServerPath, isOverridden, overridableDefinitions, sameAsBranch, setOverride, validateOverrides, valueFor,
    visibleOverrides, type Overrides,
  } from '$lib/displays/overrides';
  import { i18n, localized, t } from '$lib/i18n/index.svelte';
  import { branchStore } from '$lib/live/branchStore.svelte';
  import { FIELDS } from '$lib/settings/fields';
  import { loadSchema } from '$lib/settings/form.svelte';
  import { groupsOf, groupTitle } from '$lib/settings/groups';
  import { same } from '$lib/settings/resolve';
  import { describeError, fieldText, say } from '$lib/setup/text';
  import { hasErrors, type FieldErrors } from '$lib/setup/validate';
  import { formatDateTime } from '$lib/time/format';
  import Button from '$lib/ui/Button.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import Field from '$lib/ui/Field.svelte';
  import FormDialog from '$lib/ui/FormDialog.svelte';
  import LiveBadge from '$lib/ui/LiveBadge.svelte';
  import Table, { type Column } from '$lib/ui/Table.svelte';
  import { toasts } from '$lib/ui/toast.svelte';

  /** Commands in the order offered; the disruptive ones ask first. */
  const COMMANDS: DisplayCommandName[] = ['identify', 'reload', 'restartApp', 'clearCache'];
  const CONFIRM: ReadonlySet<DisplayCommandName> = new Set(['restartApp', 'clearCache']);
  /** Groups opened first in the TV's own settings. */
  const MAIN_GROUPS = new Set(['display', 'announcement']);

  const role = $derived(session.user?.role);
  const mayEdit = $derived(can(role, 'displays.edit'));
  const branchId = $derived(session.selectedBranchId);
  const timeZone = $derived(session.selectedBranch?.timezone ?? 'UTC');
  const displays = $derived(branchStore.branchId === branchId ? (branchStore.data?.displays ?? []) : []);

  let playlists = $state<Playlist[]>([]);
  let defs = $state<SettingDefinition[]>([]);
  let branchSettings = $state<EffectiveSettings>({});
  let loaded = $state(false);
  let loadError = $state('');

  async function readBranchSettings(id: string) {
    const r = await call(api.GET('/settings', { params: { query: { scope: 'branch', scopeId: id } } }));
    if (id === branchId) branchSettings = r.effective;
  }
  async function load(id = branchId) {
    if (!id) return;
    try {
      const [p, d] = await Promise.all([call(api.GET('/playlists', { params: { query: { branchId: id } } })), loadSchema(), readBranchSettings(id)]);
      if (id !== branchId) return;
      playlists = p.items;
      defs = overridableDefinitions(d);
      loadError = '';
    } catch (e) {
      loadError = describeError(e);
    }
    loaded = true;
  }
  $effect(() => {
    loaded = false;
    void load(branchId);
  });
  // The branch's values change under the TVs that follow them.
  $effect(() => branchStore.on('settings.changed', () => branchId && void readBranchSettings(branchId).catch(() => {})));

  const playlistName = (id: string | null) => (id ? (playlists.find((p) => p.id === id)?.name ?? id) : '');
  const defByKey = $derived(new Map(defs.map((d) => [d.key, d])));
  const ownSettings = (d: Display) => Object.keys(d.layoutOverrides).filter((k) => defByKey.has(k));

  // ------------------------------------------------------------------ commands
  let pendingCommand = $state<{ display: Display; command: DisplayCommandName } | null>(null);
  let confirmCommandOpen = $state(false);

  async function send(d: Display, command: DisplayCommandName) {
    await call(api.POST('/displays/{displayId}/command', { params: { path: { displayId: d.id } }, body: { command } }));
    toasts.push('success', t('displays.commandSent', { command: t(`displays.command.${command}`), name: d.name }));
  }
  async function command(d: Display, c: DisplayCommandName) {
    if (CONFIRM.has(c)) {
      pendingCommand = { display: d, command: c };
      confirmCommandOpen = true;
      return;
    }
    try {
      await send(d, c);
    } catch (e) {
      toasts.push('error', describeError(e));
    }
  }

  // ------------------------------------------------------------------ edit
  let open = $state(false);
  let editing = $state<Display | null>(null);
  let name = $state('');
  let location = $state('');
  let playlistId = $state('');
  let overrides = $state<Overrides>({});
  let errors = $state<FieldErrors>({});
  let formError = $state('');

  function openForm(d: Display) {
    editing = d;
    name = d.isNew ? '' : d.name;
    location = d.location;
    playlistId = d.playlistId ?? '';
    overrides = { ...d.layoutOverrides };
    errors = {};
    formError = '';
    open = true;
  }

  const shown = $derived(visibleOverrides(defs, overrides, branchSettings));
  const groups = $derived(groupsOf(shown));

  const withoutErrorsOf = (key: string) => Object.fromEntries(Object.entries(errors).filter(([p]) => !(p === key || p.startsWith(key + '.'))));
  function setValue(key: string, value: unknown) {
    overrides = setOverride(overrides, key, value, branchSettings);
    errors = { ...withoutErrorsOf(key), ...validateOverrides(defs, { [key]: value }) };
  }
  function useBranch(key: string) {
    overrides = clearOverride(overrides, key);
    errors = withoutErrorsOf(key);
  }

  async function save(): Promise<boolean> {
    const d = editing;
    if (!d) return false;
    const own = cleanOverrides(overrides, branchSettings);
    errors = validateOverrides(defs, own);
    if (!name.trim()) errors.name = { key: 'issue.required' };
    formError = '';
    if (hasErrors(errors)) return false;
    const body: { name: string; location: string; playlistId: string | null; layoutOverrides?: Overrides } = {
      name: name.trim(),
      location: location.trim(),
      playlistId: playlistId || null,
    };
    if (!same(own, d.layoutOverrides)) body.layoutOverrides = own;
    try {
      const updated = await call(api.PATCH('/displays/{displayId}', { params: { path: { displayId: d.id } }, body }));
      branchStore.putDisplay(d.id, updated);
    } catch (e) {
      const r = fieldErrors(e);
      errors = Object.fromEntries(Object.entries(r.fields).map(([p, m]) => [fromServerPath(p), m]));
      formError = say(r.form);
      return false;
    }
    toasts.push('success', t('setup.saved', { name: body.name }));
    return true;
  }

  // ------------------------------------------------------------------ delete
  let target = $state<Display | null>(null);
  let deleteOpen = $state(false);
  async function confirmDelete() {
    const d = target!;
    await call(api.DELETE('/displays/{displayId}', { params: { path: { displayId: d.id } } }));
    branchStore.putDisplay(d.id, null);
    toasts.push('success', t('setup.deleted', { name: d.name }));
  }

  const lastSeen = (d: Display) => (d.lastSeenAt ? formatDateTime(d.lastSeenAt, timeZone, i18n.lang) : t('displays.never'));

  const columns: Column<Display>[] = $derived([
    { key: 'name', label: t('setup.name'), sortValue: (r) => (r.isNew ? '' : r.name), cell: nameCell },
    { key: 'location', label: t('displays.location'), sortValue: (r) => r.location, cell: locationCell },
    { key: 'status', label: t('displays.status'), sortValue: (r) => (r.status === 'online' ? 0 : 1), cell: statusCell },
    { key: 'lastSeen', label: t('displays.lastSeen'), sortValue: (r) => r.lastSeenAt ?? '', cell: lastSeenCell },
    { key: 'playlist', label: t('displays.playlist'), sortValue: (r) => playlistName(r.playlistId), cell: playlistCell },
    { key: 'layout', label: t('displays.ownSettings'), cell: layoutCell },
    ...(mayEdit ? [{ key: 'commands', label: t('displays.commands'), cell: commandsCell }, { key: 'actions', label: t('setup.actions'), cell: actionsCell, align: 'end' as const }] : []),
  ]);
</script>

{#snippet nameCell(r: Display)}
  <span class="name" data-display={r.id}>
    <bdi>{r.name}</bdi>
    {#if r.isNew}<span class="chip off" data-testid="display-new">{t('displays.new')}</span>{/if}
  </span>
  {#if r.appVersion}<small class="muted ver">v{r.appVersion}</small>{/if}
{/snippet}
{#snippet locationCell(r: Display)}<bdi>{r.location}</bdi>{/snippet}
{#snippet statusCell(r: Display)}
  <span class="chip" class:on={r.status === 'online'} data-testid="display-status" data-status={r.status}><span class="dot" aria-hidden="true"></span>{t(`displays.status.${r.status}`)}</span>
{/snippet}
{#snippet lastSeenCell(r: Display)}<span class="num" data-testid="display-last-seen">{r.status === 'online' ? t('displays.now') : lastSeen(r)}</span>{/snippet}
{#snippet playlistCell(r: Display)}
  {#if r.playlistId}<bdi>{playlistName(r.playlistId)}</bdi>{:else}<span class="muted">{t('displays.noPlaylist')}</span>{/if}
{/snippet}
{#snippet layoutCell(r: Display)}
  {@const own = ownSettings(r)}
  {#if own.length}
    <span data-testid="display-own" title={own.map((k) => localized(defByKey.get(k)?.label)).join(', ')}>{t('displays.ownCount', { count: own.length })}</span>
  {:else}
    <span class="muted" data-testid="display-same">{t('displays.sameAsBranch')}</span>
  {/if}
{/snippet}
{#snippet commandsCell(r: Display)}
  {#if r.status === 'online'}
    <span class="commands" data-testid="display-commands">
      {#each COMMANDS as c (c)}
        <Button variant="ghost" data-command={c} aria-label={t('displays.commandNamed', { command: t(`displays.command.${c}`), name: r.name })} onclick={() => command(r, c)}
          >{t(`displays.command.${c}`)}</Button
        >
      {/each}
    </span>
  {:else}
    <span class="muted small" data-testid="display-no-commands">{t('displays.offlineNoCommands')}</span>
  {/if}
{/snippet}
{#snippet actionsCell(r: Display)}
  <Button variant={r.isNew ? 'primary' : 'ghost'} data-testid="edit" aria-label={t('setup.editNamed', { name: r.name })} onclick={() => openForm(r)}
    >{r.isNew ? t('displays.name') : t('common.edit')}</Button
  >
  <Button
    variant="ghost"
    data-testid="delete"
    aria-label={t('setup.deleteNamed', { name: r.name })}
    onclick={() => {
      target = r;
      deleteOpen = true;
    }}>{t('common.delete')}</Button
  >
{/snippet}

<div class="page-bar">
  <div>
    <h1>{t('nav.displays')}</h1>
    <p class="muted">{t('displays.intro', { branch: localized(session.selectedBranch?.name) })}</p>
  </div>
  <LiveBadge status={branchStore.status} offlineSince={branchStore.offlineSince} {timeZone} />
</div>

{#if loadError}
  <p class="alert-error" role="alert">{loadError} <Button onclick={() => load()}>{t('common.retry')}</Button></p>
{:else if !loaded || !branchStore.data}
  <p class="muted">{t('common.loading')}</p>
{:else}
  <Table rows={displays} {columns} rowKey={(r) => r.id} caption={t('nav.displays')} empty={t('displays.none')} initialSort={{ key: 'name', dir: 1 }} />
{/if}

<FormDialog bind:open title={editing ? t('displays.edit', { name: editing.name }) : ''} onsubmit={save} {formError} wide testid="display-form">
  <div class="cols">
    <Field label={t('setup.name')} required error={fieldText(errors, 'name')} help={editing?.isNew ? t('displays.nameHelpNew', { name: editing.name }) : undefined}>
      {#snippet children(a)}<input {...a} name="name" bind:value={name} maxlength="80" />{/snippet}
    </Field>
    <Field label={t('displays.location')} error={fieldText(errors, 'location')} help={t('displays.locationHelp')}>
      {#snippet children(a)}<input {...a} name="location" bind:value={location} maxlength="120" />{/snippet}
    </Field>
  </div>
  <Field label={t('displays.playlist')} error={fieldText(errors, 'playlistId')} help={t('displays.playlistHelp')}>
    {#snippet children(a)}
      <select {...a} name="playlistId" bind:value={playlistId}>
        <option value="">{t('displays.noPlaylist')}</option>
        {#each playlists as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
      </select>
    {/snippet}
  </Field>

  <h3 class="own-title">{t('displays.ownSettings')}</h3>
  <p class="muted">{t('displays.ownHelp')}</p>
  {#each groups as g (g.id)}
    {@const changed = g.definitions.some((d) => isOverridden(overrides, d.key))}
    <details class="group" open={MAIN_GROUPS.has(g.id) || changed} data-group={g.id}>
      <summary>{groupTitle(g.id)}{#if changed}<span class="chip own">{t('displays.ownCount', { count: g.definitions.filter((d) => isOverridden(overrides, d.key)).length })}</span>{/if}</summary>
      {#each g.definitions as def (def.key)}
        {@const Control = FIELDS[def.type]}
        {@const id = `ovr-${def.key.replace(/\./g, '-')}`}
        {@const own = !sameAsBranch(def.key, overrides, branchSettings)}
        {@const editable = canOverride(role, def)}
        {@const err = errors[def.key] ? say(errors[def.key]) : undefined}
        <section class="override" class:own data-override={def.key}>
          <div class="head">
            <label class="label" id="{id}-label" for={id}>{localized(def.label)}</label>
            <span class="chip" data-testid="override-source" data-own={own}>{own ? t('displays.ownValue') : t('displays.sameAsBranch')}</span>
            {#if !editable}<span class="muted small">🔒 {t('settings.superadminOnly')}</span>{/if}
          </div>
          <Control
            {def}
            value={valueFor(def.key, overrides, branchSettings)}
            set={(v: unknown) => setValue(def.key, v)}
            readonly={!editable}
            {id}
            describedby={err ? `${id}-err` : undefined}
            invalid={!!err}
            errorText={(p: string) => (errors[p] ? say(errors[p]) : undefined)}
            assets={[]}
          />
          {#if err}<small class="error" id="{id}-err" role="alert">{err}</small>{/if}
          {#if own && editable}
            <button type="button" class="link" data-testid="use-branch" onclick={() => useBranch(def.key)}>{t('displays.useBranch')}</button>
          {/if}
        </section>
      {/each}
    </details>
  {/each}
</FormDialog>

<ConfirmDialog
  bind:open={confirmCommandOpen}
  title={pendingCommand ? t(`displays.command.${pendingCommand.command}`) : ''}
  message={pendingCommand ? t(`displays.confirm.${pendingCommand.command}`) : ''}
  affected={pendingCommand ? [pendingCommand.display.name] : []}
  confirmLabel={pendingCommand ? t(`displays.command.${pendingCommand.command}`) : undefined}
  onconfirm={() => pendingCommand && send(pendingCommand.display, pendingCommand.command)}
  {describeError}
/>

<ConfirmDialog
  bind:open={deleteOpen}
  title={t('displays.deleteTitle')}
  message={t('displays.deleteMessage')}
  affected={target ? [target.name] : []}
  confirmLabel={t('common.delete')}
  danger
  onconfirm={confirmDelete}
  {describeError}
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
