<script lang="ts">
  // A text in French, English and Arabic. Empty languages fall back to French on the screens.
  import type { i18n_text } from '$lib/api/types';
  import { t } from '$lib/i18n/index.svelte';
  import I18nTextInput from '$lib/ui/I18nTextInput.svelte';
  import type { setting_field_props } from './types';

  let { def, value, set, readonly, error_text }: setting_field_props = $props();

  const text = $derived((value && typeof value === 'object' ? value : { fr: '' }) as i18n_text);
  const draft = $derived({ fr: text.fr ?? '', en: text.en ?? '', ar: text.ar ?? '' });
</script>

<fieldset class="bare" disabled={readonly}>
  <I18nTextInput
    label={t('settings.per_language')}
    name={def.key}
    required={false}
    bind:value={() => draft, (v) => set({ fr: v.fr, ...(v.en !== undefined && { en: v.en }), ...(v.ar !== undefined && { ar: v.ar }) })}
    errors={{ fr: error_text(`${def.key}.fr`), en: error_text(`${def.key}.en`), ar: error_text(`${def.key}.ar`) }}
    help={def.variables ? t('settings.variables', { list: def.variables.map((v) => `{${v}}`).join(' ') }) : undefined}
  />
</fieldset>

<style>
  .bare {
    border: 0;
    padding: 0;
    margin: 0;
    min-inline-size: 0;
  }
</style>
