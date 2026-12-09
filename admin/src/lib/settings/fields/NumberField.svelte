<script lang="ts">
  // integer and number, with min/max and the unit after the input.
  import { t } from '$lib/i18n/index.svelte';
  import type { setting_field_props } from './types';

  let { def, value, set, readonly, id, describedby, invalid }: setting_field_props = $props();
  const step = $derived(def.type === 'integer' ? 1 : 'any');
</script>

<span class="number">
  <input
    type="number"
    {id}
    name={def.key}
    inputmode={def.type === 'integer' ? 'numeric' : 'decimal'}
    {step}
    min={def.min}
    max={def.max}
    dir="ltr"
    aria-describedby={describedby}
    aria-invalid={invalid ? 'true' : undefined}
    disabled={readonly}
    value={typeof value === 'number' ? value : ''}
    oninput={(e) => set(e.currentTarget.value === '' ? '' : Number(e.currentTarget.value))}
  />
  {#if def.unit}<span class="muted">{t(`settings.unit.${def.unit}`)}</span>{/if}
  {#if def.min !== undefined && def.max !== undefined}<small class="muted">{t('settings.range', { min: def.min, max: def.max })}</small>{/if}
</span>

<style>
  .number {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  input {
    max-inline-size: 8rem;
  }
</style>
