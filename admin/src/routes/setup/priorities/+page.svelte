<script lang="ts">
  // Priority categories (US3, T050): bank-wide. Weight decides who is served first when the
  // setting `priority.mode` is `categories`.
  import { api, call } from '$lib/api/client';
  import { field_errors } from '$lib/api/field_errors';
  import type { schemas } from '$lib/api/types';
  import { localized, t } from '$lib/i18n/index.svelte';
  import { describe_error, field_text, say } from '$lib/setup/text';
  import { clean_i18n, has_errors, validate_priority, WEIGHT_MAX, WEIGHT_MIN, type field_errors_t, type priority_draft } from '$lib/setup/validate';
  import Button from '$lib/ui/Button.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import Field from '$lib/ui/Field.svelte';
  import FormDialog from '$lib/ui/FormDialog.svelte';
  import I18nTextInput from '$lib/ui/I18nTextInput.svelte';
  import Table, { type column } from '$lib/ui/Table.svelte';
  import { toasts } from '$lib/ui/toast.svelte';

  type category = schemas['priority_category'];

  let categories = $state<category[]>([]);
  let loaded = $state(false);
  let load_error = $state('');

  async function load() {
    try {
      categories = (await call(api.GET('/priority-categories'))).items;
      load_error = '';
    } catch (e) {
      load_error = describe_error(e);
    }
    loaded = true;
  }
  $effect(() => {
    void load();
  });

  // Create / edit.
  let open = $state(false);
  let editing = $state<category | null>(null);
  let draft = $state<priority_draft>({ name: { fr: '' }, weight: 1, active: true });
  let errors = $state<field_errors_t>({});
  let form_error = $state('');

  function open_form(c: category | null) {
    editing = c;
    draft = c ? { name: { fr: c.name.fr, en: c.name.en ?? '', ar: c.name.ar ?? '' }, weight: c.weight, active: c.active } : { name: { fr: '', en: '', ar: '' }, weight: 1, active: true };
    errors = {};
    form_error = '';
    open = true;
  }

  async function save(): Promise<boolean> {
    errors = validate_priority(draft);
    form_error = '';
    if (has_errors(errors)) return false;
    const body = { name: clean_i18n(draft.name)!, weight: draft.weight, active: draft.active };
    try {
      if (editing) await call(api.PATCH('/priority-categories/{category_id}', { params: { path: { category_id: editing.id } }, body }));
      else await call(api.POST('/priority-categories', { body }));
    } catch (e) {
      const r = field_errors(e);
      errors = r.fields;
      form_error = say(r.form);
      return false;
    }
    toasts.push('success', t(editing ? 'setup.saved' : 'setup.created', { name: body.name.fr }));
    await load();
    return true;
  }

  // Delete.
  let target = $state<category | null>(null);
  let delete_open = $state(false);
  async function confirm_delete() {
    const c = target!;
    await call(api.DELETE('/priority-categories/{category_id}', { params: { path: { category_id: c.id } } }));
    toasts.push('success', t('setup.deleted', { name: localized(c.name) }));
    await load();
  }

  const columns: column<category>[] = $derived([
    { key: 'name', label: t('setup.name'), sort_value: (r) => localized(r.name), cell: name_cell },
    { key: 'weight', label: t('setup.priorities.weight'), sort_value: (r) => r.weight, cell: weight_cell },
    { key: 'active', label: t('setup.active'), sort_value: (r) => Number(r.active), cell: active_cell },
    { key: 'actions', label: t('setup.actions'), cell: actions_cell, align: 'end' },
  ]);
</script>

{#snippet name_cell(r: category)}<bdi>{localized(r.name)}</bdi>{/snippet}
{#snippet weight_cell(r: category)}<span class="num">{r.weight}</span>{/snippet}
{#snippet active_cell(r: category)}<span class="chip" class:on={r.active} class:off={!r.active}>{r.active ? t('setup.active') : t('setup.inactive')}</span>{/snippet}
{#snippet actions_cell(r: category)}
  <Button variant="ghost" data-testid="edit" aria-label={t('setup.edit_named', { name: localized(r.name) })} onclick={() => open_form(r)}>{t('common.edit')}</Button>
  <Button
    variant="ghost"
    data-testid="delete"
    aria-label={t('setup.delete_named', { name: localized(r.name) })}
    onclick={() => {
      target = r;
      delete_open = true;
    }}>{t('common.delete')}</Button
  >
{/snippet}

<div class="page-bar">
  <p class="muted">{t('setup.priorities.intro')}</p>
  <Button variant="primary" data-testid="setup-new" onclick={() => open_form(null)}>{t('setup.priorities.new')}</Button>
</div>

{#if load_error}
  <p class="alert-error" role="alert">{load_error} <Button onclick={load}>{t('common.retry')}</Button></p>
{:else if !loaded}
  <p class="muted">{t('common.loading')}</p>
{:else}
  <Table rows={categories} {columns} row_key={(r) => r.id} caption={t('setup.tab.priorities')} empty={t('setup.priorities.none')} initial_sort={{ key: 'weight', dir: -1 }} />
{/if}

<FormDialog bind:open title={editing ? t('setup.priorities.edit') : t('setup.priorities.new')} onsubmit={save} {form_error} testid="priority-form">
  <I18nTextInput label={t('setup.name')} name="name" bind:value={draft.name} errors={{ fr: field_text(errors, 'name.fr'), en: field_text(errors, 'name.en'), ar: field_text(errors, 'name.ar') }} />
  <Field label={t('setup.priorities.weight')} required error={field_text(errors, 'weight')} help={t('setup.priorities.weight_help', { min: WEIGHT_MIN, max: WEIGHT_MAX })}>
    {#snippet children(a)}<input {...a} name="weight" type="number" min={WEIGHT_MIN} max={WEIGHT_MAX} step="1" dir="ltr" bind:value={draft.weight} />{/snippet}
  </Field>
  <label class="check"><input type="checkbox" name="active" bind:checked={draft.active} /> {t('setup.priorities.active_label')}</label>
</FormDialog>

<ConfirmDialog
  bind:open={delete_open}
  title={t('setup.priorities.delete_title')}
  message={t('setup.priorities.delete_message')}
  affected={target ? [localized(target.name)] : []}
  confirm_label={t('common.delete')}
  danger
  irreversible
  onconfirm={confirm_delete}
  describe_error={describe_error}
/>
