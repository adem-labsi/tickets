<script lang="ts">
  import type { SettingFieldProps } from './types';

  let { def, value, set, readonly, id, describedby, invalid }: SettingFieldProps = $props();
</script>

<input type="time" {id} name={def.key} dir="ltr" aria-describedby={describedby} aria-invalid={invalid ? 'true' : undefined} disabled={readonly} value={typeof value === 'string' ? value : ''} oninput={(e) => set(e.currentTarget.value)} />

<style>
  input {
    max-inline-size: 8rem;
  }
</style>
