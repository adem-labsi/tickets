<script lang="ts">
  import { t } from '$lib/i18n/index.svelte';
  import type { setting_field_props } from './types';

  let { def, value, set, readonly, id, describedby, invalid }: setting_field_props = $props();
</script>

<input type="text" {id} name={def.key} dir="auto" autocomplete="off" aria-describedby={describedby} aria-invalid={invalid ? 'true' : undefined} disabled={readonly} value={typeof value === 'string' ? value : ''} oninput={(e) => set(e.currentTarget.value)} />
{#if def.variables}<small class="muted">{t('settings.variables', { list: def.variables.map((v) => `{${v}}`).join(' ') })}</small>{/if}
