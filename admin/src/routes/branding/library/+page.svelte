<script lang="ts">
  // The asset library (US5 AS1, AS4, AS5, AS8; FR-021): every file by kind, where each is used
  // (research R16), upload of the kinds the role may change (CR-6), delete only when unused.
  // A delete the server still refuses (`409 asset_in_use`) shows the server's list.
  import { api, call } from '$lib/api/client';
  import { ApiError } from '$lib/api/errors';
  import { ASSET_KINDS } from '$lib/api/upload';
  import type { Asset, AssetKind, AssetReference, Branch, Service, SettingDefinition } from '$lib/api/types';
  import { canEditAssetKind } from '$lib/auth/permissions';
  import { session } from '$lib/auth/session.svelte';
  import { loadAssetReferences } from '$lib/branding/assetRefs';
  import AssetUploader from '$lib/branding/AssetUploader.svelte';
  import { fontStack, loadPreviewFont } from '$lib/branding/fonts';
  import { i18n, localized, t } from '$lib/i18n/index.svelte';
  import { branchStore } from '$lib/live/branchStore.svelte';
  import { loadSchema } from '$lib/settings/form.svelte';
  import { describeError } from '$lib/setup/text';
  import Button from '$lib/ui/Button.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import { toasts } from '$lib/ui/toast.svelte';

  /** Kinds in the order they are listed: the bank's look first. */
  const ORDER: AssetKind[] = ['logo', 'logoMono', 'background', 'font', 'ticketLogo', 'icon', 'voicePack'];

  const role = $derived(session.user?.role);

  let defs = $state<SettingDefinition[]>([]);
  let assets = $state<Asset[]>([]);
  let references = $state<Map<string, AssetReference[]>>(new Map());
  let services = $state<Service[]>([]);
  let branches = $state<Branch[]>([]);
  let loaded = $state(false);
  let loadError = $state('');
  let fonts = $state<Record<string, string | null>>({});

  async function loadAssets() {
    assets = (await call(api.GET('/assets'))).items;
  }
  async function loadReferences() {
    const r = await loadAssetReferences(defs);
    references = r.references;
    services = r.services;
    branches = r.branches;
  }
  async function load() {
    try {
      defs = await loadSchema();
      await Promise.all([loadAssets(), loadReferences()]);
      loadError = '';
    } catch (e) {
      loadError = describeError(e);
    }
    loaded = true;
  }
  $effect(() => {
    void load();
  });
  const refresh = () => void Promise.all([loadAssets(), loadReferences()]).catch(() => {});
  $effect(() => branchStore.on('assets.changed', refresh));
  $effect(() => branchStore.on('settings.changed', () => void loadReferences().catch(() => {})));

  // Font samples in their own font.
  $effect(() => {
    for (const a of assets.filter((x) => x.kind === 'font' && !(x.id in fonts)))
      void loadPreviewFont(a).then((family) => (fonts = { ...fonts, [a.id]: family }));
  });

  const editable = $derived(ASSET_KINDS.filter((k) => canEditAssetKind(role, k, defs)));
  const uploadKinds = $derived(ORDER.filter((k) => editable.includes(k)));
  const groups = $derived(ORDER.map((kind) => ({ kind, items: assets.filter((a) => a.kind === kind).sort((a, b) => a.name.localeCompare(b.name)) })));

  const byKey = $derived(new Map(defs.map((d) => [d.key, d])));
  const branchName = (id: string | null) => {
    const b = branches.find((x) => x.id === id) ?? session.branches.find((x) => x.id === id);
    return b ? localized(b.name) : (id ?? '');
  };
  const serviceName = (id: string) => {
    const s = services.find((x) => x.id === id);
    return s ? `${s.code} · ${localized(s.name)}` : id;
  };
  /** "Logo (whole bank)", "Background picture (Agence Centrale)", "Service A · Retrait d'espèces". */
  function describe(r: AssetReference): string {
    if (r.kind === 'service') return t('library.ref.service', { service: serviceName(r.serviceId) });
    const setting = localized(byKey.get(r.key)?.label) || r.key;
    const where = r.scope === 'global' ? t('settings.scope.global') : r.scope === 'branch' ? branchName(r.scopeId) : serviceName(r.scopeId ?? '');
    return t('library.ref.setting', { setting, where });
  }

  const bytes = (n: number) => {
    const fmt = (v: number, unit: string) => new Intl.NumberFormat(i18n.lang, { style: 'unit', unit, maximumFractionDigits: 1 }).format(v);
    return n >= 1024 * 1024 ? fmt(n / 1024 / 1024, 'megabyte') : fmt(Math.max(1, Math.round(n / 1024)), 'kilobyte');
  };

  // ------------------------------------------------------------------ delete
  let deleting = $state<Asset | null>(null);
  let confirmOpen = $state(false);

  function askDelete(a: Asset) {
    deleting = a;
    confirmOpen = true;
  }
  async function confirmDelete() {
    const a = deleting;
    if (!a) return;
    try {
      await call(api.DELETE('/assets/{assetId}', { params: { path: { assetId: a.id } } }));
    } catch (e) {
      if (e instanceof ApiError && e.code === 'asset_in_use') void loadReferences().catch(() => {});
      throw e;
    }
    assets = assets.filter((x) => x.id !== a.id);
    toasts.push('success', t('library.deleted', { name: a.name }));
  }
  function deleteError(e: unknown): string {
    if (e instanceof ApiError && e.code === 'asset_in_use') return t('error.asset_in_use', { references: e.assetReferences.map(describe).join(' ; ') });
    return describeError(e);
  }

  function uploaded(a: Asset) {
    if (!assets.some((x) => x.id === a.id)) assets = [...assets, a];
    toasts.push('success', t('library.uploaded', { name: a.name }));
  }
</script>

<p class="muted">{t('library.intro')}</p>

{#if loadError}
  <p class="alert-error" role="alert">{loadError} <Button onclick={load}>{t('common.retry')}</Button></p>
{:else if !loaded}
  <p class="muted">{t('common.loading')}</p>
{:else}
  {#if uploadKinds.length}
    <section class="card upload" aria-labelledby="lib-upload">
      <h2 id="lib-upload">{t('library.upload')}</h2>
      <AssetUploader kinds={uploadKinds} onuploaded={uploaded} />
    </section>
  {/if}

  {#each groups as g (g.kind)}
    <section class="kind" data-kind={g.kind} aria-labelledby="kind-{g.kind}">
      <h2 id="kind-{g.kind}">{t(`asset.kind.${g.kind}`)} <span class="muted count">({g.items.length})</span></h2>
      {#if g.items.length === 0}
        <p class="muted">{t('library.empty')}</p>
      {:else}
        <ul class="assets">
          {#each g.items as a (a.id)}
            {@const refs = references.get(a.id) ?? []}
            {@const mayEdit = editable.includes(a.kind)}
            <li class="asset card" data-asset={a.id} data-testid="asset">
              <div class="thumb" aria-hidden="true">
                {#if a.mimeType.startsWith('image/')}
                  <img src={a.url} alt="" loading="lazy" />
                {:else if a.kind === 'font'}
                  <span class="sample" style:font-family={fontStack(fonts[a.id])}>Aa أب</span>
                {:else}
                  <span class="sample small">{a.language ? t(`lang.${a.language}`) : 'ZIP'}</span>
                {/if}
              </div>
              <div class="info">
                <strong class="name"><bdi>{a.name}</bdi></strong>
                <span class="muted meta">{a.mimeType.split('/')[1]?.toUpperCase()} · {bytes(a.sizeBytes)}{a.language ? ` · ${t(`lang.${a.language}`)}` : ''}</span>
                {#if refs.length}
                  <p class="used">{t('library.usedBy')}</p>
                  <ul class="refs" data-testid="asset-refs">
                    {#each refs as r, i (i)}<li>{describe(r)}</li>{/each}
                  </ul>
                {:else}
                  <p class="muted unused" data-testid="asset-unused">{t('library.unused')}</p>
                {/if}
              </div>
              {#if mayEdit}
                <div class="actions">
                  {#if refs.length}
                    <span class="muted small" data-testid="asset-in-use">{t('library.inUse')}</span>
                  {:else}
                    <Button variant="danger" data-testid="asset-delete" aria-label={t('setup.deleteNamed', { name: a.name })} onclick={() => askDelete(a)}>{t('common.delete')}</Button>
                  {/if}
                </div>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  {/each}
{/if}

<ConfirmDialog
  bind:open={confirmOpen}
  title={t('library.deleteTitle')}
  message={t('library.deleteMessage')}
  affected={deleting ? [deleting.name] : []}
  confirmLabel={t('common.delete')}
  danger
  irreversible
  onconfirm={confirmDelete}
  describeError={deleteError}
/>

<style>
  .upload {
    margin-block-end: 1.25rem;
  }
  h2 {
    font-size: 1.1rem;
    margin-block: 0 0.6rem;
  }
  .kind {
    margin-block-end: 1.25rem;
  }
  .count {
    font-weight: 400;
  }
  .assets {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(20rem, 1fr));
    gap: 0.75rem;
  }
  .asset {
    display: flex;
    gap: 0.75rem;
    align-items: flex-start;
  }
  .thumb {
    flex: none;
    inline-size: 4.5rem;
    block-size: 4.5rem;
    display: grid;
    place-items: center;
    background: repeating-conic-gradient(#e8eaee 0 25%, #f7f8fa 0 50%) 0 0 / 12px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    overflow: hidden;
  }
  .thumb img {
    max-inline-size: 100%;
    max-block-size: 100%;
    object-fit: contain;
  }
  .sample {
    font-size: 1.3rem;
    font-weight: 600;
  }
  .sample.small {
    font-size: 0.85rem;
  }
  .info {
    flex: 1;
    min-inline-size: 0;
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
  }
  .name {
    overflow-wrap: anywhere;
  }
  .meta {
    font-size: 0.85rem;
  }
  .used,
  .unused {
    margin-block: 0.35rem 0;
    font-size: 0.9rem;
  }
  .used {
    font-weight: 600;
  }
  .refs {
    margin: 0;
    padding-inline-start: 1.1rem;
    font-size: 0.9rem;
  }
  .actions {
    flex: none;
  }
  .small {
    font-size: 0.85rem;
  }
</style>
