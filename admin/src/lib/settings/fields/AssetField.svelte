<script lang="ts">
  // An asset of the kinds the setting accepts (and, for voice packs, in its language), or none.
  import AssetPicker from '$lib/ui/AssetPicker.svelte';
  import type { SettingFieldProps } from './types';

  let { def, value, set, readonly, id, describedby, invalid, assets }: SettingFieldProps = $props();
</script>

<AssetPicker
  {id}
  name={def.key}
  {assets}
  kinds={def.assetKinds ?? []}
  language={def.assetLanguage}
  disabled={readonly}
  aria-describedby={describedby}
  aria-invalid={invalid ? 'true' : undefined}
  value={typeof value === 'string' ? value : null}
  onchange={(v) => set(v)}
/>
