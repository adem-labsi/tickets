<script lang="ts">
  // Branches (US3, T048). Bank-wide; the contract has no delete: a closed branch is deactivated.
  import { api, call } from '$lib/api/client';
  import { field_errors } from '$lib/api/field_errors';
  import type { branch_t } from '$lib/api/types';
  import { refresh } from '$lib/auth/session.svelte';
  import { localized, t } from '$lib/i18n/index.svelte';
  import { describe_error, field_text, say } from '$lib/setup/text';
  import { clean_i18n, has_errors, timezones, validate_branch, BRANCH_CODE_MAX, type branch_draft, type field_errors_t } from '$lib/setup/validate';
  import Button from '$lib/ui/Button.svelte';
  import Field from '$lib/ui/Field.svelte';
  import FormDialog from '$lib/ui/FormDialog.svelte';
  import I18nTextInput from '$lib/ui/I18nTextInput.svelte';
  import Table, { type column } from '$lib/ui/Table.svelte';
  import { toasts } from '$lib/ui/toast.svelte';

  let branches = $state<branch_t[]>([]);
  let loaded = $state(false);
  let load_error = $state('');

  async function load() {
    try {
      branches = (await call(api.GET('/branches'))).items;
      load_error = '';
    } catch (e) {
      load_error = describe_error(e);
    }
    loaded = true;
  }
  $effect(() => {
    void load();
  });

  const zones = $derived(timezones(branches.map((b) => b.timezone)));

  // Create / edit.
  let open = $state(false);
  let editing = $state<branch_t | null>(null);
  let draft = $state<branch_draft>({ code: '', name: { fr: '' }, timezone: '', active: true });
  let errors = $state<field_errors_t>({});
  let form_error = $state('');

  function default_zone(): string {
    return branches[0]?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';
  }

  function open_form(b: branch_t | null) {
    editing = b;
    draft = b
      ? { code: b.code, name: { fr: b.name.fr, en: b.name.en ?? '', ar: b.name.ar ?? '' }, timezone: b.timezone, active: b.active }
      : { code: '', name: { fr: '', en: '', ar: '' }, timezone: default_zone(), active: true };
    errors = {};
    form_error = '';
    open = true;
  }

  async function save(): Promise<boolean> {
    errors = validate_branch(draft, { branches, self_id: editing?.id, timezones: zones });
    form_error = '';
    if (has_errors(errors)) return false;
    const body = { code: draft.code.trim(), name: clean_i18n(draft.name)!, timezone: draft.timezone, active: draft.active };
    try {
      if (editing) await call(api.PATCH('/branches/{branch_id}', { params: { path: { branch_id: editing.id } }, body }));
      else await call(api.POST('/branches', { body }));
    } catch (e) {
      const r = field_errors(e);
      errors = r.fields;
      form_error = say(r.form);
      return false;
    }
    toasts.push('success', t(editing ? 'setup.saved' : 'setup.created', { name: body.name.fr }));
    await Promise.all([load(), refresh()]);
    return true;
  }

  const columns: column<branch_t>[] = $derived([
    { key: 'code', label: t('setup.branches.code'), sort_value: (r) => r.code, cell: code_cell },
    { key: 'name', label: t('setup.name'), sort_value: (r) => localized(r.name), cell: name_cell },
    { key: 'tz', label: t('setup.branches.timezone'), sort_value: (r) => r.timezone, cell: tz_cell },
    { key: 'active', label: t('setup.active'), sort_value: (r) => Number(r.active), cell: active_cell },
    { key: 'actions', label: t('setup.actions'), cell: actions_cell, align: 'end' },
  ]);
</script>

{#snippet code_cell(r: branch_t)}<span class="num">{r.code}</span>{/snippet}
{#snippet name_cell(r: branch_t)}<bdi>{localized(r.name)}</bdi>{/snippet}
{#snippet tz_cell(r: branch_t)}<span dir="ltr">{r.timezone}</span>{/snippet}
{#snippet active_cell(r: branch_t)}<span class="chip" class:on={r.active} class:off={!r.active}>{r.active ? t('setup.active') : t('setup.inactive')}</span>{/snippet}
{#snippet actions_cell(r: branch_t)}
  <Button variant="ghost" data-testid="edit" aria-label={t('setup.edit_named', { name: localized(r.name) })} onclick={() => open_form(r)}>{t('common.edit')}</Button>
{/snippet}

<div class="page-bar">
  <p class="muted">{t('setup.branches.intro')}</p>
  <Button variant="primary" data-testid="setup-new" onclick={() => open_form(null)}>{t('setup.branches.new')}</Button>
</div>

{#if load_error}
  <p class="alert-error" role="alert">{load_error} <Button onclick={load}>{t('common.retry')}</Button></p>
{:else if !loaded}
  <p class="muted">{t('common.loading')}</p>
{:else}
  <Table rows={branches} {columns} row_key={(r) => r.id} caption={t('setup.tab.branches')} initial_sort={{ key: 'code', dir: 1 }} />
{/if}

<FormDialog bind:open title={editing ? t('setup.branches.edit') : t('setup.branches.new')} onsubmit={save} {form_error} testid="branch-form">
  <Field label={t('setup.branches.code')} required error={field_text(errors, 'code')} help={t('setup.branches.code_help')} dir="ltr">
    {#snippet children(a)}<input {...a} name="code" maxlength={BRANCH_CODE_MAX} autocomplete="off" bind:value={draft.code} />{/snippet}
  </Field>
  <I18nTextInput label={t('setup.name')} name="name" bind:value={draft.name} errors={{ fr: field_text(errors, 'name.fr'), en: field_text(errors, 'name.en'), ar: field_text(errors, 'name.ar') }} />
  <Field label={t('setup.branches.timezone')} required error={field_text(errors, 'timezone')} help={t('setup.branches.timezone_help')}>
    {#snippet children(a)}
      <select {...a} name="timezone" dir="ltr" bind:value={draft.timezone}>
        {#each zones as z (z)}<option value={z}>{z}</option>{/each}
      </select>
    {/snippet}
  </Field>
  <label class="check"><input type="checkbox" name="active" bind:checked={draft.active} /> {t('setup.branches.active_label')}</label>
</FormDialog>
