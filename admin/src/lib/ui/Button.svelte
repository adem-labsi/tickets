<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';

  interface props extends HTMLButtonAttributes {
    variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
    busy?: boolean;
    children: Snippet;
  }
  let { variant = 'secondary', busy = false, type = 'button', disabled, children, ...rest }: props = $props();
</script>

<button {type} class="btn {variant}" disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
  {@render children()}
</button>

<style>
  .btn {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    padding-block: 0.4rem;
    padding-inline: 0.9rem;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--text);
    cursor: pointer;
    white-space: nowrap;
  }
  .btn:hover:not(:disabled) {
    background: var(--surface-2);
  }
  .btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
  .primary {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--on-primary);
  }
  .primary:hover:not(:disabled) {
    background: var(--primary-hover);
  }
  .danger {
    background: var(--danger);
    border-color: var(--danger);
    color: #fff;
  }
  .danger:hover:not(:disabled) {
    background: #93201a;
  }
  .ghost {
    border-color: transparent;
    background: transparent;
  }
  [aria-busy='true'] {
    cursor: progress;
  }
</style>
