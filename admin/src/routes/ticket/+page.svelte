<script lang="ts">
  // The printed ticket (US7, FR-030): paper width, printed logo (the vendor's, CR-6), blocks and
  // their order, header and footer, what the QR code holds; with a preview at the paper's real
  // width, in French and/or English only.
  import { t } from '$lib/i18n/index.svelte';
  import PreviewedSettings from '$lib/preview/PreviewedSettings.svelte';
  import TicketPreview from '$lib/preview/TicketPreview.svelte';
</script>

<h1>{t('nav.ticket')}</h1>
<PreviewedSettings path="/ticket" groups={['ticket']} intro={t('ticket.intro')}>
  {#snippet previews(data)}
    <TicketPreview {data} />
  {/snippet}
</PreviewedSettings>
