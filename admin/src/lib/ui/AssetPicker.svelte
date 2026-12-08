<script lang="ts">
  // Choose one of the bank's assets of a given kind (a service icon, later logos and fonts),
  // or none. Uploading is done in the asset library (US5).
  import type { Asset, AssetKind } from '$lib/api/types';
  import { t } from '$lib/i18n/index.svelte';

  interface Props {
    value: string | null;
    assets: Asset[];
    kind: AssetKind;
    id?: string;
    name?: string;
    disabled?: boolean;
    'aria-describedby'?: string;
    'aria-invalid'?: 'true';
  }
  let { value = $bindable(), assets, kind, id, name, disabled = false, ...aria }: Props = $props();

  const options = $derived(assets.filter((a) => a.kind === kind));
  const selected = $derived(options.find((a) => a.id === value) ?? null);
  const isImage = (a: Asset) => a.mimeType.startsWith('image/');
</script>

<div class="picker">
  <select {id} {name} {disabled} {...aria} value={value ?? ''} onchange={(e) => (value = e.currentTarget.value || null)}>
    <option value="">{t('asset.none')}</option>
    {#each options as a (a.id)}<option value={a.id}>{a.name}</option>{/each}
    {#if value && !selected}<option value={value}>{t('asset.missing')}</option>{/if}
  </select>
  {#if selected && isImage(selected)}
    <img src={selected.url} alt="" class="thumb" />
  {/if}
  {#if options.length === 0}<small class="muted">{t('asset.noneOfKind')}</small>{/if}
</div>

<style>
  .picker {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }
  .thumb {
    inline-size: 2.2rem;
    block-size: 2.2rem;
    object-fit: contain;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface-2);
  }
</style>
