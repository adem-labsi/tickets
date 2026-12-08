<script lang="ts">
  // Opening hours: one row per weekday ("0" = Sunday, as in the contract), up to four ranges a
  // day (a lunch break), no range = closed. Day names come from the browser in the UI language.
  import { i18n, t } from '$lib/i18n/index.svelte';
  import { locale } from '$lib/time/format';
  import { DAYS, MAX_RANGES_PER_DAY, type TimeRange, type WeeklyHours } from '../validate';
  import type { SettingFieldProps } from './types';

  let { def, value, set, readonly, id, errorText }: SettingFieldProps = $props();

  const hours = $derived((value && typeof value === 'object' ? value : {}) as WeeklyHours);
  /** 2023-01-01 was a Sunday. */
  const dayName = (day: string) => new Intl.DateTimeFormat(locale(i18n.lang), { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1 + Number(day))));
  const rangesOf = (day: string): TimeRange[] => (Array.isArray(hours[day]) ? hours[day] : []);

  function update(day: string, ranges: TimeRange[]) {
    const next: WeeklyHours = {};
    for (const d of DAYS) next[d] = d === day ? ranges : rangesOf(d);
    set(next);
  }
  const lastEnd = (day: string) => rangesOf(day).at(-1)?.to;
</script>

<div class="week" {id} role="group" data-name={def.key}>
  {#each DAYS as day (day)}
    {@const ranges = rangesOf(day)}
    {@const dayError = errorText(`${def.key}.${day}`)}
    <div class="day" data-day={day}>
      <span class="name">{dayName(day)}</span>
      <div class="ranges">
        {#if ranges.length === 0}<span class="muted">{t('settings.hours.closed')}</span>{/if}
        {#each ranges as r, i (i)}
          {@const at = `${def.key}.${day}.${i}`}
          {@const error = errorText(at) ?? errorText(`${at}.from`) ?? errorText(`${at}.to`)}
          <div class="range" class:invalid={!!error}>
            <input type="time" dir="ltr" name="{at}.from" aria-label={t('settings.hours.from', { day: dayName(day) })} aria-invalid={error ? 'true' : undefined} disabled={readonly} value={r.from} oninput={(e) => update(day, ranges.map((x, j) => (j === i ? { ...x, from: e.currentTarget.value } : x)))} />
            <span aria-hidden="true">–</span>
            <input type="time" dir="ltr" name="{at}.to" aria-label={t('settings.hours.to', { day: dayName(day) })} aria-invalid={error ? 'true' : undefined} disabled={readonly} value={r.to} oninput={(e) => update(day, ranges.map((x, j) => (j === i ? { ...x, to: e.currentTarget.value } : x)))} />
            {#if !readonly}
              <button type="button" class="link" aria-label={t('settings.hours.removeRange', { day: dayName(day) })} onclick={() => update(day, ranges.filter((_, j) => j !== i))}>✕</button>
            {/if}
            {#if error}<small class="error" role="alert" data-path={at}>{error}</small>{/if}
          </div>
        {/each}
        {#if !readonly && ranges.length < MAX_RANGES_PER_DAY}
          <button type="button" class="link add" data-testid="hours-add" onclick={() => update(day, [...ranges, { from: lastEnd(day) ?? '08:00', to: '17:00' }])}>+ {t('settings.hours.addRange')}</button>
        {/if}
        {#if dayError}<small class="error" role="alert">{dayError}</small>{/if}
      </div>
    </div>
  {/each}
</div>

<style>
  .week {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }
  .day {
    display: grid;
    grid-template-columns: 8rem 1fr;
    align-items: start;
    gap: 0.6rem;
  }
  .name {
    padding-block-start: 0.35rem;
  }
  .ranges {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 0.9rem;
  }
  .range {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem;
  }
  .range input {
    max-inline-size: 7.5rem;
  }
  .error {
    flex-basis: 100%;
    color: var(--danger);
  }
  .link {
    border: 0;
    background: none;
    color: var(--primary);
    cursor: pointer;
  }
</style>
