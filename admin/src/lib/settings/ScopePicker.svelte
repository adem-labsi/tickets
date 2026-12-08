<script lang="ts">
  // Which level the form edits (research R8): the whole bank, the selected branch, or one
  // service in it. Only the levels the page's settings have, and only with a branch to show.
  import type { Branch, Service } from '$lib/api/types';
  import { localized, t } from '$lib/i18n/index.svelte';
  import type { Scope } from './resolve';

  interface Props {
    scope: Scope;
    serviceId: string | null;
    /** Levels the page's settings can be set at. */
    scopes: readonly Scope[];
    branch: Branch | null;
    services: Service[];
    disabled?: boolean;
    onchange: (scope: Scope, serviceId: string | null) => void;
  }
  let { scope, serviceId, scopes, branch, services, disabled = false, onchange }: Props = $props();

  const name = `scope-${Math.random().toString(36).slice(2, 9)}`;
  const active = $derived(services.filter((s) => s.active || s.id === serviceId));
</script>

<fieldset class="scope" {disabled} data-testid="scope-picker">
  <legend>{t('settings.scope.legend')}</legend>
  {#if scopes.includes('global')}
    <label class="opt"><input type="radio" {name} value="global" checked={scope === 'global'} onchange={() => onchange('global', null)} /> {t('settings.scope.global')}</label>
  {/if}
  {#if scopes.includes('branch') && branch}
    <label class="opt">
      <input type="radio" {name} value="branch" checked={scope === 'branch'} onchange={() => onchange('branch', null)} />
      {t('settings.scope.branch')} : <bdi>{localized(branch.name)}</bdi>
    </label>
  {/if}
  {#if scopes.includes('service') && branch && active.length}
    <span class="opt">
      <label><input type="radio" {name} value="service" checked={scope === 'service'} onchange={() => onchange('service', serviceId ?? active[0]?.id ?? null)} /> {t('settings.scope.service')}</label>
      <select name="scope-service" aria-label={t('settings.scope.service')} value={serviceId ?? ''} onchange={(e) => onchange('service', e.currentTarget.value)}>
        {#if !serviceId}<option value="" disabled>{t('settings.scope.pickService')}</option>{/if}
        {#each active as s (s.id)}<option value={s.id}>{s.code} · {localized(s.name)}</option>{/each}
      </select>
    </span>
  {/if}
  {#if disabled}<small class="muted">{t('settings.scope.saveFirst')}</small>{/if}
</fieldset>

<style>
  .scope {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1.25rem;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding-block: 0.5rem 0.7rem;
    padding-inline: 0.8rem;
    margin-block: 0 1rem;
    background: var(--surface);
  }
  legend {
    font-weight: 600;
    padding-inline: 0.25rem;
  }
  .opt,
  .opt label {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
  }
  small {
    flex-basis: 100%;
  }
</style>
