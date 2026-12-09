<script lang="ts">
  import { i18n, LANGS, set_language, t, translate, is_ui_lang } from '$lib/i18n/index.svelte';
</script>

<label class="lang">
  <span class="visually-hidden">{t('shell.language')}</span>
  <select
    name="language"
    value={i18n.lang}
    onchange={(e) => {
      const v = e.currentTarget.value;
      if (is_ui_lang(v)) set_language(v);
    }}
  >
    {#each LANGS as l (l)}
      <!-- Each language is named in itself. -->
      <option value={l} lang={l}>{translate(l, `lang.${l}`)}</option>
    {/each}
  </select>
</label>

<style>
  select {
    inline-size: auto;
    padding-block: 0.25rem;
  }
</style>
