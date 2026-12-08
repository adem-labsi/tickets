<script lang="ts">
  // A text in French, English and Arabic. Empty languages fall back to French on the screens.
  import type { I18nText } from '$lib/api/types';
  import { t } from '$lib/i18n/index.svelte';
  import I18nTextInput from '$lib/ui/I18nTextInput.svelte';
  import type { SettingFieldProps } from './types';

  let { def, value, set, readonly, errorText }: SettingFieldProps = $props();

  const text = $derived((value && typeof value === 'object' ? value : { fr: '' }) as I18nText);
  const draft = $derived({ fr: text.fr ?? '', en: text.en ?? '', ar: text.ar ?? '' });
</script>

<fieldset class="bare" disabled={readonly}>
  <I18nTextInput
    label={t('settings.perLanguage')}
    name={def.key}
    required={false}
    bind:value={() => draft, (v) => set({ fr: v.fr, ...(v.en !== undefined && { en: v.en }), ...(v.ar !== undefined && { ar: v.ar }) })}
    errors={{ fr: errorText(`${def.key}.fr`), en: errorText(`${def.key}.en`), ar: errorText(`${def.key}.ar`) }}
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
