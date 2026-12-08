<script lang="ts">
  // Services (US3, T049): bank-wide, listed in kiosk order. Drag (or ↑/↓) to reorder; only
  // the services whose position changed are patched. A service with waiting customers cannot
  // be deleted: the page offers to deactivate it instead (US3 AS3).
  import { api, call } from '$lib/api/client';
  import { ApiError } from '$lib/api/errors';
  import { fieldErrors } from '$lib/api/fieldErrors';
  import type { Asset, Service } from '$lib/api/types';
  import { i18n, localized, t } from '$lib/i18n/index.svelte';
  import { branchStore } from '$lib/live/branchStore.svelte';
  import { bySortOrder, sortOrderPatches } from '$lib/setup/reorder';
  import { describeError, fieldText, say } from '$lib/setup/text';
  import { cleanI18n, COLOR, hasErrors, validateService, type FieldErrors, type ServiceDraft } from '$lib/setup/validate';
  import AssetPicker from '$lib/ui/AssetPicker.svelte';
  import Button from '$lib/ui/Button.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import Field from '$lib/ui/Field.svelte';
  import FormDialog from '$lib/ui/FormDialog.svelte';
  import I18nTextInput from '$lib/ui/I18nTextInput.svelte';
  import SortableList from '$lib/ui/SortableList.svelte';
  import { toasts } from '$lib/ui/toast.svelte';

  /** Colour offered when a service has none yet (the staff theme's primary). */
  const DEFAULT_COLOR = '#24508f';

  let services = $state<Service[]>([]);
  let icons = $state<Asset[]>([]);
  let loaded = $state(false);
  let loadError = $state('');
  let saving = $state(false);

  async function load() {
    try {
      const [s, a] = await Promise.all([call(api.GET('/services')), call(api.GET('/assets', { params: { query: { kind: 'icon' } } }))]);
      services = bySortOrder(s.items);
      icons = a.items;
      loadError = '';
    } catch (e) {
      loadError = describeError(e);
    }
    loaded = true;
  }
  $effect(() => {
    void load();
  });

  /** The live view of this browser reads the new structure now (devices get it on their next snapshot). */
  const changed = () => branchStore.resync();

  // Reorder.
  async function reorder(next: Service[]) {
    const patches = sortOrderPatches(next);
    if (!patches.length) return;
    services = next;
    saving = true;
    try {
      await Promise.all(patches.map((p) => call(api.PATCH('/services/{serviceId}', { params: { path: { serviceId: p.id } }, body: { sortOrder: p.sortOrder } }))));
      toasts.push('success', t('setup.services.orderSaved'));
      changed();
    } catch (e) {
      toasts.push('error', describeError(e));
    } finally {
      saving = false;
      await load();
    }
  }

  // Create / edit.
  let open = $state(false);
  let editing = $state<Service | null>(null);
  let draft = $state<ServiceDraft>({ code: '', name: { fr: '' }, color: '', icon: null, active: true });
  let errors = $state<FieldErrors>({});
  let formError = $state('');

  function openForm(s: Service | null) {
    editing = s;
    draft = s
      ? { code: s.code, name: { fr: s.name.fr, en: s.name.en ?? '', ar: s.name.ar ?? '' }, color: s.color ?? '', icon: s.icon ?? null, active: s.active }
      : { code: '', name: { fr: '', en: '', ar: '' }, color: '', icon: null, active: true };
    errors = {};
    formError = '';
    open = true;
  }

  async function save(): Promise<boolean> {
    errors = validateService(draft, { services, selfId: editing?.id, assets: icons });
    formError = '';
    if (hasErrors(errors)) return false;
    const body = { code: draft.code, name: cleanI18n(draft.name)!, color: draft.color || null, icon: draft.icon, active: draft.active };
    try {
      if (editing) await call(api.PATCH('/services/{serviceId}', { params: { path: { serviceId: editing.id } }, body }));
      else await call(api.POST('/services', { body }));
    } catch (e) {
      const r = fieldErrors(e);
      errors = r.fields;
      formError = say(r.form);
      return false;
    }
    toasts.push('success', t(editing ? 'setup.saved' : 'setup.created', { name: body.name.fr }));
    changed();
    await load();
    return true;
  }

  // Delete, or deactivate when customers are waiting.
  let target = $state<Service | null>(null);
  let deleteOpen = $state(false);
  let deactivateOpen = $state(false);

  function askDelete(s: Service) {
    target = s;
    deleteOpen = true;
  }
  async function confirmDelete() {
    const s = target!;
    try {
      await call(api.DELETE('/services/{serviceId}', { params: { path: { serviceId: s.id } } }));
    } catch (e) {
      if (e instanceof ApiError && e.code === 'service_has_waiting_tickets') {
        deactivateOpen = true;
        return;
      }
      throw e;
    }
    toasts.push('success', t('setup.deleted', { name: localized(s.name) }));
    changed();
    await load();
  }
  async function confirmDeactivate() {
    const s = target!;
    await call(api.PATCH('/services/{serviceId}', { params: { path: { serviceId: s.id } }, body: { active: false } }));
    toasts.push('success', t('setup.services.deactivated', { name: localized(s.name) }));
    changed();
    await load();
  }
</script>

{#snippet serviceItem(s: Service)}
  <div class="svc" data-testid="service-row" data-code={s.code}>
    <span class="code" style:background={s.color ?? 'var(--primary)'}>{s.code}</span>
    {#if s.icon}{@const icon = icons.find((a) => a.id === s.icon)}{#if icon}<img src={icon.url} alt="" class="icon" />{/if}{/if}
    <span class="names">
      <bdi class="name">{localized(s.name)}</bdi>
      <span class="muted others">
        {#each (['fr', 'en', 'ar'] as const).filter((l) => s.name[l] && s.name[l] !== localized(s.name, i18n.lang)) as l (l)}<bdi lang={l} dir={l === 'ar' ? 'rtl' : 'ltr'}>{s.name[l]}</bdi>{/each}
      </span>
    </span>
    <span class="chip" class:on={s.active} class:off={!s.active}>{s.active ? t('setup.active') : t('setup.inactive')}</span>
    <Button variant="ghost" data-testid="edit" aria-label={t('setup.editNamed', { name: localized(s.name) })} onclick={() => openForm(s)}>{t('common.edit')}</Button>
    <Button variant="ghost" data-testid="delete" aria-label={t('setup.deleteNamed', { name: localized(s.name) })} onclick={() => askDelete(s)}>{t('common.delete')}</Button>
  </div>
{/snippet}

<div class="page-bar">
  <p class="muted">{t('setup.services.intro')}</p>
  <Button variant="primary" data-testid="setup-new" onclick={() => openForm(null)}>{t('setup.services.new')}</Button>
</div>

{#if loadError}
  <p class="alert-error" role="alert">{loadError} <Button onclick={load}>{t('common.retry')}</Button></p>
{:else if !loaded}
  <p class="muted">{t('common.loading')}</p>
{:else if services.length === 0}
  <p class="muted">{t('setup.services.none')}</p>
{:else}
  <SortableList items={services} key={(s) => s.id} name={(s) => localized(s.name)} item={serviceItem} onreorder={reorder} disabled={saving} label={t('setup.services.order')} />
{/if}

<FormDialog bind:open title={editing ? t('setup.services.edit') : t('setup.services.new')} onsubmit={save} {formError} testid="service-form">
  <Field label={t('setup.services.code')} required error={fieldText(errors, 'code')} help={t('setup.services.codeHelp')} dir="ltr">
    {#snippet children(a)}
      <input {...a} name="code" maxlength="2" autocomplete="off" class="code-input" value={draft.code} oninput={(e) => (draft.code = e.currentTarget.value.toUpperCase())} />
    {/snippet}
  </Field>
  <I18nTextInput label={t('setup.name')} name="name" bind:value={draft.name} errors={{ fr: fieldText(errors, 'name.fr'), en: fieldText(errors, 'name.en'), ar: fieldText(errors, 'name.ar') }} />
  <Field label={t('setup.services.color')} error={fieldText(errors, 'color')} help={t('setup.services.colorHelp')} dir="ltr">
    {#snippet children(a)}
      <span class="color">
        <input type="color" aria-label={t('setup.services.colorPick')} value={COLOR.test(draft.color) ? draft.color : DEFAULT_COLOR} oninput={(e) => (draft.color = e.currentTarget.value.toUpperCase())} />
        <input {...a} name="color" placeholder="#RRGGBB" maxlength="7" autocomplete="off" bind:value={draft.color} />
      </span>
    {/snippet}
  </Field>
  <Field label={t('setup.services.icon')} error={fieldText(errors, 'icon')} help={t('setup.services.iconHelp')}>
    {#snippet children(a)}<AssetPicker {...a} name="icon" kind="icon" assets={icons} bind:value={draft.icon} />{/snippet}
  </Field>
  <label class="check"><input type="checkbox" name="active" bind:checked={draft.active} /> {t('setup.services.activeLabel')}</label>
</FormDialog>

<ConfirmDialog
  bind:open={deleteOpen}
  title={t('setup.services.deleteTitle')}
  message={t('setup.services.deleteMessage')}
  affected={target ? [`${target.code} · ${localized(target.name)}`] : []}
  confirmLabel={t('common.delete')}
  danger
  irreversible
  onconfirm={confirmDelete}
  describeError={describeError}
/>

<ConfirmDialog
  bind:open={deactivateOpen}
  title={t('setup.services.waitingTitle')}
  message={t('setup.services.waitingMessage')}
  affected={target ? [`${target.code} · ${localized(target.name)}`] : []}
  confirmLabel={t('setup.services.deactivate')}
  onconfirm={confirmDeactivate}
  describeError={describeError}
/>

<style>
  .svc {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }
  .code {
    color: #fff;
    font-weight: 700;
    border-radius: var(--radius);
    padding-inline: 0.5rem;
    min-inline-size: 2.2rem;
    text-align: center;
  }
  .icon {
    inline-size: 1.6rem;
    block-size: 1.6rem;
    object-fit: contain;
  }
  .names {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-inline-size: 0;
  }
  .name {
    font-weight: 600;
  }
  .others {
    display: flex;
    gap: 0.75rem;
    font-size: 0.85rem;
  }
  .code-input {
    text-transform: uppercase;
    max-inline-size: 6rem;
  }
  .color {
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }
  .color input[type='color'] {
    inline-size: 2.6rem;
    block-size: 2.2rem;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }
</style>
