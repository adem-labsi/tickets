<script lang="ts">
  // Counters of the selected branch (US3, T051): number, name, the services each one serves
  // (in preference order) and whether it is in use. An open counter cannot be deleted (AS5).
  import { api, call } from '$lib/api/client';
  import { field_errors } from '$lib/api/field_errors';
  import type { counter, service } from '$lib/api/types';
  import { session } from '$lib/auth/session.svelte';
  import { localized, t } from '$lib/i18n/index.svelte';
  import { branch_store } from '$lib/live/branch_store.svelte';
  import { by_sort_order } from '$lib/setup/reorder';
  import { describe_error, field_text, say } from '$lib/setup/text';
  import { clean_i18n, has_errors, validate_counter, type counter_draft, type field_errors_t } from '$lib/setup/validate';
  import Button from '$lib/ui/Button.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import Field from '$lib/ui/Field.svelte';
  import FormDialog from '$lib/ui/FormDialog.svelte';
  import I18nTextInput from '$lib/ui/I18nTextInput.svelte';
  import Table, { type column } from '$lib/ui/Table.svelte';
  import { toasts } from '$lib/ui/toast.svelte';

  const branch_id = $derived(session.selected_branch_id);
  let counters = $state<counter[]>([]);
  let services = $state<service[]>([]);
  let loaded = $state(false);
  let load_error = $state('');

  async function load(id = branch_id) {
    if (!id) return;
    try {
      const [c, s] = await Promise.all([call(api.GET('/counters', { params: { query: { branch_id: id } } })), call(api.GET('/services'))]);
      if (id !== branch_id) return; // the branch changed meanwhile
      counters = c.items;
      services = by_sort_order(s.items);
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

  const service_by_id = $derived(new Map(services.map((s) => [s.id, s])));
  const changed = () => branch_store.resync();

  // Create / edit.
  let open = $state(false);
  let editing = $state<counter | null>(null);
  let draft = $state<counter_draft>({ number: 1, name: { fr: '' }, service_ids: [], active: true });
  let errors = $state<field_errors_t>({});
  let form_error = $state('');

  function open_form(c: counter | null) {
    editing = c;
    const next = Math.max(0, ...counters.map((x) => x.number)) + 1;
    draft = c
      ? { number: c.number, name: { fr: c.name.fr, en: c.name.en ?? '', ar: c.name.ar ?? '' }, service_ids: [...c.service_ids], active: c.active }
      : { number: next, name: { fr: '', en: '', ar: '' }, service_ids: [], active: true };
    errors = {};
    form_error = '';
    open = true;
  }

  /** Ticking keeps the order of the services already chosen; a new one goes last. */
  function toggle_service(id: number, on: boolean) {
    draft.service_ids = on ? [...draft.service_ids.filter((x) => x !== id), id] : draft.service_ids.filter((x) => x !== id);
  }

  async function save(): Promise<boolean> {
    errors = validate_counter(draft, { counters, self_id: editing?.id, services });
    form_error = '';
    if (has_errors(errors) || !branch_id) return false;
    const name = clean_i18n(draft.name);
    const fields = { number: draft.number, service_ids: draft.service_ids, active: draft.active, ...(name ? { name } : {}) };
    try {
      if (editing) await call(api.PATCH('/counters/{counter_id}', { params: { path: { counter_id: editing.id } }, body: fields }));
      else await call(api.POST('/counters', { body: { branch_id, ...fields } }));
    } catch (e) {
      const r = field_errors(e);
      errors = r.fields;
      form_error = say(r.form);
      return false;
    }
    toasts.push('success', t(editing ? 'setup.saved' : 'setup.created', { name: name?.fr ?? t('setup.counters.numbered', { number: draft.number }) }));
    changed();
    await load();
    return true;
  }

  // Delete.
  let target = $state<counter | null>(null);
  let delete_open = $state(false);
  async function confirm_delete() {
    const c = target!;
    await call(api.DELETE('/counters/{counter_id}', { params: { path: { counter_id: c.id } } }));
    toasts.push('success', t('setup.deleted', { name: localized(c.name) }));
    changed();
    await load();
  }

  const columns: column<counter>[] = $derived([
    { key: 'number', label: t('setup.counters.number'), sort_value: (r) => r.number, cell: number_cell },
    { key: 'name', label: t('setup.name'), sort_value: (r) => localized(r.name), cell: name_cell },
    { key: 'services', label: t('setup.counters.services'), cell: services_cell },
    { key: 'status', label: t('live.counters.status'), sort_value: (r) => r.status, cell: status_cell },
    { key: 'active', label: t('setup.active'), sort_value: (r) => Number(r.active), cell: active_cell },
    { key: 'actions', label: t('setup.actions'), cell: actions_cell, align: 'end' },
  ]);
</script>

{#snippet number_cell(r: counter)}<strong class="num">{r.number}</strong>{/snippet}
{#snippet name_cell(r: counter)}<bdi>{localized(r.name)}</bdi>{/snippet}
{#snippet services_cell(r: counter)}
  <span class="codes">
    {#each r.service_ids as id (id)}
      {@const s = service_by_id.get(id)}
      <span class="code" title={s ? localized(s.name) : String(id)} style:background={s?.color ?? 'var(--primary)'}>{s?.code ?? '?'}</span>
    {/each}
  </span>
{/snippet}
{#snippet status_cell(r: counter)}<span class="chip" class:on={r.status === 'open'}>{t(`counter.status.${r.status}`)}</span>{/snippet}
{#snippet active_cell(r: counter)}<span class="chip" class:on={r.active} class:off={!r.active}>{r.active ? t('setup.active') : t('setup.inactive')}</span>{/snippet}
{#snippet actions_cell(r: counter)}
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
  <p class="muted">{t('setup.counters.intro', { branch: localized(session.selected_branch?.name) })}</p>
  <Button variant="primary" data-testid="setup-new" onclick={() => open_form(null)}>{t('setup.counters.new')}</Button>
</div>

{#if load_error}
  <p class="alert-error" role="alert">{load_error} <Button onclick={() => load()}>{t('common.retry')}</Button></p>
{:else if !loaded}
  <p class="muted">{t('common.loading')}</p>
{:else}
  <Table rows={counters} {columns} row_key={(r) => r.id} caption={t('setup.tab.counters')} empty={t('live.counters.none')} initial_sort={{ key: 'number', dir: 1 }} />
{/if}

<FormDialog bind:open title={editing ? t('setup.counters.edit') : t('setup.counters.new')} onsubmit={save} {form_error} testid="counter-form">
  <Field label={t('setup.counters.number')} required error={field_text(errors, 'number')} help={t('setup.counters.number_help')}>
    {#snippet children(a)}<input {...a} name="number" type="number" min="1" step="1" dir="ltr" bind:value={draft.number} />{/snippet}
  </Field>
  <I18nTextInput
    label={t('setup.name')}
    name="name"
    required={false}
    help={t('setup.counters.name_help')}
    bind:value={draft.name}
    errors={{ fr: field_text(errors, 'name.fr'), en: field_text(errors, 'name.en'), ar: field_text(errors, 'name.ar') }}
  />
  <fieldset class="services" class:invalid={!!field_text(errors, 'service_ids')} aria-describedby={field_text(errors, 'service_ids') ? 'svc-err' : undefined}>
    <legend>{t('setup.counters.services')} <span aria-hidden="true">*</span></legend>
    <small class="muted">{t('setup.counters.services_help')}</small>
    {#each services as s (s.id)}
      {@const rank = draft.service_ids.indexOf(s.id)}
      <label class="check">
        <input type="checkbox" name="service_ids" value={s.id} checked={rank >= 0} onchange={(e) => toggle_service(s.id, e.currentTarget.checked)} />
        <span class="code" style:background={s.color ?? 'var(--primary)'}>{s.code}</span>
        <bdi>{localized(s.name)}</bdi>
        {#if rank >= 0 && draft.service_ids.length > 1}<span class="muted num">#{rank + 1}</span>{/if}
        {#if !s.active}<span class="chip off">{t('setup.inactive')}</span>{/if}
      </label>
    {/each}
    {#if field_text(errors, 'service_ids')}<small id="svc-err" class="error" role="alert">{field_text(errors, 'service_ids')}</small>{/if}
  </fieldset>
  <label class="check"><input type="checkbox" name="active" bind:checked={draft.active} /> {t('setup.counters.active_label')}</label>
</FormDialog>

<ConfirmDialog
  bind:open={delete_open}
  title={t('setup.counters.delete_title')}
  message={t('setup.counters.delete_message')}
  affected={target ? [localized(target.name)] : []}
  confirm_label={t('common.delete')}
  danger
  irreversible
  onconfirm={confirm_delete}
  describe_error={describe_error}
/>

<style>
  .codes {
    display: inline-flex;
    gap: 0.25rem;
  }
  .code {
    color: #fff;
    font-weight: 700;
    border-radius: var(--radius);
    padding-inline: 0.4rem;
    min-inline-size: 1.8rem;
    text-align: center;
    font-size: 0.85rem;
  }
  .services {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding-block: 0.5rem;
    padding-inline: 0.75rem;
    margin-block: 0 0.85rem;
    margin-inline: 0;
  }
  .services.invalid {
    border-color: var(--danger);
  }
  .services legend {
    font-weight: 600;
    padding-inline: 0.25rem;
  }
  .services .check {
    margin-block: 0.35rem 0;
  }
  .error {
    color: var(--danger);
  }
</style>
