<script lang="ts">
  // TV screen preview (research R11): an approximation of the TV app with the layout of
  // `display.layout`, the bank's colours, logos, fonts and texts, and a sample call taken from
  // the branch's first service and counter. Follows unsaved edits.
  import { font_stack } from '$lib/branding/fonts';
  import { t } from '$lib/i18n/index.svelte';
  import { asset_url, catalog_text, color, in_lang, lang_list, sample_call, type preview_data } from './model';

  let { data }: { data: preview_data } = $props();

  const v = (k: string) => data.value(k);
  const layout = $derived(String(v('display.layout') ?? 'adsLeft'));
  const langs = $derived(lang_list(v('display.languages'), ['ar', 'fr']));
  const shown = $derived(v('display.language_mode') === 'sideBySide' ? langs.slice(0, 2) : langs.slice(0, 1));
  const call = $derived(sample_call(data.services, data.counters));
  const logo = $derived(asset_url(data.assets, v('brand.logo_mono')) ?? asset_url(data.assets, v('brand.logo')));
  const background = $derived(asset_url(data.assets, v('brand.background')));
  const ticker = $derived(shown.map((l) => in_lang(v('display.ticker_text'), l)).filter(Boolean).join('  ·  '));
  const recent = $derived(
    data.services
      .filter((s) => s.active)
      .slice(1, 4)
      .map((s, i) => ({ number: `${s.code}0${40 - i * 3}`, counter: i + 1 })),
  );
  const style = $derived(
    [
      `--p-primary:${color(v('theme.primary'), '#0B3D91')}`,
      `--p-accent:${color(v('theme.accent'), '#F2A900')}`,
      `--p-bg:${color(v('theme.background'), '#061E48')}`,
      `--p-surface:${color(v('theme.surface'), '#0E2F66')}`,
      `--p-text:${color(v('theme.text'), '#FFFFFF')}`,
      `--p-on-primary:${color(v('theme.text_on_primary'), '#FFFFFF')}`,
      `--p-on-accent:${color(v('theme.text_on_accent'), '#1A1A1A')}`,
      `--p-latin:${font_stack(data.fonts.latin)}`,
      `--p-arabic:${font_stack(data.fonts.arabic, data.fonts.latin)}`,
      background ? `--p-bg-image:url(${JSON.stringify(background)})` : '',
    ]
      .filter(Boolean)
      .join(';'),
  );
  const tx = (key: string, lang: (typeof langs)[number]) => catalog_text(data.texts, key, lang);
</script>

{#snippet words(key: string)}
  {#each shown as l (l)}<span class="w" lang={l} dir={l === 'ar' ? 'rtl' : 'ltr'}>{tx(key, l)}</span>{/each}
{/snippet}

<figure class="frame" aria-label={t('preview.tv')}>
  <div class="screen layout-{layout}" {style} data-testid="tv-preview" data-layout={layout} dir="ltr">
    <header class="bar">
      {#if logo}<img class="logo" src={logo} alt="" data-testid="tv-logo" />{/if}
      <span class="bank">
        {#each shown as l (l)}<span class="w" lang={l} dir={l === 'ar' ? 'rtl' : 'ltr'}>{in_lang(v('brand.name'), l)}</span>{/each}
      </span>
      {#if v('display.show_clock') !== false}<span class="clock">10:24</span>{/if}
    </header>
    <div class="body">
      {#if layout !== 'callsOnly'}
        <div class="ads" aria-hidden="true"><span>{t('preview.ad_area')}</span></div>
      {/if}
      <div class="calls">
        <div class="now" data-testid="tv-call">
          <div class="label">{@render words('tv.now_serving')}</div>
          <div class="num">{call.number}</div>
          <div class="where">{@render words('tv.counter')} <strong>{call.counter_number}</strong></div>
        </div>
        {#if layout !== 'adsFullscreen'}
          <div class="recent" data-testid="tv-recent">
            <div class="label">{@render words('tv.recent_calls')}</div>
            {#each recent as r (r.number)}
              <div class="row"><span>{r.number}</span><span class="arrow">→</span><span>{r.counter}</span></div>
            {/each}
          </div>
        {/if}
      </div>
    </div>
    {#if ticker}<footer class="ticker">{ticker}</footer>{/if}
  </div>
  <figcaption class="muted">{t('preview.tv')}</figcaption>
</figure>

<style>
  .frame {
    margin: 0;
  }
  .screen {
    aspect-ratio: 16 / 9;
    inline-size: 100%;
    display: flex;
    flex-direction: column;
    background: var(--p-bg) var(--p-bg-image, none) center / cover no-repeat;
    color: var(--p-text);
    font-family: var(--p-latin);
    border-radius: 4px;
    overflow: hidden;
    box-shadow: 0 0 0 6px #1b1b1b;
    font-size: clamp(7px, 1.1vw, 12px);
  }
  .w + .w {
    margin-inline-start: 0.6em;
    opacity: 0.85;
  }
  .w:lang(ar) {
    font-family: var(--p-arabic);
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 0.8em;
    padding: 0.5em 0.9em;
    background: var(--p-primary);
    color: var(--p-on-primary);
  }
  .logo {
    block-size: 2.2em;
    max-inline-size: 7em;
    object-fit: contain;
  }
  .bank {
    flex: 1;
    font-weight: 700;
    font-size: 1.2em;
  }
  .clock {
    font-variant-numeric: tabular-nums;
    font-weight: 600;
  }
  .body {
    flex: 1;
    display: flex;
    gap: 0.6em;
    padding: 0.6em;
    min-block-size: 0;
  }
  .layout-adsRight .body {
    flex-direction: row-reverse;
  }
  .layout-adsTop .body {
    flex-direction: column;
  }
  .layout-adsFullscreen .body {
    position: relative;
    padding: 0;
  }
  .ads {
    flex: 3;
    display: grid;
    place-items: center;
    background: repeating-linear-gradient(45deg, rgb(255 255 255 / 8%) 0 10px, rgb(255 255 255 / 3%) 10px 20px);
    border: 1px dashed rgb(255 255 255 / 35%);
    border-radius: 3px;
    opacity: 0.9;
  }
  .layout-adsFullscreen .ads {
    position: absolute;
    inset: 0;
    border: 0;
  }
  .calls {
    flex: 2;
    display: flex;
    flex-direction: column;
    gap: 0.6em;
    min-inline-size: 0;
  }
  .layout-adsTop .calls {
    flex-direction: row;
  }
  .layout-adsFullscreen .calls {
    position: absolute;
    inset-inline: 0;
    inset-block-end: 0;
    flex-direction: row;
  }
  .now {
    background: var(--p-primary);
    color: var(--p-on-primary);
    border-radius: 3px;
    padding: 0.6em;
    text-align: center;
    flex: 1;
  }
  .layout-adsFullscreen .now {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 1em;
    border-radius: 0;
  }
  .num {
    font-size: 3em;
    font-weight: 800;
    line-height: 1.1;
    color: var(--p-accent);
  }
  .layout-adsFullscreen .num {
    font-size: 2em;
  }
  .where {
    font-size: 1.1em;
  }
  .recent {
    background: var(--p-surface);
    border-radius: 3px;
    padding: 0.5em 0.7em;
    flex: 1;
  }
  .label {
    font-size: 0.9em;
    opacity: 0.9;
    margin-block-end: 0.3em;
  }
  .row {
    display: flex;
    justify-content: space-between;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .arrow {
    color: var(--p-accent);
  }
  .ticker {
    background: var(--p-accent);
    color: var(--p-on-accent);
    padding: 0.3em 0.9em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  figcaption {
    margin-block-start: 0.35rem;
    font-size: 0.85rem;
  }
</style>
