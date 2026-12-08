<script lang="ts">
  // Priority categories (US3, T050): bank-wide. Weight decides who is served first when the
  // setting `priority.mode` is `categories`.
  import { api, call } from '$lib/api/client';
  import { fieldErrors } from '$lib/api/fieldErrors';
  import type { Schemas } from '$lib/api/types';
  import { localized, t } from '$lib/i18n/index.svelte';
  import { describeError, fieldText, say } from '$lib/setup/text';
  import { cleanI18n, hasErrors, validatePriority, WEIGHT_MAX, WEIGHT_MIN, type FieldErrors, type PriorityDraft } from '$lib/setup/validate';
  import Button from '$lib/ui/Button.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import Field from '$lib/ui/Field.svelte';
  import FormDialog from '$lib/ui/FormDialog.svelte';
  import I18nTextInput from '$lib/ui/I18nTextInput.svelte';
  import Table, { type Column } from '$lib/ui/Table.svelte';
  import { toasts } from '$lib/ui/toast.svelte';

  type Category = Schemas['PriorityCategory'];

  let categories = $state<Category[]>([]);
  let loaded = $state(false);
  let loadError = $state('');

  async function load() {
    try {
      categories = (await call(api.GET('/priority-categories'))).items;
      loadError = '';
    } catch (e) {
      loadError = describeError(e);
    }
    loaded = true;
  }
  $effect(() => {
    void load();
  });

  // Create / edit.
  let open = $state(false);
  let editing = $state<Category | null>(null);
  let draft = $state<PriorityDraft>({ name: { fr: '' }, weight: 1, active: true });
  let errors = $state<FieldErrors>({});
  let formError = $state('');

  function openForm(c: Category | null) {
    editing = c;
    draft = c ? { name: { fr: c.name.fr, en: c.name.en ?? '', ar: c.name.ar ?? '' }, weight: c.weight, active: c.active } : { name: { fr: '', en: '', ar: '' }, weight: 1, active: true };
    errors = {};
    formError = '';
    open = true;
  }

  async function save(): Promise<boolean> {
    errors = validatePriority(draft);
    formError = '';
    if (hasErrors(errors)) return false;
    const body = { name: cleanI18n(draft.name)!, weight: draft.weight, active: draft.active };
    try {
      if (editing) await call(api.PATCH('/priority-categories/{categoryId}', { params: { path: { categoryId: editing.id } }, body }));
      else await call(api.POST('/priority-categories', { body }));
    } catch (e) {
      const r = fieldErrors(e);
      errors = r.fields;
      formError = say(r.form);
      return false;
    }
    toasts.push('success', t(editing ? 'setup.saved' : 'setup.created', { name: body.name.fr }));
    await load();
    return true;
  }

  // Delete.
  let target = $state<Category | null>(null);
  let deleteOpen = $state(false);
  async function confirmDelete() {
    const c = target!;
    await call(api.DELETE('/priority-categories/{categoryId}', { params: { path: { categoryId: c.id } } }));
    toasts.push('success', t('setup.deleted', { name: localized(c.name) }));
    await load();
  }

  const columns: Column<Category>[] = $derived([
    { key: 'name', label: t('setup.name'), sortValue: (r) => localized(r.name), cell: nameCell },
    { key: 'weight', label: t('setup.priorities.weight'), sortValue: (r) => r.weight, cell: weightCell },
    { key: 'active', label: t('setup.active'), sortValue: (r) => Number(r.active), cell: activeCell },
    { key: 'actions', label: t('setup.actions'), cell: actionsCell, align: 'end' },
  ]);
</script>

{#snippet nameCell(r: Category)}<bdi>{localized(r.name)}</bdi>{/snippet}
{#snippet weightCell(r: Category)}<span class="num">{r.weight}</span>{/snippet}
{#snippet activeCell(r: Category)}<span class="chip" class:on={r.active} class:off={!r.active}>{r.active ? t('setup.active') : t('setup.inactive')}</span>{/snippet}
{#snippet actionsCell(r: Category)}
  <Button variant="ghost" data-testid="edit" aria-label={t('setup.editNamed', { name: localized(r.name) })} onclick={() => openForm(r)}>{t('common.edit')}</Button>
  <Button
    variant="ghost"
    data-testid="delete"
    aria-label={t('setup.deleteNamed', { name: localized(r.name) })}
    onclick={() => {
      target = r;
      deleteOpen = true;
    }}>{t('common.delete')}</Button
  >
{/snippet}

<div class="page-bar">
  <p class="muted">{t('setup.priorities.intro')}</p>
  <Button variant="primary" data-testid="setup-new" onclick={() => openForm(null)}>{t('setup.priorities.new')}</Button>
</div>

{#if loadError}
  <p class="alert-error" role="alert">{loadError} <Button onclick={load}>{t('common.retry')}</Button></p>
{:else if !loaded}
  <p class="muted">{t('common.loading')}</p>
{:else}
  <Table rows={categories} {columns} rowKey={(r) => r.id} caption={t('setup.tab.priorities')} empty={t('setup.priorities.none')} initialSort={{ key: 'weight', dir: -1 }} />
{/if}

<FormDialog bind:open title={editing ? t('setup.priorities.edit') : t('setup.priorities.new')} onsubmit={save} {formError} testid="priority-form">
  <I18nTextInput label={t('setup.name')} name="name" bind:value={draft.name} errors={{ fr: fieldText(errors, 'name.fr'), en: fieldText(errors, 'name.en'), ar: fieldText(errors, 'name.ar') }} />
  <Field label={t('setup.priorities.weight')} required error={fieldText(errors, 'weight')} help={t('setup.priorities.weightHelp', { min: WEIGHT_MIN, max: WEIGHT_MAX })}>
    {#snippet children(a)}<input {...a} name="weight" type="number" min={WEIGHT_MIN} max={WEIGHT_MAX} step="1" dir="ltr" bind:value={draft.weight} />{/snippet}
  </Field>
  <label class="check"><input type="checkbox" name="active" bind:checked={draft.active} /> {t('setup.priorities.activeLabel')}</label>
</FormDialog>

<ConfirmDialog
  bind:open={deleteOpen}
  title={t('setup.priorities.deleteTitle')}
  message={t('setup.priorities.deleteMessage')}
  affected={target ? [localized(target.name)] : []}
  confirmLabel={t('common.delete')}
  danger
  irreversible
  onconfirm={confirmDelete}
  describeError={describeError}
/>
