<script lang="ts">
  // Kiosk screen preview (research R11): the default template (a grid of service buttons) with
  // the bank's colours, logo, fonts and welcome text, and the branch's real services with their
  // icons and colours. Follows unsaved edits.
  import { fontStack } from '$lib/branding/fonts';
  import { t } from '$lib/i18n/index.svelte';
  import { assetUrl, catalogText, color, inLang, isLang, langList, type PreviewData } from './model';

  let { data }: { data: PreviewData } = $props();

  const v = (k: string) => data.value(k);
  const langs = $derived(langList(v('kiosk.languages'), ['ar', 'fr']));
  const lang = $derived(isLang(v('kiosk.defaultLanguage')) && langs.includes(v('kiosk.defaultLanguage') as never) ? (v('kiosk.defaultLanguage') as (typeof langs)[number]) : langs[0]!);
  const dir = $derived(lang === 'ar' ? 'rtl' : 'ltr');
  const logo = $derived(assetUrl(data.assets, v('brand.logo')) ?? assetUrl(data.assets, v('brand.logoMono')));
  const background = $derived(assetUrl(data.assets, v('brand.background')));
  const services = $derived([...data.services].filter((s) => s.active).sort((a, b) => a.sortOrder - b.sortOrder));
  const primary = $derived(color(v('theme.primary'), '#0B3D91'));
  const style = $derived(
    [
      `--p-primary:${primary}`,
      `--p-accent:${color(v('theme.accent'), '#F2A900')}`,
      `--p-bg:${color(v('theme.background'), '#061E48')}`,
      `--p-surface:${color(v('theme.surface'), '#0E2F66')}`,
      `--p-text:${color(v('theme.text'), '#FFFFFF')}`,
      `--p-on-primary:${color(v('theme.textOnPrimary'), '#FFFFFF')}`,
      `--p-font:${lang === 'ar' ? fontStack(data.fonts.arabic, data.fonts.latin) : fontStack(data.fonts.latin)}`,
      background ? `--p-bg-image:url(${JSON.stringify(background)})` : '',
    ]
      .filter(Boolean)
      .join(';'),
  );
</script>

<figure class="frame" aria-label={t('preview.kiosk')}>
  <div class="screen" {style} {dir} lang={lang} data-testid="kiosk-preview">
    <header class="bar" data-testid="kiosk-header">
      {#if logo}<img class="logo" src={logo} alt="" data-testid="kiosk-logo" />{/if}
      <span class="bank">{inLang(v('brand.name'), lang)}</span>
    </header>
    <p class="welcome">{inLang(v('kiosk.welcomeText'), lang)}</p>
    <p class="choose">{catalogText(data.texts, 'kiosk.chooseService', lang)}</p>
    <div class="grid">
      {#each services as s (s.id)}
        {@const icon = assetUrl(data.assets, s.icon)}
        <div class="svc" style:background={s.color ?? primary} data-service={s.id}>
          {#if icon}<img src={icon} alt="" class="icon" />{/if}
          <span class="name">{inLang(s.name, lang)}</span>
          {#if v('kiosk.showWaitingCount') !== false}<span class="count">{catalogText(data.texts, 'kiosk.peopleWaiting', lang, { count: 4 })}</span>{/if}
        </div>
      {/each}
    </div>
    {#if langs.length > 1}
      <footer class="langs">
        {#each langs as l (l)}<span class:on={l === lang}>{t(`lang.${l}`)}</span>{/each}
      </footer>
    {/if}
  </div>
  <figcaption class="muted">{t('preview.kiosk')}</figcaption>
</figure>

<style>
  .frame {
    margin: 0;
  }
  .screen {
    aspect-ratio: 4 / 3;
    inline-size: 100%;
    display: flex;
    flex-direction: column;
    background: var(--p-bg) var(--p-bg-image, none) center / cover no-repeat;
    color: var(--p-text);
    font-family: var(--p-font);
    border-radius: 4px;
    overflow: hidden;
    box-shadow: 0 0 0 6px #2a2a2a;
    font-size: clamp(7px, 0.9vw, 11px);
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 0.8em;
    padding: 0.6em 1em;
    background: var(--p-primary);
    color: var(--p-on-primary);
  }
  .logo {
    block-size: 2.4em;
    max-inline-size: 8em;
    object-fit: contain;
  }
  .bank {
    font-weight: 700;
    font-size: 1.2em;
  }
  .welcome {
    margin: 0.6em 1em 0;
    font-size: 1.5em;
    font-weight: 700;
  }
  .choose {
    margin: 0.2em 1em 0.6em;
    opacity: 0.85;
  }
  .grid {
    flex: 1;
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    grid-auto-rows: 1fr;
    gap: 0.6em;
    padding: 0 1em 0.8em;
    min-block-size: 0;
  }
  .svc {
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    gap: 0.25em;
    border-radius: 6px;
    color: var(--p-on-primary);
    padding: 0.4em;
    text-align: center;
  }
  .icon {
    block-size: 2em;
    inline-size: 2em;
    object-fit: contain;
  }
  .name {
    font-weight: 700;
    font-size: 1.15em;
  }
  .count {
    font-size: 0.85em;
    opacity: 0.9;
  }
  .langs {
    display: flex;
    justify-content: center;
    gap: 1em;
    padding: 0.4em;
    background: var(--p-surface);
  }
  .langs .on {
    color: var(--p-accent);
    font-weight: 700;
  }
  figcaption {
    margin-block-start: 0.35rem;
    font-size: 0.85rem;
  }
</style>
