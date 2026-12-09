<script lang="ts">
  // Which level the form edits (research R8): the whole bank, the selected branch, or one
  // service in it. Only the levels the page's settings have, and only with a branch to show.
  import type { branch_t, service } from '$lib/api/types';
  import { localized, t } from '$lib/i18n/index.svelte';
  import type { scope_t } from './resolve';

  interface props {
    scope: scope_t;
    service_id: number | null;
    /** Levels the page's settings can be set at. */
    scopes: readonly scope_t[];
    branch: branch_t | null;
    services: service[];
    disabled?: boolean;
    onchange: (scope: scope_t, service_id: number | null) => void;
  }
  let { scope, service_id, scopes, branch, services, disabled = false, onchange }: props = $props();

  const name = `scope-${Math.random().toString(36).slice(2, 9)}`;
  const active = $derived(services.filter((s) => s.active || s.id === service_id));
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
      <label><input type="radio" {name} value="service" checked={scope === 'service'} onchange={() => onchange('service', service_id ?? active[0]?.id ?? null)} /> {t('settings.scope.service')}</label>
      <select name="scope-service" aria-label={t('settings.scope.service')} value={service_id ?? ''} onchange={(e) => onchange('service', Number(e.currentTarget.value))}>
        {#if !service_id}<option value="" disabled>{t('settings.scope.pick_service')}</option>{/if}
        {#each active as s (s.id)}<option value={s.id}>{s.code} · {localized(s.name)}</option>{/each}
      </select>
    </span>
  {/if}
  {#if disabled}<small class="muted">{t('settings.scope.save_first')}</small>{/if}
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
