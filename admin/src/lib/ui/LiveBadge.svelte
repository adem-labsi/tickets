<script lang="ts">
  // Connection state of the live data (FR-008): connecting, live, or offline since a time.
  // While offline the page keeps the last known values; the badge says they are not live.
  import { i18n, t } from '$lib/i18n/index.svelte';
  import type { LiveStatus } from '$lib/live/branchStore.svelte';
  import { formatTime } from '$lib/time/format';

  interface Props {
    status: LiveStatus;
    /** Server time (ms) when the connection was lost. */
    offlineSince: number | null;
    timeZone: string;
  }
  let { status, offlineSince, timeZone }: Props = $props();
</script>

<span class="badge {status}" role="status" data-testid="live-badge" data-status={status}>
  <span class="dot" aria-hidden="true"></span>
  {#if status === 'live'}
    {t('live.badge.live')}
  {:else if status === 'connecting'}
    {t('live.badge.connecting')}
  {:else}
    {offlineSince === null ? t('live.badge.offline') : t('live.badge.offlineSince', { time: formatTime(offlineSince, timeZone, i18n.lang) })}
  {/if}
</span>

<style>
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    padding-block: 0.2rem;
    padding-inline: 0.65rem;
    border-radius: 999px;
    font-size: 0.85rem;
    font-weight: 600;
    white-space: nowrap;
  }
  .dot {
    inline-size: 0.55rem;
    block-size: 0.55rem;
    border-radius: 50%;
    background: currentColor;
  }
  .live {
    color: var(--success);
    background: var(--success-bg);
  }
  .connecting {
    color: var(--warning);
    background: var(--warning-bg);
  }
  .offline {
    color: var(--danger);
    background: var(--danger-bg);
  }
</style>
