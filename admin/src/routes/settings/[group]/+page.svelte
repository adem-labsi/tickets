<script lang="ts">
  // One group of settings (US4) at one level: the bank, the selected branch, or a service in it
  // (`?scope=branch`, `?scope=service&service=<id>`). Everything comes from the definitions:
  // a new setting in settings.json shows here with no change to this page (FR-017).
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import { page } from '$app/state';
  import { api, call } from '$lib/api/client';
  import type { Asset, Service } from '$lib/api/types';
  import { session } from '$lib/auth/session.svelte';
  import { t } from '$lib/i18n/index.svelte';
  import { branchStore } from '$lib/live/branchStore.svelte';
  import { SettingsForm as FormState } from '$lib/settings/form.svelte';
  import { groupTitle } from '$lib/settings/groups';
  import { SCOPES, type Scope } from '$lib/settings/resolve';
  import ScopePicker from '$lib/settings/ScopePicker.svelte';
  import SettingsForm from '$lib/settings/SettingsForm.svelte';
  import { say } from '$lib/setup/text';
  import Button from '$lib/ui/Button.svelte';

  const form = new FormState();

  const group = $derived(page.params.group ?? '');
  const params = $derived(page.url.searchParams);
  const scope = $derived<Scope>((SCOPES as readonly string[]).includes(params.get('scope') ?? '') ? (params.get('scope') as Scope) : 'global');
  const serviceId = $derived(scope === 'service' ? params.get('service') : null);
  const branchId = $derived(session.selectedBranchId);

  const definitions = $derived(form.definitions.filter((d) => d.group === group));
  const scopes = $derived(SCOPES.filter((s) => definitions.some((d) => d.scopes.includes(s))));
  const needsAssets = $derived(definitions.some((d) => d.type === 'asset'));
  const needsServices = $derived(scopes.includes('service'));

  let services = $state<Service[]>([]);
  let assets = $state<Asset[]>([]);

  /** Target of the form; null while the level cannot be shown (no branch, no service). */
  const target = $derived.by(() => {
    if (scope === 'global') return { scope, scopeId: null, branchId };
    if (!branchId) return null;
    if (scope === 'branch') return { scope, scopeId: branchId, branchId };
    return serviceId ? { scope, scopeId: serviceId, branchId } : null;
  });

  $effect(() => {
    if (target) void form.load(target);
  });

  $effect(() => {
    if (!needsServices) return;
    call(api.GET('/services'))
      .then((r) => (services = r.items))
      .catch(() => (services = []));
  });

  $effect(() => {
    if (!needsAssets) return;
    call(api.GET('/assets'))
      .then((r) => {
        assets = r.items;
        form.context = { assets: r.items };
      })
      .catch(() => (assets = []));
  });

  // Someone else changed settings of this branch or the bank (R9).
  $effect(() => branchStore.on('settings.changed', (keys) => void form.changed(keys)));

  function pick(next: Scope, service: string | null) {
    const q = new URLSearchParams(page.url.searchParams);
    if (next === 'global') q.delete('scope');
    else q.set('scope', next);
    if (next === 'service' && service) q.set('service', service);
    else q.delete('service');
    const s = q.toString();
    void goto(`${base}/settings/${encodeURIComponent(group)}${s ? `?${s}` : ''}`, { replaceState: true, keepFocus: true, noScroll: true });
  }

  // A service level with no service chosen yet opens the first one.
  $effect(() => {
    if (scope === 'service' && !serviceId && services.length) pick('service', services.find((s) => s.active)?.id ?? services[0]?.id ?? null);
  });

  const listHref = $derived(`${base}/settings${branchId ? `?branch=${encodeURIComponent(branchId)}` : ''}`);
</script>

<p class="crumbs"><a href={listHref}>{t('nav.settings')}</a></p>
<h1>{groupTitle(group)}</h1>

{#if form.loadError}
  <p class="alert-error" role="alert">{say(form.loadError)} <Button onclick={() => target && form.load(target)}>{t('common.retry')}</Button></p>
{:else if !form.loaded}
  <p class="muted">{t('common.loading')}</p>
{:else if definitions.length === 0}
  <p class="muted" data-testid="settings-unknown-group">{t('settings.unknownGroup')}</p>
{:else}
  <ScopePicker {scope} {serviceId} {scopes} branch={session.selectedBranch} {services} disabled={form.dirty || form.saving} onchange={pick} />
  {#if !scopes.includes(scope)}
    <p class="muted" data-testid="settings-empty">{t('settings.noneAtLevel')}</p>
  {:else if target && form.scope === target.scope && form.scopeId === target.scopeId}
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
