<script lang="ts">
  // An asset of the kinds the setting accepts (and, for voice packs, in its language), or none.
  import AssetPicker from '$lib/ui/AssetPicker.svelte';
  import type { setting_field_props } from './types';

  let { def, value, set, readonly, id, describedby, invalid, assets }: setting_field_props = $props();
</script>

<AssetPicker
  {id}
  name={def.key}
  {assets}
  kinds={def.asset_kinds ?? []}
  language={def.asset_language}
  disabled={readonly}
  aria-describedby={describedby}
  aria-invalid={invalid ? 'true' : undefined}
  value={typeof value === 'string' ? value : null}
  onchange={(v) => set(v)}
/>
