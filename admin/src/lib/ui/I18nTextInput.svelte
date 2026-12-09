<script lang="ts">
  // One text in French, English and Arabic (FR-004). French is the one the others fall back
  // to; Arabic is typed right to left.
  import type { i18n_draft } from '$lib/setup/validate';
  import { t } from '$lib/i18n/index.svelte';

  type lang = 'fr' | 'en' | 'ar';
  const LANGS: lang[] = ['fr', 'en', 'ar'];

  interface props {
    label: string;
    value: i18n_draft;
    /** Input names are `<name>.fr`, `<name>.en`, `<name>.ar`, as the server's error paths. */
    name: string;
    errors?: Partial<Record<lang, string | undefined>>;
    /** French required (most names); otherwise the whole text is optional. */
    required?: boolean;
    help?: string;
    maxlength?: number;
  }
  let { label, value = $bindable(), name, errors = {}, required = true, help, maxlength }: props = $props();
  const uid = `i18n-${Math.random().toString(36).slice(2, 9)}`;
</script>

<fieldset class="i18n">
  <legend>{label}{#if required}<span aria-hidden="true"> *</span>{/if}</legend>
  {#if help}<small class="muted">{help}</small>{/if}
  {#each LANGS as lang (lang)}
    {@const id = `${uid}-${lang}`}
    {@const error = errors[lang]}
    <div class="row" class:invalid={!!error}>
      <label for={id}>{t(`lang.${lang}`)}{#if lang === 'fr' && required}<span aria-hidden="true"> *</span>{/if}</label>
      <input
        {id}
        name="{name}.{lang}"
        lang={lang}
        dir={lang === 'ar' ? 'rtl' : 'ltr'}
        {maxlength}
        required={lang === 'fr' && required}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error ? `${id}-err` : undefined}
        value={value[lang] ?? ''}
        oninput={(e) => (value = { ...value, [lang]: e.currentTarget.value })}
      />
      {#if error}<small id="{id}-err" class="error" role="alert">{error}</small>{/if}
    </div>
  {/each}
</fieldset>

<style>
  .i18n {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding-block: 0.5rem 0.75rem;
    padding-inline: 0.75rem;
    margin-block: 0 0.85rem;
    margin-inline: 0;
  }
  legend {
    font-weight: 600;
    padding-inline: 0.25rem;
  }
  .row {
    display: grid;
    grid-template-columns: 6rem 1fr;
    align-items: center;
    gap: 0.2rem 0.6rem;
    margin-block-start: 0.4rem;
  }
  .row label {
    color: var(--text-muted);
  }
  .error {
    grid-column: 2;
    color: var(--danger);
  }
</style>
