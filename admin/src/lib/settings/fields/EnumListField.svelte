<script lang="ts">
  // An ordered choice of options (languages, ticket blocks): the chosen ones in order, which can
  // be moved or removed, then the others, which can be added at the end.
  import { localized, t } from '$lib/i18n/index.svelte';
  import SortableList from '$lib/ui/SortableList.svelte';
  import type { setting_field_props } from './types';

  let { def, value, set, readonly, id, describedby }: setting_field_props = $props();

  const chosen = $derived(Array.isArray(value) ? (value as string[]) : []);
  const label_of = (v: string) => localized(def.options?.find((o) => o.value === v)?.label) || v;
  const others = $derived((def.options ?? []).filter((o) => !chosen.includes(o.value)));
</script>

{#snippet item(v: string)}
  <span class="item" data-value={v}>
    <span>{label_of(v)}</span>
    {#if !readonly}
      <button type="button" class="link" data-testid="enumlist-remove" aria-label={t('settings.list.remove', { name: label_of(v) })} onclick={() => set(chosen.filter((x) => x !== v))}>✕</button>
    {/if}
  </span>
{/snippet}

<div class="enumlist" {id} role="group" aria-describedby={describedby} data-name={def.key}>
  {#if chosen.length}
    <SortableList items={chosen} key={(v) => v} name={label_of} {item} onreorder={(next) => set(next)} disabled={readonly} label={localized(def.label)} />
  {:else}
    <p class="muted">{t('settings.list.empty')}</p>
  {/if}
  {#if !readonly && others.length}
    <div class="add">
      <span class="muted">{t('settings.list.add')}</span>
      {#each others as o (o.value)}
        <button type="button" class="chip" data-testid="enumlist-add" data-value={o.value} onclick={() => set([...chosen, o.value])}>+ {localized(o.label)}</button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .item {
    display: flex;
    justify-content: space-between;
    gap: 0.5rem;
  }
  .add {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    margin-block-start: 0.5rem;
  }
  .chip {
    border: 1px dashed var(--border);
    background: var(--surface);
    border-radius: var(--radius);
    padding-block: 0.2rem;
    padding-inline: 0.5rem;
    cursor: pointer;
  }
  .link {
    border: 0;
    background: none;
    color: var(--text-muted);
    cursor: pointer;
  }
</style>
