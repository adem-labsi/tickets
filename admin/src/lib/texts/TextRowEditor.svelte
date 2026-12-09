<script lang="ts">
  // One customer text (FR-026..FR-028): where it appears, its default per language, the wording
  // customers get now and the level it comes from, and one input per language for the level
  // being edited (empty = the level above applies). The count and the checks follow typing.
  // Printed-ticket texts have no Arabic; Arabic is typed right to left.
  import { t } from '$lib/i18n/index.svelte';
  import { say } from '$lib/setup/text';
  import type { texts_form } from './form.svelte';
  import { above, here, is_edited, shown, type text_row } from './rows';
  import type { lang } from './validate';

  interface props {
    row: text_row;
    form: texts_form;
    readonly: boolean;
  }
  let { row, form, readonly }: props = $props();

  const level = $derived(form.level);
  const override = $derived(here(row, level, form.edits));
  const edited = $derived(is_edited(form.edits, row.key));
  const saved_here = $derived(!!row.stored[level]);
  const ticket = $derived(row.screens.includes('ticket'));
  const id = $derived(`text-${row.key.replace(/\./g, '-')}`);
  const dir_of = (lang: lang) => (lang === 'ar' ? 'rtl' : 'ltr');
</script>

<section class="text" class:edited data-text={row.key} aria-labelledby="{id}-key">
  <div class="head">
    <code id="{id}-key" class="key">{row.key}</code>
    <span class="screens" data-testid="text-screens">
      {#each row.screens as s (s)}<span class="tag" data-screen={s}>{t(`texts.screen.${s}`)}</span>{/each}
    </span>
    {#if edited}<span class="pending" data-testid="text-edited">{t('settings.unsaved')}</span>{/if}
    {#if !readonly && (saved_here || (edited && override))}
      <button type="button" class="link" data-testid="text-reset" onclick={() => form.reset_all(row)}>{t(`settings.use_above.${level === 'branch' ? 'global' : 'default'}`)}</button>
    {/if}
    {#if !readonly && edited}
      <button type="button" class="link" data-testid="text-revert" onclick={() => form.revert(row.key)}>{t('settings.revert')}</button>
    {/if}
  </div>
  {#if ticket}<p class="muted note" data-testid="text-ticket-note">{t('texts.ticket_note')}</p>{/if}

  <table>
    <thead>
      <tr>
        <th scope="col">{t('texts.col.language')}</th>
        <th scope="col">{t('texts.col.default')}</th>
        <th scope="col">{t('texts.col.current')}</th>
        <th scope="col">{t(`texts.col.here.${level}`)}</th>
      </tr>
    </thead>
    <tbody>
      {#each row.languages as lang (lang)}
        {@const now = shown(row, level, form.edits, lang)}
        {@const value = override?.[lang] ?? ''}
        {@const path = `${row.key}.${lang}`}
        {@const error = form.errors[path]}
        {@const input_id = `${id}-${lang}`}
        <tr data-lang={lang}>
          <th scope="row">{t(`lang.${lang}`)}</th>
          <td class="default" lang={lang} dir={dir_of(lang)} data-testid="text-default">{row.default[lang]}</td>
          <td class="current">
            <span lang={lang} dir={dir_of(lang)} data-testid="text-current">{now.value}</span>
            <span class="source" data-testid="text-source" data-source={now.source}>{t(`settings.source.${now.source}`)}</span>
          </td>
          <td class="input" class:invalid={!!error}>
            <div class="line">
              <input
                id={input_id}
                name={path}
                lang={lang}
                dir={dir_of(lang)}
                {value}
                placeholder={above(row, level, lang).value}
                readonly={readonly || form.saving}
                aria-label="{row.key} · {t(`lang.${lang}`)}"
                aria-invalid={error ? 'true' : undefined}
                aria-describedby="{input_id}-count{error ? ` ${input_id}-err` : ''}"
                oninput={(e) => form.set(row, lang, e.currentTarget.value)}
              />
              {#if !readonly && value}
                <button type="button" class="link" data-testid="text-reset-lang" onclick={() => form.reset_lang(row, lang)}>{t('texts.reset_lang')}</button>
              {/if}
            </div>
            <small id="{input_id}-count" class="count" class:over={value.length > row.max_length} data-testid="text-count">
              {t('texts.count', { count: value.length, max: row.max_length })}
            </small>
            {#if error}<small id="{input_id}-err" class="error" role="alert" data-testid="text-error">{say(error)}</small>{/if}
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
</section>

<style>
  .text {
    padding-block: 0.8rem;
    border-block-end: 1px solid var(--border);
  }
  .text.edited {
    border-inline-start: 3px solid var(--primary);
    padding-inline-start: 0.6rem;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.5rem 0.75rem;
  }
  .key {
    font-weight: 600;
  }
  .screens {
    display: inline-flex;
    gap: 0.3rem;
  }
  .tag,
  .source,
  .pending {
    font-size: 0.8rem;
    border-radius: 999px;
    padding-block: 0.05rem;
    padding-inline: 0.5rem;
    background: var(--surface-2);
    border: 1px solid var(--border);
  }
  .source[data-source='default'] {
    color: var(--text-muted);
  }
  .pending {
    border-color: var(--primary);
    color: var(--primary);
  }
  .note {
    margin-block: 0.2rem 0;
    font-size: 0.85rem;
  }
  table {
    inline-size: 100%;
    border-collapse: collapse;
    margin-block-start: 0.4rem;
  }
  th,
  td {
    text-align: start;
    vertical-align: top;
    padding-block: 0.3rem;
    padding-inline: 0.4rem;
  }
  thead th {
    font-size: 0.8rem;
    font-weight: 600;
    color: var(--text-muted);
  }
  tbody th {
    font-weight: 500;
    white-space: nowrap;
    inline-size: 7rem;
  }
  .default {
    color: var(--text-muted);
    inline-size: 22%;
  }
  .current {
    inline-size: 26%;
  }
  .current .source {
    margin-inline-start: 0.4rem;
  }
  .line {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .line input {
    flex: 1;
    min-inline-size: 10rem;
  }
  .count {
    display: block;
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
  }
  .count.over,
  .error {
    color: var(--danger);
  }
  .error {
    display: block;
  }
  .invalid input {
    border-color: var(--danger);
  }
  .link {
    border: 0;
    background: none;
    padding: 0;
    color: var(--primary);
    cursor: pointer;
    text-decoration: underline;
    white-space: nowrap;
  }
</style>
