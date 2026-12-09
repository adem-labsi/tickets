<script lang="ts">
  // Services (US3, T049): bank-wide, listed in kiosk order. Drag (or ↑/↓) to reorder; only
  // the services whose position changed are patched. A service with waiting customers cannot
  // be deleted: the page offers to deactivate it instead (US3 AS3).
  import { api, call } from '$lib/api/client';
  import { api_error } from '$lib/api/errors';
  import { field_errors } from '$lib/api/field_errors';
  import type { asset, service } from '$lib/api/types';
  import { i18n, localized, t } from '$lib/i18n/index.svelte';
  import { branch_store } from '$lib/live/branch_store.svelte';
  import { by_sort_order, sort_order_patches } from '$lib/setup/reorder';
  import { describe_error, field_text, say } from '$lib/setup/text';
  import { clean_i18n, COLOR, has_errors, validate_service, type field_errors_t, type service_draft } from '$lib/setup/validate';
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

  let services = $state<service[]>([]);
  let icons = $state<asset[]>([]);
  let loaded = $state(false);
  let load_error = $state('');
  let saving = $state(false);

  async function load() {
    try {
      const [s, a] = await Promise.all([call(api.GET('/services')), call(api.GET('/assets', { params: { query: { kind: 'icon' } } }))]);
      services = by_sort_order(s.items);
      icons = a.items;
      load_error = '';
    } catch (e) {
      load_error = describe_error(e);
    }
    loaded = true;
  }
  $effect(() => {
    void load();
  });

  /** The live view of this browser reads the new structure now (devices get it on their next snapshot). */
  const changed = () => branch_store.resync();

  // Reorder.
  async function reorder(next: service[]) {
    const patches = sort_order_patches(next);
    if (!patches.length) return;
    services = next;
    saving = true;
    try {
      await Promise.all(patches.map((p) => call(api.PATCH('/services/{service_id}', { params: { path: { service_id: p.id } }, body: { sort_order: p.sort_order } }))));
      toasts.push('success', t('setup.services.order_saved'));
      changed();
    } catch (e) {
      toasts.push('error', describe_error(e));
    } finally {
      saving = false;
      await load();
    }
  }

  // Create / edit.
  let open = $state(false);
  let editing = $state<service | null>(null);
  let draft = $state<service_draft>({ code: '', name: { fr: '' }, color: '', icon: null, active: true });
  let errors = $state<field_errors_t>({});
  let form_error = $state('');

  function open_form(s: service | null) {
    editing = s;
    draft = s
      ? { code: s.code, name: { fr: s.name.fr, en: s.name.en ?? '', ar: s.name.ar ?? '' }, color: s.color ?? '', icon: s.icon ?? null, active: s.active }
      : { code: '', name: { fr: '', en: '', ar: '' }, color: '', icon: null, active: true };
    errors = {};
    form_error = '';
    open = true;
  }

  async function save(): Promise<boolean> {
    errors = validate_service(draft, { services, self_id: editing?.id, assets: icons });
    form_error = '';
    if (has_errors(errors)) return false;
    const body = { code: draft.code, name: clean_i18n(draft.name)!, color: draft.color || null, icon: draft.icon, active: draft.active };
    try {
      if (editing) await call(api.PATCH('/services/{service_id}', { params: { path: { service_id: editing.id } }, body }));
      else await call(api.POST('/services', { body }));
    } catch (e) {
      const r = field_errors(e);
      errors = r.fields;
      form_error = say(r.form);
      return false;
    }
    toasts.push('success', t(editing ? 'setup.saved' : 'setup.created', { name: body.name.fr }));
    changed();
    await load();
    return true;
  }

  // Delete, or deactivate when customers are waiting.
  let target = $state<service | null>(null);
  let delete_open = $state(false);
  let deactivate_open = $state(false);

  function ask_delete(s: service) {
    target = s;
    delete_open = true;
  }
  async function confirm_delete() {
    const s = target!;
    try {
      await call(api.DELETE('/services/{service_id}', { params: { path: { service_id: s.id } } }));
    } catch (e) {
      if (e instanceof api_error && e.code === 'service_has_waiting_tickets') {
        deactivate_open = true;
        return;
      }
      throw e;
    }
    toasts.push('success', t('setup.deleted', { name: localized(s.name) }));
    changed();
    await load();
  }
  async function confirm_deactivate() {
    const s = target!;
    await call(api.PATCH('/services/{service_id}', { params: { path: { service_id: s.id } }, body: { active: false } }));
    toasts.push('success', t('setup.services.deactivated', { name: localized(s.name) }));
    changed();
    await load();
  }
</script>

{#snippet service_item(s: service)}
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
    <Button variant="ghost" data-testid="edit" aria-label={t('setup.edit_named', { name: localized(s.name) })} onclick={() => open_form(s)}>{t('common.edit')}</Button>
    <Button variant="ghost" data-testid="delete" aria-label={t('setup.delete_named', { name: localized(s.name) })} onclick={() => ask_delete(s)}>{t('common.delete')}</Button>
  </div>
{/snippet}

<div class="page-bar">
  <p class="muted">{t('setup.services.intro')}</p>
  <Button variant="primary" data-testid="setup-new" onclick={() => open_form(null)}>{t('setup.services.new')}</Button>
</div>

{#if load_error}
  <p class="alert-error" role="alert">{load_error} <Button onclick={load}>{t('common.retry')}</Button></p>
{:else if !loaded}
  <p class="muted">{t('common.loading')}</p>
{:else if services.length === 0}
  <p class="muted">{t('setup.services.none')}</p>
{:else}
  <SortableList items={services} key={(s) => s.id} name={(s) => localized(s.name)} item={service_item} onreorder={reorder} disabled={saving} label={t('setup.services.order')} />
{/if}

<FormDialog bind:open title={editing ? t('setup.services.edit') : t('setup.services.new')} onsubmit={save} {form_error} testid="service-form">
  <Field label={t('setup.services.code')} required error={field_text(errors, 'code')} help={t('setup.services.code_help')} dir="ltr">
    {#snippet children(a)}
      <input {...a} name="code" maxlength="2" autocomplete="off" class="code-input" value={draft.code} oninput={(e) => (draft.code = e.currentTarget.value.toUpperCase())} />
    {/snippet}
  </Field>
  <I18nTextInput label={t('setup.name')} name="name" bind:value={draft.name} errors={{ fr: field_text(errors, 'name.fr'), en: field_text(errors, 'name.en'), ar: field_text(errors, 'name.ar') }} />
  <Field label={t('setup.services.color')} error={field_text(errors, 'color')} help={t('setup.services.color_help')} dir="ltr">
    {#snippet children(a)}
      <span class="color">
        <input type="color" aria-label={t('setup.services.color_pick')} value={COLOR.test(draft.color) ? draft.color : DEFAULT_COLOR} oninput={(e) => (draft.color = e.currentTarget.value.toUpperCase())} />
        <input {...a} name="color" placeholder="#RRGGBB" maxlength="7" autocomplete="off" bind:value={draft.color} />
      </span>
    {/snippet}
  </Field>
  <Field label={t('setup.services.icon')} error={field_text(errors, 'icon')} help={t('setup.services.icon_help')}>
    {#snippet children(a)}<AssetPicker {...a} name="icon" kind="icon" assets={icons} bind:value={draft.icon} />{/snippet}
  </Field>
  <label class="check"><input type="checkbox" name="active" bind:checked={draft.active} /> {t('setup.services.active_label')}</label>
</FormDialog>

<ConfirmDialog
  bind:open={delete_open}
  title={t('setup.services.delete_title')}
  message={t('setup.services.delete_message')}
  affected={target ? [`${target.code} · ${localized(target.name)}`] : []}
  confirm_label={t('common.delete')}
  danger
  irreversible
  onconfirm={confirm_delete}
  describe_error={describe_error}
/>

<ConfirmDialog
  bind:open={deactivate_open}
  title={t('setup.services.waiting_title')}
  message={t('setup.services.waiting_message')}
  affected={target ? [`${target.code} · ${localized(target.name)}`] : []}
  confirm_label={t('setup.services.deactivate')}
  onconfirm={confirm_deactivate}
  describe_error={describe_error}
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
