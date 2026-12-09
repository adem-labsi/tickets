<script lang="ts" generics="T">
  // Reorderable list (research R18): native drag and drop, plus up/down buttons for the
  // keyboard. `onreorder` gets the whole list in its new order; the page saves it.
  import type { Snippet } from 'svelte';
  import { t } from '$lib/i18n/index.svelte';
  import { move } from '$lib/setup/reorder';

  interface props {
    items: T[];
    key: (item: T) => string | number;
    /** Name of an item for the buttons' labels ("Move up: Cash withdrawal"). */
    name: (item: T) => string;
    item: Snippet<[T, number]>;
    onreorder: (items: T[]) => void;
    disabled?: boolean;
    label: string;
  }
  let { items, key, name, item, onreorder, disabled = false, label }: props = $props();

  let dragging = $state<number | null>(null);
  let over = $state<number | null>(null);

  function reorder(from: number, to: number) {
    if (from === to || to < 0 || to >= items.length) return;
    onreorder(move(items, from, to));
  }

  function drop(e: DragEvent, to: number) {
    e.preventDefault();
    const from = dragging ?? Number(e.dataTransfer?.getData('text/plain'));
    dragging = over = null;
    if (Number.isInteger(from)) reorder(from, to);
  }
</script>

<ol class="sortable" aria-label={label}>
  {#each items as it, i (key(it))}
    <li
      draggable={!disabled}
      class:dragging={dragging === i}
      class:over={over === i && dragging !== i}
      data-testid="sortable-item"
      data-key={key(it)}
      ondragstart={(e) => {
        dragging = i;
        e.dataTransfer?.setData('text/plain', String(i));
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
      }}
      ondragover={(e) => {
        if (dragging === null) return;
        e.preventDefault();
        over = i;
      }}
      ondragleave={() => over === i && (over = null)}
      ondrop={(e) => drop(e, i)}
      ondragend={() => (dragging = over = null)}
    >
      <span class="grip" aria-hidden="true">⋮⋮</span>
      <div class="content">{@render item(it, i)}</div>
      {#if !disabled}
        <span class="moves">
          <button type="button" class="mv" data-testid="move-up" disabled={i === 0} aria-label={t('common.move_up', { name: name(it) })} onclick={() => reorder(i, i - 1)}>↑</button>
          <button type="button" class="mv" data-testid="move-down" disabled={i === items.length - 1} aria-label={t('common.move_down', { name: name(it) })} onclick={() => reorder(i, i + 1)}>↓</button>
        </span>
      {/if}
    </li>
  {/each}
</ol>

<style>
  .sortable {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  li {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding-block: 0.45rem;
    padding-inline: 0.6rem;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }
  li[draggable='true'] {
    cursor: grab;
  }
  li.dragging {
    opacity: 0.5;
  }
  li.over {
    border-color: var(--primary);
    box-shadow: inset 0 0 0 1px var(--primary);
  }
  .grip {
    color: var(--text-muted);
    letter-spacing: -0.2em;
  }
  .content {
    flex: 1;
    min-inline-size: 0;
  }
  .moves {
    display: flex;
    gap: 0.2rem;
  }
  .mv {
    border: 1px solid var(--border);
    background: var(--surface);
    border-radius: var(--radius);
    inline-size: 2rem;
    block-size: 2rem;
    cursor: pointer;
  }
  .mv:disabled {
    opacity: 0.4;
    cursor: default;
  }
</style>
