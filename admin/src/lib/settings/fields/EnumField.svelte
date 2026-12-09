<script lang="ts">
  import { localized } from '$lib/i18n/index.svelte';
  import type { setting_field_props } from './types';

  let { def, value, set, readonly, id, describedby, invalid }: setting_field_props = $props();
</script>

<select {id} name={def.key} aria-describedby={describedby} aria-invalid={invalid ? 'true' : undefined} disabled={readonly} value={value as string} onchange={(e) => set(e.currentTarget.value)}>
  {#each def.options ?? [] as o (o.value)}<option value={o.value}>{localized(o.label)}</option>{/each}
</select>
