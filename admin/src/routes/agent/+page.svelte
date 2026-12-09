<script lang="ts">
  // Agents use the counter application, not this dashboard (US1 AS5).
  import { sign_out } from '$lib/auth/session.svelte';
  import { t } from '$lib/i18n/index.svelte';
  import Button from '$lib/ui/Button.svelte';
  import LanguageSwitch from '$lib/ui/LanguageSwitch.svelte';
</script>

<div class="page">
  <section class="card" data-testid="agent-page">
    <div class="lang"><LanguageSwitch /></div>
    <h1>{t('agent.title')}</h1>
    <p>{t('agent.body')}</p>
    <p><a href="/guichet/" data-sveltekit-reload>{t('agent.open')}</a></p>
    <Button onclick={() => sign_out()}>{t('shell.sign_out')}</Button>
  </section>
</div>

<style>
  .page {
    min-block-size: 100vh;
    display: grid;
    place-items: center;
  }
  section {
    max-inline-size: 34rem;
    padding: 1.5rem;
  }
  .lang {
    display: flex;
    justify-content: flex-end;
  }
</style>
