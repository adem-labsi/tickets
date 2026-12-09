<script lang="ts">
  import { t } from '$lib/i18n/index.svelte';
  import type { SettingFieldProps } from './types';

  let { def, value, set, readonly, id, describedby }: SettingFieldProps = $props();
</script>

<label class="check">
  <input type="checkbox" {id} name={def.key} aria-describedby={describedby} disabled={readonly} checked={value === true} onchange={(e) => set(e.currentTarget.checked)} />
  {value === true ? t('settings.yes') : t('settings.no')}
</label>
