<script lang="ts">
  // Choose one of the bank's assets of the given kind(s) (a service icon, a logo, a voice pack
  // in one language), or none. Uploading is done in the asset library (US5).
  import type { Asset, AssetKind, Lang } from '$lib/api/types';
  import { t } from '$lib/i18n/index.svelte';

  interface Props {
    value: string | null;
    assets: Asset[];
    /** One kind, or several (`kinds`, a setting's `assetKinds`). */
    kind?: AssetKind;
    kinds?: readonly AssetKind[];
    /** Voice packs: only those speaking this language. */
    language?: Lang;
    id?: string;
    name?: string;
    disabled?: boolean;
    'aria-describedby'?: string;
    'aria-invalid'?: 'true';
    onchange?: (value: string | null) => void;
  }
  let { value = $bindable(), assets, kind, kinds, language, id, name, disabled = false, onchange, ...aria }: Props = $props();

  const allowed = $derived(kinds ?? (kind ? [kind] : []));
  const options = $derived(assets.filter((a) => allowed.includes(a.kind) && (!language || a.language === language)));
  const selected = $derived(options.find((a) => a.id === value) ?? null);
  const isImage = (a: Asset) => a.mimeType.startsWith('image/');
</script>

<div class="picker">
  <select {id} {name} {disabled} {...aria} value={value ?? ''} onchange={(e) => {
    value = e.currentTarget.value || null;
    onchange?.(value);
  }}>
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
