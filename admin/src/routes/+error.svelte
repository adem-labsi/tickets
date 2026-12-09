<script lang="ts">
  import { base } from '$app/paths';
  import { page } from '$app/state';
  import { t } from '$lib/i18n/index.svelte';
</script>

<section class="card" style:max-inline-size="36rem">
  {#if page.status === 404}
    <h1>{t('not_found.title')}</h1>
    <p>{t('not_found.body')}</p>
  {:else}
    <h1>{t('error.generic')}</h1>
  {/if}
  <a href="{base}/">{t('not_allowed.home')}</a>
</section>
