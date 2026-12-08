<script lang="ts">
  import { toasts } from './toast.svelte';
  import { t } from '$lib/i18n/index.svelte';
</script>

<div class="host" aria-live="polite">
  {#each toasts.items as item (item.id)}
    <div class="toast {item.kind}" role={item.kind === 'error' ? 'alert' : 'status'}>
      <span>{item.text}</span>
      <button type="button" aria-label={t('common.dismiss')} onclick={() => toasts.dismiss(item.id)}>×</button>
    </div>
  {/each}
</div>

<style>
  .host {
    /* Top corner, under the header: at the bottom it covered the sticky Save bar. */
    position: fixed;
    inset-block-start: 4rem;
    inset-inline-end: 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    z-index: 100;
    max-inline-size: 28rem;
  }
  .toast {
    display: flex;
    align-items: start;
    gap: 0.75rem;
    padding-block: 0.6rem;
    padding-inline: 0.9rem;
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    background: var(--surface);
    border-inline-start: 4px solid var(--primary);
  }
  .success {
    border-inline-start-color: var(--success);
  }
  .error {
    border-inline-start-color: var(--danger);
    background: var(--danger-bg);
  }
  button {
    margin-inline-start: auto;
    border: 0;
    background: none;
    cursor: pointer;
    font-size: 1.1rem;
    line-height: 1;
  }
</style>
