<script lang="ts">
  // `ticket.fields` (US7, data-model `TicketBlocks`): every block the ticket can print, as one
  // sortable list with a switch per block. The value is the blocks that are on, in order.
  import { localized, t } from '$lib/i18n/index.svelte';
  import { blocksValue, ticketBlocks, toggleBlock, type TicketBlock } from '$lib/preview/ticket';
  import SortableList from '$lib/ui/SortableList.svelte';
  import type { SettingFieldProps } from './types';

  let { def, value, set, readonly, id, describedby }: SettingFieldProps = $props();

  const blocks = $derived(ticketBlocks(value, def.options));
  const labelOf = (v: string) => localized(def.options?.find((o) => o.value === v)?.label) || v;
</script>

{#snippet item(b: TicketBlock)}
  <label class="block" class:off={!b.on} data-testid="ticket-block" data-value={b.value} data-on={b.on}>
    <input type="checkbox" name="{def.key}.{b.value}" checked={b.on} disabled={readonly} onchange={(e) => set(blocksValue(toggleBlock(blocks, b.value, e.currentTarget.checked)))} />
    <span>{labelOf(b.value)}</span>
    {#if !b.on}<span class="muted small">{t('ticket.blockOff')}</span>{/if}
  </label>
{/snippet}

<div {id} role="group" aria-describedby={describedby} data-name={def.key}>
  <SortableList items={blocks} key={(b) => b.value} name={(b) => labelOf(b.value)} {item} onreorder={(next) => set(blocksValue(next))} disabled={readonly} label={localized(def.label)} />
</div>

<style>
  .block {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    cursor: pointer;
  }
  .block.off span:first-of-type {
    color: var(--text-muted);
  }
  .small {
    font-size: 0.8rem;
  }
</style>
