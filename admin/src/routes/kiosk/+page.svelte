<script lang="ts">
  // The kiosk (US7, FR-029): layout, languages and their order, welcome message and screen,
  // waiting information on the buttons; with a preview of the services screen or the welcome
  // screen, drawn with the branch's real services.
  import { t } from '$lib/i18n/index.svelte';
  import KioskPreview from '$lib/preview/KioskPreview.svelte';
  import PreviewedSettings from '$lib/preview/PreviewedSettings.svelte';

  let screen = $state<'services' | 'welcome'>('services');
</script>

<h1>{t('nav.kiosk')}</h1>
<PreviewedSettings path="/kiosk" groups={['kiosk']} intro={t('kiosk.intro')}>
  {#snippet previews(data)}
    <fieldset class="screens" data-testid="kiosk-screen-picker">
      <legend class="muted">{t('kiosk.screen.legend')}</legend>
      <label><input type="radio" name="kiosk-screen" value="services" bind:group={screen} /> {t('kiosk.screen.services')}</label>
      <label><input type="radio" name="kiosk-screen" value="welcome" bind:group={screen} /> {t('kiosk.screen.welcome')}</label>
    </fieldset>
    <KioskPreview {data} {screen} />
  {/snippet}
</PreviewedSettings>

<style>
  .screens {
    border: 0;
    padding: 0;
    margin: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 1rem;
  }
  .screens legend {
    padding: 0;
    margin-block-end: 0.25rem;
    font-size: 0.85rem;
  }
</style>
