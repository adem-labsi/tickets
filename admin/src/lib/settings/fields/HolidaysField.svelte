<script lang="ts">
  // Closed dates, each with an optional name in up to three languages.
  import { t } from '$lib/i18n/index.svelte';
  import I18nTextInput from '$lib/ui/I18nTextInput.svelte';
  import type { Holiday } from '../validate';
  import type { SettingFieldProps } from './types';

  let { def, value, set, readonly, id, errorText }: SettingFieldProps = $props();

  const list = $derived((Array.isArray(value) ? value : []) as Holiday[]);
  const update = (i: number, h: Holiday) => set(list.map((x, j) => (j === i ? h : x)));
</script>

<div class="holidays" {id} role="group" data-name={def.key}>
  {#if list.length === 0}<p class="muted">{t('settings.holidays.none')}</p>{/if}
  {#each list as h, i (i)}
    {@const at = `${def.key}.${i}`}
    {@const dateError = errorText(`${at}.date`)}
    <div class="holiday">
      <div class="row">
        <input type="date" dir="ltr" name="{at}.date" aria-label={t('settings.holidays.date')} aria-invalid={dateError ? 'true' : undefined} disabled={readonly} value={h.date} oninput={(e) => update(i, { ...h, date: e.currentTarget.value })} />
        {#if !readonly}<button type="button" class="link" onclick={() => set(list.filter((_, j) => j !== i))}>{t('settings.holidays.remove')}</button>{/if}
      </div>
      {#if dateError}<small class="error" role="alert">{dateError}</small>{/if}
      <fieldset class="bare" disabled={readonly}>
        <I18nTextInput
          label={t('settings.holidays.label')}
          name="{at}.label"
          required={false}
          bind:value={() => ({ fr: h.label?.fr ?? '', en: h.label?.en ?? '', ar: h.label?.ar ?? '' }), (v) => {
            const { label: _, ...rest } = h;
            update(i, v.fr || v.en || v.ar ? { ...rest, label: { fr: v.fr, ...(v.en && { en: v.en }), ...(v.ar && { ar: v.ar }) } } : rest);
          }}
          errors={{ fr: errorText(`${at}.label.fr`), en: errorText(`${at}.label.en`), ar: errorText(`${at}.label.ar`) }}
        />
      </fieldset>
    </div>
  {/each}
  {#if !readonly}
    <button type="button" class="link" data-testid="holiday-add" onclick={() => set([...list, { date: '' }])}>+ {t('settings.holidays.add')}</button>
  {/if}
</div>

<style>
  .holidays {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
  }
  .holiday {
    border-block-end: 1px solid var(--border);
    padding-block-end: 0.4rem;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    margin-block-end: 0.4rem;
  }
  .bare {
    border: 0;
    padding: 0;
    margin: 0;
    min-inline-size: 0;
  }
  .error {
    color: var(--danger);
  }
  .link {
    border: 0;
    background: none;
    color: var(--primary);
    cursor: pointer;
    align-self: flex-start;
  }
</style>
