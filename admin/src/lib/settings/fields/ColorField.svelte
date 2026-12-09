<script lang="ts">
  import { t } from '$lib/i18n/index.svelte';
  import { COLOR } from '../validate';
  import type { setting_field_props } from './types';

  let { def, value, set, readonly, id, describedby, invalid }: setting_field_props = $props();
  const text = $derived(typeof value === 'string' ? value : '');
</script>

<span class="color">
  <input type="color" aria-label={t('settings.color_pick')} disabled={readonly} value={COLOR.test(text) ? text.toLowerCase() : '#000000'} oninput={(e) => set(e.currentTarget.value.toUpperCase())} />
  <input type="text" {id} name={def.key} dir="ltr" placeholder="#RRGGBB" maxlength="7" autocomplete="off" aria-describedby={describedby} aria-invalid={invalid ? 'true' : undefined} disabled={readonly} value={text} oninput={(e) => set(e.currentTarget.value)} />
</span>

<style>
  .color {
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }
  input[type='color'] {
    inline-size: 2.6rem;
    block-size: 2.2rem;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }
  input[type='text'] {
    max-inline-size: 8rem;
  }
</style>
