<script lang="ts">
  // Counters of the selected branch (US3, T051): number, name, the services each one serves
  // (in preference order) and whether it is in use. An open counter cannot be deleted (AS5).
  import { api, call } from '$lib/api/client';
  import { fieldErrors } from '$lib/api/fieldErrors';
  import type { Counter, Service } from '$lib/api/types';
  import { session } from '$lib/auth/session.svelte';
  import { localized, t } from '$lib/i18n/index.svelte';
  import { branchStore } from '$lib/live/branchStore.svelte';
  import { bySortOrder } from '$lib/setup/reorder';
  import { describeError, fieldText, say } from '$lib/setup/text';
  import { cleanI18n, hasErrors, validateCounter, type CounterDraft, type FieldErrors } from '$lib/setup/validate';
  import Button from '$lib/ui/Button.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import Field from '$lib/ui/Field.svelte';
  import FormDialog from '$lib/ui/FormDialog.svelte';
  import I18nTextInput from '$lib/ui/I18nTextInput.svelte';
  import Table, { type Column } from '$lib/ui/Table.svelte';
  import { toasts } from '$lib/ui/toast.svelte';

  const branchId = $derived(session.selectedBranchId);
  let counters = $state<Counter[]>([]);
  let services = $state<Service[]>([]);
  let loaded = $state(false);
  let loadError = $state('');

  async function load(id = branchId) {
    if (!id) return;
    try {
      const [c, s] = await Promise.all([call(api.GET('/counters', { params: { query: { branchId: id } } })), call(api.GET('/services'))]);
      if (id !== branchId) return; // the branch changed meanwhile
      counters = c.items;
      services = bySortOrder(s.items);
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

  const serviceById = $derived(new Map(services.map((s) => [s.id, s])));
  const changed = () => branchStore.resync();

  // Create / edit.
  let open = $state(false);
  let editing = $state<Counter | null>(null);
  let draft = $state<CounterDraft>({ number: 1, name: { fr: '' }, serviceIds: [], active: true });
  let errors = $state<FieldErrors>({});
  let formError = $state('');

  function openForm(c: Counter | null) {
    editing = c;
    const next = Math.max(0, ...counters.map((x) => x.number)) + 1;
    draft = c
      ? { number: c.number, name: { fr: c.name.fr, en: c.name.en ?? '', ar: c.name.ar ?? '' }, serviceIds: [...c.serviceIds], active: c.active }
      : { number: next, name: { fr: '', en: '', ar: '' }, serviceIds: [], active: true };
    errors = {};
    formError = '';
    open = true;
  }

  /** Ticking keeps the order of the services already chosen; a new one goes last. */
  function toggleService(id: string, on: boolean) {
    draft.serviceIds = on ? [...draft.serviceIds.filter((x) => x !== id), id] : draft.serviceIds.filter((x) => x !== id);
  }

  async function save(): Promise<boolean> {
    errors = validateCounter(draft, { counters, selfId: editing?.id, services });
    formError = '';
    if (hasErrors(errors) || !branchId) return false;
    const name = cleanI18n(draft.name);
    const fields = { number: draft.number, serviceIds: draft.serviceIds, active: draft.active, ...(name ? { name } : {}) };
    try {
      if (editing) await call(api.PATCH('/counters/{counterId}', { params: { path: { counterId: editing.id } }, body: fields }));
      else await call(api.POST('/counters', { body: { branchId, ...fields } }));
    } catch (e) {
      const r = fieldErrors(e);
      errors = r.fields;
      formError = say(r.form);
      return false;
    }
    toasts.push('success', t(editing ? 'setup.saved' : 'setup.created', { name: name?.fr ?? t('setup.counters.numbered', { number: draft.number }) }));
    changed();
    await load();
    return true;
  }

  // Delete.
  let target = $state<Counter | null>(null);
  let deleteOpen = $state(false);
  async function confirmDelete() {
    const c = target!;
    await call(api.DELETE('/counters/{counterId}', { params: { path: { counterId: c.id } } }));
    toasts.push('success', t('setup.deleted', { name: localized(c.name) }));
    changed();
    await load();
  }

  const columns: Column<Counter>[] = $derived([
    { key: 'number', label: t('setup.counters.number'), sortValue: (r) => r.number, cell: numberCell },
    { key: 'name', label: t('setup.name'), sortValue: (r) => localized(r.name), cell: nameCell },
    { key: 'services', label: t('setup.counters.services'), cell: servicesCell },
    { key: 'status', label: t('live.counters.status'), sortValue: (r) => r.status, cell: statusCell },
    { key: 'active', label: t('setup.active'), sortValue: (r) => Number(r.active), cell: activeCell },
    { key: 'actions', label: t('setup.actions'), cell: actionsCell, align: 'end' },
  ]);
</script>

{#snippet numberCell(r: Counter)}<strong class="num">{r.number}</strong>{/snippet}
{#snippet nameCell(r: Counter)}<bdi>{localized(r.name)}</bdi>{/snippet}
{#snippet servicesCell(r: Counter)}
  <span class="codes">
    {#each r.serviceIds as id (id)}
      {@const s = serviceById.get(id)}
      <span class="code" title={s ? localized(s.name) : id} style:background={s?.color ?? 'var(--primary)'}>{s?.code ?? '?'}</span>
    {/each}
  </span>
{/snippet}
{#snippet statusCell(r: Counter)}<span class="chip" class:on={r.status === 'open'}>{t(`counter.status.${r.status}`)}</span>{/snippet}
{#snippet activeCell(r: Counter)}<span class="chip" class:on={r.active} class:off={!r.active}>{r.active ? t('setup.active') : t('setup.inactive')}</span>{/snippet}
{#snippet actionsCell(r: Counter)}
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
  <p class="muted">{t('setup.counters.intro', { branch: localized(session.selectedBranch?.name) })}</p>
  <Button variant="primary" data-testid="setup-new" onclick={() => openForm(null)}>{t('setup.counters.new')}</Button>
</div>

{#if loadError}
  <p class="alert-error" role="alert">{loadError} <Button onclick={() => load()}>{t('common.retry')}</Button></p>
{:else if !loaded}
  <p class="muted">{t('common.loading')}</p>
{:else}
  <Table rows={counters} {columns} rowKey={(r) => r.id} caption={t('setup.tab.counters')} empty={t('live.counters.none')} initialSort={{ key: 'number', dir: 1 }} />
{/if}

<FormDialog bind:open title={editing ? t('setup.counters.edit') : t('setup.counters.new')} onsubmit={save} {formError} testid="counter-form">
  <Field label={t('setup.counters.number')} required error={fieldText(errors, 'number')} help={t('setup.counters.numberHelp')}>
    {#snippet children(a)}<input {...a} name="number" type="number" min="1" step="1" dir="ltr" bind:value={draft.number} />{/snippet}
  </Field>
  <I18nTextInput
    label={t('setup.name')}
    name="name"
    required={false}
    help={t('setup.counters.nameHelp')}
    bind:value={draft.name}
    errors={{ fr: fieldText(errors, 'name.fr'), en: fieldText(errors, 'name.en'), ar: fieldText(errors, 'name.ar') }}
  />
  <fieldset class="services" class:invalid={!!fieldText(errors, 'serviceIds')} aria-describedby={fieldText(errors, 'serviceIds') ? 'svc-err' : undefined}>
    <legend>{t('setup.counters.services')} <span aria-hidden="true">*</span></legend>
    <small class="muted">{t('setup.counters.servicesHelp')}</small>
    {#each services as s (s.id)}
      {@const rank = draft.serviceIds.indexOf(s.id)}
      <label class="check">
        <input type="checkbox" name="serviceIds" value={s.id} checked={rank >= 0} onchange={(e) => toggleService(s.id, e.currentTarget.checked)} />
        <span class="code" style:background={s.color ?? 'var(--primary)'}>{s.code}</span>
        <bdi>{localized(s.name)}</bdi>
        {#if rank >= 0 && draft.serviceIds.length > 1}<span class="muted num">#{rank + 1}</span>{/if}
        {#if !s.active}<span class="chip off">{t('setup.inactive')}</span>{/if}
      </label>
    {/each}
    {#if fieldText(errors, 'serviceIds')}<small id="svc-err" class="error" role="alert">{fieldText(errors, 'serviceIds')}</small>{/if}
  </fieldset>
  <label class="check"><input type="checkbox" name="active" bind:checked={draft.active} /> {t('setup.counters.activeLabel')}</label>
</FormDialog>

<ConfirmDialog
  bind:open={deleteOpen}
  title={t('setup.counters.deleteTitle')}
  message={t('setup.counters.deleteMessage')}
  affected={target ? [localized(target.name)] : []}
  confirmLabel={t('common.delete')}
  danger
  irreversible
  onconfirm={confirmDelete}
  describeError={describeError}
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
