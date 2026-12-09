<script lang="ts">
  // Printed ticket preview (research R11, US7): the blocks of `ticket.fields` in order, on paper
  // of `ticket.paper_width_mm` drawn at its real size (mm × 96 / 25.4 px), in black on white like a
  // thermal printer, in French and/or English only (tickets are never Arabic). The QR block
  // shows a placeholder code and what it would hold for the sample ticket.
  import { font_stack } from '$lib/branding/fonts';
  import { t } from '$lib/i18n/index.svelte';
  import { asset_url, catalog_text, in_lang, paper_mm, paper_px, sample_call, type preview_data } from './model';
  import { fill_tokens, preview_languages, QR_SAMPLE } from './ticket';

  let { data }: { data: preview_data } = $props();

  const v = (k: string) => data.value(k);
  const mm = $derived(paper_mm(v('ticket.paper_width_mm')));
  const width = $derived(paper_px(mm));
  const langs = $derived(preview_languages(v('ticket.languages')));
  const fields = $derived(Array.isArray(v('ticket.fields')) ? (v('ticket.fields') as string[]) : []);
  const logo = $derived(asset_url(data.assets, v('ticket.logo')));
  const call = $derived(sample_call(data.services, data.counters));
  const qr_text = $derived(
    fill_tokens(typeof v('ticket.qr_content') === 'string' ? (v('ticket.qr_content') as string) : '', {
      ...QR_SAMPLE,
      number: call.number,
      ...(call.service && { serviceCode: call.service.code }),
      ...(data.branch_code && { branchCode: data.branch_code }),
    }),
  );
  const now = new Date();
  const date = now.toLocaleDateString('fr-FR');
  const time = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const tx = (key: string, lang: (typeof langs)[number], params: Record<string, string | number> = {}) => catalog_text(data.texts, key, lang, params);
  // A fixed pattern that reads as a QR code.
  const qr = Array.from({ length: 21 * 21 }, (_, i) => {
    const x = i % 21;
    const y = Math.floor(i / 21);
    const finder = (a: number, b: number) => a >= 0 && a < 7 && b >= 0 && b < 7 && (a % 6 === 0 || b % 6 === 0 || (a > 1 && a < 5 && b > 1 && b < 5));
    if (finder(x, y) || finder(x - 14, y) || finder(x, y - 14)) return true;
    if ((x < 8 && y < 8) || (x > 12 && y < 8) || (x < 8 && y > 12)) return false;
    return ((x * 7 + y * 13 + x * y) % 5) < 2;
  });
</script>

{#snippet lines(get: (l: (typeof langs)[number]) => string, cls = '')}
  {#each langs as l, i (l)}
    {@const s = get(l)}
    {#if s}<div class={[cls, i > 0 && "second"]} lang={l}>{s}</div>{/if}
  {/each}
{/snippet}

<figure class="frame" aria-label={t('preview.ticket')}>
  <div class="paper" style:inline-size="{width}px" style:--p-font={font_stack(data.fonts.latin)} data-testid="ticket-preview" data-width-mm={mm} dir="ltr">
    {#each fields as f (f)}
      <div class="block" data-block={f}>
        {#if f === 'logo'}
          {#if logo}<img class="logo" src={logo} alt="" data-testid="ticket-logo" />{/if}
        {:else if f === 'bankName'}
          {@render lines((l) => in_lang(v('brand.name'), l), 'bank')}
        {:else if f === 'branchName'}
          {@render lines((l) => in_lang(data.branch_name, l))}
        {:else if f === 'header'}
          {@render lines((l) => in_lang(v('ticket.header_text'), l), 'header')}
        {:else if f === 'number'}
          {@render lines((l) => tx('ticket.number', l), 'small')}
          <div class="number">{call.number}</div>
        {:else if f === 'service'}
          {@render lines((l) => (call.service ? `${tx('ticket.service', l)} : ${in_lang(call.service.name, l)}` : ''))}
        {:else if f === 'dateTime'}
          {@render lines((l) => tx('ticket.issued_at', l, { date, time }), 'small')}
        {:else if f === 'queueInfo'}
          {#if v('ticket.show_position') !== false}{@render lines((l) => tx('ticket.people_ahead', l, { count: 4 }))}{/if}
          {#if v('ticket.show_estimated_wait') !== false}{@render lines((l) => tx('ticket.estimated_wait', l, { minutes: 12 }))}{/if}
        {:else if f === 'footer'}
          {@render lines((l) => in_lang(v('ticket.footer_text'), l), 'small')}
        {:else if f === 'qr'}
          <div class="qr" aria-hidden="true">{#each qr as on, i (i)}<span class:on></span>{/each}</div>
          {#if qr_text}<div class="qr-text" data-testid="ticket-qr-text">{qr_text}</div>{/if}
        {/if}
      </div>
    {/each}
  </div>
  <figcaption class="muted" data-testid="ticket-width">{t('preview.paper_width', { mm })}</figcaption>
</figure>

<style>
  .frame {
    margin: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  .paper {
    background: #fff;
    color: #000;
    font-family: var(--p-font);
    font-size: 12px;
    text-align: center;
    padding-block: 10px 16px;
    padding-inline: 8px;
    box-shadow: var(--shadow);
    border: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    max-inline-size: 100%;
    overflow: hidden;
  }
  .block {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    inline-size: 100%;
  }
  .block:empty {
    display: none;
  }
  .qr-text {
    font-family: ui-monospace, monospace;
    font-size: 9px;
    color: #555;
    overflow-wrap: anywhere;
  }
  .logo {
    max-inline-size: 70%;
    max-block-size: 60px;
    object-fit: contain;
    filter: grayscale(1) contrast(1.4);
  }
  .bank {
    font-weight: 700;
    font-size: 14px;
  }
  .header {
    font-weight: 600;
  }
  .second {
    font-size: 0.9em;
  }
  .small {
    font-size: 11px;
  }
  .number {
    font-size: 40px;
    font-weight: 800;
    line-height: 1.05;
    letter-spacing: 1px;
  }
  .qr {
    display: grid;
    grid-template-columns: repeat(21, 3px);
    margin-block-start: 4px;
  }
  .qr span {
    block-size: 3px;
  }
  .qr span.on {
    background: #000;
  }
  figcaption {
    margin-block-start: 0.35rem;
    font-size: 0.85rem;
  }
</style>
