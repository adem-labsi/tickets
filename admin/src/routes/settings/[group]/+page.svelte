<script lang="ts">
  // One group of settings (US4) at one level: the bank, the selected branch, or a service in it
  // (`?scope=branch`, `?scope=service&service=<id>`). Everything comes from the definitions:
  // a new setting in settings.json shows here with no change to this page (FR-017).
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import { page } from '$app/state';
  import { api, call } from '$lib/api/client';
  import type { asset, service } from '$lib/api/types';
  import { id_of, session } from '$lib/auth/session.svelte';
  import { t } from '$lib/i18n/index.svelte';
  import { branch_store } from '$lib/live/branch_store.svelte';
  import { settings_form as form_state } from '$lib/settings/form.svelte';
  import { group_title } from '$lib/settings/groups';
  import { SCOPES, type scope_t } from '$lib/settings/resolve';
  import ScopePicker from '$lib/settings/ScopePicker.svelte';
  import SettingsForm from '$lib/settings/SettingsForm.svelte';
  import { say } from '$lib/setup/text';
  import Button from '$lib/ui/Button.svelte';

  const form = new form_state();

  const group = $derived(page.params.group ?? '');
  const params = $derived(page.url.searchParams);
  const scope = $derived<scope_t>((SCOPES as readonly string[]).includes(params.get('scope') ?? '') ? (params.get('scope') as scope_t) : 'global');
  const service_id = $derived(scope === 'service' ? id_of(params.get('service')) : null);
  const branch_id = $derived(session.selected_branch_id);

  const definitions = $derived(form.definitions.filter((d) => d.group === group));
  const scopes = $derived(SCOPES.filter((s) => definitions.some((d) => d.scopes.includes(s))));
  const needs_assets = $derived(definitions.some((d) => d.type === 'asset'));
  const needs_services = $derived(scopes.includes('service'));

  let services = $state<service[]>([]);
  let assets = $state<asset[]>([]);

  /** Target of the form; null while the level cannot be shown (no branch, no service). */
  const target = $derived.by(() => {
    if (scope === 'global') return { scope, scope_id: null, branch_id };
    if (!branch_id) return null;
    if (scope === 'branch') return { scope, scope_id: branch_id, branch_id };
    return service_id ? { scope, scope_id: service_id, branch_id } : null;
  });

  $effect(() => {
    if (target) void form.load(target);
  });

  $effect(() => {
    if (!needs_services) return;
    call(api.GET('/services'))
      .then((r) => (services = r.items))
      .catch(() => (services = []));
  });

  $effect(() => {
    if (!needs_assets) return;
    call(api.GET('/assets'))
      .then((r) => {
        assets = r.items;
        form.context = { assets: r.items };
      })
      .catch(() => (assets = []));
  });

  // Someone else changed settings of this branch or the bank (R9).
  $effect(() => branch_store.on('settings', () => void form.changed()));

  function pick(next: scope_t, service: number | null) {
    const q = new URLSearchParams(page.url.searchParams);
    if (next === 'global') q.delete('scope');
    else q.set('scope', next);
    if (next === 'service' && service !== null) q.set('service', String(service));
    else q.delete('service');
    const s = q.toString();
    void goto(`${base}/settings/${encodeURIComponent(group)}${s ? `?${s}` : ''}`, { replaceState: true, keepFocus: true, noScroll: true });
  }

  // A service level with no service chosen yet opens the first one.
  $effect(() => {
    if (scope === 'service' && !service_id && services.length) pick('service', services.find((s) => s.active)?.id ?? services[0]?.id ?? null);
  });

  const list_href = $derived(`${base}/settings${branch_id ? `?branch=${encodeURIComponent(branch_id)}` : ''}`);
</script>

<p class="crumbs"><a href={list_href}>{t('nav.settings')}</a></p>
<h1>{group_title(group)}</h1>

{#if form.load_error}
  <p class="alert-error" role="alert">{say(form.load_error)} <Button onclick={() => target && form.load(target)}>{t('common.retry')}</Button></p>
{:else if !form.loaded}
  <p class="muted">{t('common.loading')}</p>
{:else if definitions.length === 0}
  <p class="muted" data-testid="settings-unknown-group">{t('settings.unknown_group')}</p>
{:else}
  <ScopePicker {scope} {service_id} {scopes} branch={session.selected_branch} {services} disabled={form.dirty || form.saving} onchange={pick} />
  {#if !scopes.includes(scope)}
    <p class="muted" data-testid="settings-empty">{t('settings.none_at_level')}</p>
  {:else if target && form.scope === target.scope && form.scope_id === target.scope_id}
    <SettingsForm {form} {definitions} {assets} />
  {:else}
    <p class="muted">{t('common.loading')}</p>
  {/if}
{/if}

<style>
  .crumbs {
    margin-block: 0 0.25rem;
  }
</style>
