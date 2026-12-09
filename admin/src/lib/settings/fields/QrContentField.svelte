<script lang="ts">
  // `ticket.qr_content` (US7, data-model `QrContent`, CR-5): the text the QR code holds, with the
  // variables the definition allows as buttons that insert them. An unknown `{token}` is checked
  // as it is typed: the row shows the error with the allowed list.
  import { t } from '$lib/i18n/index.svelte';
  import type { setting_field_props } from './types';

  let { def, value, set, readonly, id, describedby, invalid }: setting_field_props = $props();

  let input = $state<HTMLInputElement>();
  const text = $derived(typeof value === 'string' ? value : '');

  function insert(name: string) {
    const el = input;
    const token = `{${name}}`;
    const at = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? at;
    set(text.slice(0, at) + token + text.slice(end));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + token.length, at + token.length);
    });
  }
</script>

<input bind:this={input} type="text" {id} name={def.key} dir="ltr" autocomplete="off" spellcheck="false" aria-describedby={describedby} aria-invalid={invalid ? 'true' : undefined} disabled={readonly} value={text} oninput={(e) => set(e.currentTarget.value)} />
{#if def.variables?.length}
  <div class="vars" data-testid="qr-variables">
    <span class="muted">{t('ticket.qr.variables')}</span>
    {#each def.variables as v (v)}
      <button type="button" class="var" data-testid="qr-variable" data-value={v} disabled={readonly} onclick={() => insert(v)}>{`{${v}}`}</button>
    {/each}
  </div>
{/if}

<style>
  .vars {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem;
    margin-block-start: 0.4rem;
  }
  .var {
    font-family: ui-monospace, monospace;
    font-size: 0.85rem;
    border: 1px dashed var(--border);
    background: var(--surface);
    border-radius: var(--radius);
    padding-block: 0.1rem;
    padding-inline: 0.45rem;
    cursor: pointer;
  }
  .var:disabled {
    cursor: default;
    opacity: 0.6;
  }
</style>
