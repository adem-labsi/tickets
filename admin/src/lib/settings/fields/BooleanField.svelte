<script lang="ts">
  import { t } from '$lib/i18n/index.svelte';
  import type { setting_field_props } from './types';

  let { def, value, set, readonly, id, describedby }: setting_field_props = $props();
</script>

<label class="check">
  <input type="checkbox" {id} name={def.key} aria-describedby={describedby} disabled={readonly} checked={value === true} onchange={(e) => set(e.currentTarget.checked)} />
  {value === true ? t('settings.yes') : t('settings.no')}
</label>
