<script lang="ts">
  // Native <dialog> (research R18): focus trap, Escape and the top layer come from the browser.
  import type { Snippet } from 'svelte';
  import { t } from '$lib/i18n/index.svelte';

  interface props {
    open: boolean;
    title: string;
    onclose?: () => void;
    children: Snippet;
    footer?: Snippet;
    wide?: boolean;
  }
  let { open = $bindable(), title, onclose, children, footer, wide = false }: props = $props();
  let el: HTMLDialogElement | undefined = $state();
  const title_id = `dlg-${Math.random().toString(36).slice(2, 9)}`;

  $effect(() => {
    if (!el) return;
    if (open && !el.open) el.showModal();
    else if (!open && el.open) el.close();
  });

  function closed() {
    if (open) {
      open = false;
      onclose?.();
    }
  }
</script>

<dialog bind:this={el} class:wide aria-labelledby={title_id} onclose={closed}>
  <header>
    <h2 id={title_id}>{title}</h2>
    <button type="button" class="x" aria-label={t('common.close')} onclick={() => el?.close()}>×</button>
  </header>
  <div class="body">{@render children()}</div>
  {#if footer}<footer>{@render footer()}</footer>{/if}
</dialog>

<style>
  dialog {
    inline-size: min(32rem, 92vw);
    padding: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    color: var(--text);
  }
  dialog.wide {
    inline-size: min(56rem, 94vw);
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 35%);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-block: 0.75rem;
    padding-inline: 1rem;
    border-block-end: 1px solid var(--border);
  }
  h2 {
    margin: 0;
  }
  .x {
    border: 0;
    background: none;
    font-size: 1.4rem;
    line-height: 1;
    cursor: pointer;
    color: var(--text-muted);
  }
  .body {
    padding: 1rem;
  }
  footer {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
    padding-block: 0.75rem;
    padding-inline: 1rem;
    border-block-start: 1px solid var(--border);
  }
</style>
