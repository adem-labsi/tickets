<script lang="ts">
  import type { setting_field_props } from './types';

  let { def, value, set, readonly, id, describedby, invalid }: setting_field_props = $props();
</script>

<input type="time" {id} name={def.key} dir="ltr" aria-describedby={describedby} aria-invalid={invalid ? 'true' : undefined} disabled={readonly} value={typeof value === 'string' ? value : ''} oninput={(e) => set(e.currentTarget.value)} />

<style>
  input {
    max-inline-size: 8rem;
  }
</style>
