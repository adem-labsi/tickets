<script lang="ts">
  import { localized } from '$lib/i18n/index.svelte';
  import type { SettingFieldProps } from './types';

  let { def, value, set, readonly, id, describedby, invalid }: SettingFieldProps = $props();
</script>

<select {id} name={def.key} aria-describedby={describedby} aria-invalid={invalid ? 'true' : undefined} disabled={readonly} value={value as string} onchange={(e) => set(e.currentTarget.value)}>
  {#each def.options ?? [] as o (o.value)}<option value={o.value}>{localized(o.label)}</option>{/each}
</select>
