<script lang="ts">
  // Tabs as links (sections with their own URL) or as buttons bound to `value`.
  interface tab {
    id: string;
    label: string;
    href?: string;
  }
  interface props {
    tabs: tab[];
    value?: string;
    label: string;
    onchange?: (id: string) => void;
  }
  let { tabs, value = $bindable(), label, onchange }: props = $props();
</script>

<nav class="tabs" aria-label={label}>
  {#each tabs as tab (tab.id)}
    {#if tab.href}
      <a href={tab.href} class:active={value === tab.id} aria-current={value === tab.id ? 'page' : undefined}>{tab.label}</a>
    {:else}
      <button
        type="button"
        class:active={value === tab.id}
        aria-pressed={value === tab.id}
        onclick={() => {
          value = tab.id;
          onchange?.(tab.id);
        }}>{tab.label}</button
      >
    {/if}
  {/each}
</nav>

<style>
  .tabs {
    display: flex;
    gap: 0.25rem;
    border-block-end: 1px solid var(--border);
    margin-block-end: 1rem;
  }
  a,
  button {
    padding-block: 0.5rem;
    padding-inline: 0.9rem;
    border: 0;
    border-block-end: 2px solid transparent;
    background: none;
    color: var(--text-muted);
    text-decoration: none;
    cursor: pointer;
    font: inherit;
  }
  .active {
    color: var(--primary);
    border-block-end-color: var(--primary);
    font-weight: 600;
  }
</style>
