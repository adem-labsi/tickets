<script lang="ts">
  // Branches (US3, T048). Bank-wide; the contract has no delete: a closed branch is deactivated.
  import { api, call } from '$lib/api/client';
  import { fieldErrors } from '$lib/api/fieldErrors';
  import type { Branch } from '$lib/api/types';
  import { refresh } from '$lib/auth/session.svelte';
  import { localized, t } from '$lib/i18n/index.svelte';
  import { describeError, fieldText, say } from '$lib/setup/text';
  import { cleanI18n, hasErrors, timezones, validateBranch, BRANCH_CODE_MAX, type BranchDraft, type FieldErrors } from '$lib/setup/validate';
  import Button from '$lib/ui/Button.svelte';
  import Field from '$lib/ui/Field.svelte';
  import FormDialog from '$lib/ui/FormDialog.svelte';
  import I18nTextInput from '$lib/ui/I18nTextInput.svelte';
  import Table, { type Column } from '$lib/ui/Table.svelte';
  import { toasts } from '$lib/ui/toast.svelte';

  let branches = $state<Branch[]>([]);
  let loaded = $state(false);
  let loadError = $state('');

  async function load() {
    try {
      branches = (await call(api.GET('/branches'))).items;
      loadError = '';
    } catch (e) {
      loadError = describeError(e);
    }
    loaded = true;
  }
  $effect(() => {
    void load();
  });

  const zones = $derived(timezones(branches.map((b) => b.timezone)));

  // Create / edit.
  let open = $state(false);
  let editing = $state<Branch | null>(null);
  let draft = $state<BranchDraft>({ code: '', name: { fr: '' }, timezone: '', active: true });
  let errors = $state<FieldErrors>({});
  let formError = $state('');

  function defaultZone(): string {
    return branches[0]?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';
  }

  function openForm(b: Branch | null) {
    editing = b;
    draft = b
      ? { code: b.code, name: { fr: b.name.fr, en: b.name.en ?? '', ar: b.name.ar ?? '' }, timezone: b.timezone, active: b.active }
      : { code: '', name: { fr: '', en: '', ar: '' }, timezone: defaultZone(), active: true };
    errors = {};
    formError = '';
    open = true;
  }

  async function save(): Promise<boolean> {
    errors = validateBranch(draft, { branches, selfId: editing?.id, timezones: zones });
    formError = '';
    if (hasErrors(errors)) return false;
    const body = { code: draft.code.trim(), name: cleanI18n(draft.name)!, timezone: draft.timezone, active: draft.active };
    try {
      if (editing) await call(api.PATCH('/branches/{branchId}', { params: { path: { branchId: editing.id } }, body }));
      else await call(api.POST('/branches', { body }));
    } catch (e) {
      const r = fieldErrors(e);
      errors = r.fields;
      formError = say(r.form);
      return false;
    }
    toasts.push('success', t(editing ? 'setup.saved' : 'setup.created', { name: body.name.fr }));
    await Promise.all([load(), refresh()]);
    return true;
  }

  const columns: Column<Branch>[] = $derived([
    { key: 'code', label: t('setup.branches.code'), sortValue: (r) => r.code, cell: codeCell },
    { key: 'name', label: t('setup.name'), sortValue: (r) => localized(r.name), cell: nameCell },
    { key: 'tz', label: t('setup.branches.timezone'), sortValue: (r) => r.timezone, cell: tzCell },
    { key: 'active', label: t('setup.active'), sortValue: (r) => Number(r.active), cell: activeCell },
    { key: 'actions', label: t('setup.actions'), cell: actionsCell, align: 'end' },
  ]);
</script>

{#snippet codeCell(r: Branch)}<span class="num">{r.code}</span>{/snippet}
{#snippet nameCell(r: Branch)}<bdi>{localized(r.name)}</bdi>{/snippet}
{#snippet tzCell(r: Branch)}<span dir="ltr">{r.timezone}</span>{/snippet}
{#snippet activeCell(r: Branch)}<span class="chip" class:on={r.active} class:off={!r.active}>{r.active ? t('setup.active') : t('setup.inactive')}</span>{/snippet}
{#snippet actionsCell(r: Branch)}
  <Button variant="ghost" data-testid="edit" aria-label={t('setup.editNamed', { name: localized(r.name) })} onclick={() => openForm(r)}>{t('common.edit')}</Button>
{/snippet}

<div class="page-bar">
  <p class="muted">{t('setup.branches.intro')}</p>
  <Button variant="primary" data-testid="setup-new" onclick={() => openForm(null)}>{t('setup.branches.new')}</Button>
</div>

{#if loadError}
  <p class="alert-error" role="alert">{loadError} <Button onclick={load}>{t('common.retry')}</Button></p>
{:else if !loaded}
  <p class="muted">{t('common.loading')}</p>
{:else}
  <Table rows={branches} {columns} rowKey={(r) => r.id} caption={t('setup.tab.branches')} initialSort={{ key: 'code', dir: 1 }} />
{/if}

<FormDialog bind:open title={editing ? t('setup.branches.edit') : t('setup.branches.new')} onsubmit={save} {formError} testid="branch-form">
  <Field label={t('setup.branches.code')} required error={fieldText(errors, 'code')} help={t('setup.branches.codeHelp')} dir="ltr">
    {#snippet children(a)}<input {...a} name="code" maxlength={BRANCH_CODE_MAX} autocomplete="off" bind:value={draft.code} />{/snippet}
  </Field>
  <I18nTextInput label={t('setup.name')} name="name" bind:value={draft.name} errors={{ fr: fieldText(errors, 'name.fr'), en: fieldText(errors, 'name.en'), ar: fieldText(errors, 'name.ar') }} />
  <Field label={t('setup.branches.timezone')} required error={fieldText(errors, 'timezone')} help={t('setup.branches.timezoneHelp')}>
    {#snippet children(a)}
      <select {...a} name="timezone" dir="ltr" bind:value={draft.timezone}>
        {#each zones as z (z)}<option value={z}>{z}</option>{/each}
      </select>
    {/snippet}
  </Field>
  <label class="check"><input type="checkbox" name="active" bind:checked={draft.active} /> {t('setup.branches.activeLabel')}</label>
</FormDialog>
