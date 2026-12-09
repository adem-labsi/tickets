<script lang="ts">
  // The asset library (US5 AS1, AS4, AS5, AS8; FR-021): every file by kind, where each is used
  // (research R16), upload of the kinds the role may change (CR-6), delete only when unused.
  // A delete the server still refuses (`409 asset_in_use`) shows the server's list.
  import { api, call } from '$lib/api/client';
  import { api_error } from '$lib/api/errors';
  import { ASSET_KINDS } from '$lib/api/upload';
  import type { asset, asset_kind, asset_reference, branch_t, service, setting_definition } from '$lib/api/types';
  import { can_edit_asset_kind } from '$lib/auth/permissions';
  import { session } from '$lib/auth/session.svelte';
  import { load_asset_references } from '$lib/branding/asset_refs';
  import AssetUploader from '$lib/branding/AssetUploader.svelte';
  import { font_stack, load_preview_font } from '$lib/branding/fonts';
  import { i18n, localized, t } from '$lib/i18n/index.svelte';
  import { branch_store } from '$lib/live/branch_store.svelte';
  import { load_schema } from '$lib/settings/form.svelte';
  import { describe_error } from '$lib/setup/text';
  import Button from '$lib/ui/Button.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import { toasts } from '$lib/ui/toast.svelte';

  /** Kinds in the order they are listed: the bank's look first. */
  const ORDER: asset_kind[] = ['logo', 'logoMono', 'background', 'font', 'ticketLogo', 'icon', 'voicePack'];

  const role = $derived(session.user?.role);

  let defs = $state<setting_definition[]>([]);
  let assets = $state<asset[]>([]);
  let references = $state<Map<number, asset_reference[]>>(new Map());
  let services = $state<service[]>([]);
  let branches = $state<branch_t[]>([]);
  let loaded = $state(false);
  let load_error = $state('');
  let fonts = $state<Record<number, string | null>>({});

  async function load_assets() {
    assets = (await call(api.GET('/assets'))).items;
  }
  async function load_references() {
    const r = await load_asset_references(defs);
    references = r.references;
    services = r.services;
    branches = r.branches;
  }
  async function load() {
    try {
      defs = await load_schema();
      await Promise.all([load_assets(), load_references()]);
      load_error = '';
    } catch (e) {
      load_error = describe_error(e);
    }
    loaded = true;
  }
  $effect(() => {
    void load();
  });
  const refresh = () => void Promise.all([load_assets(), load_references()]).catch(() => {});
  $effect(() => branch_store.on('assets', refresh));
  $effect(() => branch_store.on('settings', () => void load_references().catch(() => {})));

  // Font samples in their own font.
  $effect(() => {
    for (const a of assets.filter((x) => x.kind === 'font' && !(x.id in fonts)))
      void load_preview_font(a).then((family) => (fonts = { ...fonts, [a.id]: family }));
  });

  const editable = $derived(ASSET_KINDS.filter((k) => can_edit_asset_kind(role, k, defs)));
  const upload_kinds = $derived(ORDER.filter((k) => editable.includes(k)));
  const groups = $derived(ORDER.map((kind) => ({ kind, items: assets.filter((a) => a.kind === kind).sort((a, b) => a.name.localeCompare(b.name)) })));

  const by_key = $derived(new Map(defs.map((d) => [d.key, d])));
  const branch_name = (id: number | null) => {
    const b = branches.find((x) => x.id === id) ?? session.branches.find((x) => x.id === id);
    return b ? localized(b.name) : (id === null ? '' : String(id));
  };
  const service_name = (id: number) => {
    const s = services.find((x) => x.id === id);
    return s ? `${s.code} · ${localized(s.name)}` : String(id);
  };
  /** "Logo (whole bank)", "Background picture (Agence Centrale)", "Service A · Retrait d'espèces". */
  function describe(r: asset_reference): string {
    if (r.kind === 'service') return t('library.ref.service', { service: service_name(r.service_id) });
    const setting = localized(by_key.get(r.key)?.label) || r.key;
    const where = r.scope === 'global' ? t('settings.scope.global') : r.scope === 'branch' ? branch_name(r.scope_id) : service_name(r.scope_id ?? 0);
    return t('library.ref.setting', { setting, where });
  }

  const bytes = (n: number) => {
    const fmt = (v: number, unit: string) => new Intl.NumberFormat(i18n.lang, { style: 'unit', unit, maximumFractionDigits: 1 }).format(v);
    return n >= 1024 * 1024 ? fmt(n / 1024 / 1024, 'megabyte') : fmt(Math.max(1, Math.round(n / 1024)), 'kilobyte');
  };

  // ------------------------------------------------------------------ delete
  let deleting = $state<asset | null>(null);
  let confirm_open = $state(false);

  function ask_delete(a: asset) {
    deleting = a;
    confirm_open = true;
  }
  async function confirm_delete() {
    const a = deleting;
    if (!a) return;
    try {
      await call(api.DELETE('/assets/{asset_id}', { params: { path: { asset_id: a.id } } }));
    } catch (e) {
      if (e instanceof api_error && e.code === 'asset_in_use') void load_references().catch(() => {});
      throw e;
    }
    assets = assets.filter((x) => x.id !== a.id);
    toasts.push('success', t('library.deleted', { name: a.name }));
  }
  function delete_error(e: unknown): string {
    if (e instanceof api_error && e.code === 'asset_in_use') return t('error.asset_in_use', { references: e.asset_references.map(describe).join(' ; ') });
    return describe_error(e);
  }

  function uploaded(a: asset) {
    if (!assets.some((x) => x.id === a.id)) assets = [...assets, a];
    toasts.push('success', t('library.uploaded', { name: a.name }));
  }
</script>

<p class="muted">{t('library.intro')}</p>

{#if load_error}
  <p class="alert-error" role="alert">{load_error} <Button onclick={load}>{t('common.retry')}</Button></p>
{:else if !loaded}
  <p class="muted">{t('common.loading')}</p>
{:else}
  {#if upload_kinds.length}
    <section class="card upload" aria-labelledby="lib-upload">
      <h2 id="lib-upload">{t('library.upload')}</h2>
      <AssetUploader kinds={upload_kinds} onuploaded={uploaded} />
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
            {@const may_edit = editable.includes(a.kind)}
            <li class="asset card" data-asset={a.id} data-testid="asset">
              <div class="thumb" aria-hidden="true">
                {#if a.mime_type.startsWith('image/')}
                  <img src={a.url} alt="" loading="lazy" />
                {:else if a.kind === 'font'}
                  <span class="sample" style:font-family={font_stack(fonts[a.id])}>Aa أب</span>
                {:else}
                  <span class="sample small">{a.language ? t(`lang.${a.language}`) : 'ZIP'}</span>
                {/if}
              </div>
              <div class="info">
                <strong class="name"><bdi>{a.name}</bdi></strong>
                <span class="muted meta">{a.mime_type.split('/')[1]?.toUpperCase()} · {bytes(a.size_bytes)}{a.language ? ` · ${t(`lang.${a.language}`)}` : ''}</span>
                {#if refs.length}
                  <p class="used">{t('library.used_by')}</p>
                  <ul class="refs" data-testid="asset-refs">
                    {#each refs as r, i (i)}<li>{describe(r)}</li>{/each}
                  </ul>
                {:else}
                  <p class="muted unused" data-testid="asset-unused">{t('library.unused')}</p>
                {/if}
              </div>
              {#if may_edit}
                <div class="actions">
                  {#if refs.length}
                    <span class="muted small" data-testid="asset-in-use">{t('library.in_use')}</span>
                  {:else}
                    <Button variant="danger" data-testid="asset-delete" aria-label={t('setup.delete_named', { name: a.name })} onclick={() => ask_delete(a)}>{t('common.delete')}</Button>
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
  bind:open={confirm_open}
  title={t('library.delete_title')}
  message={t('library.delete_message')}
  affected={deleting ? [deleting.name] : []}
  confirm_label={t('common.delete')}
  danger
  irreversible
  onconfirm={confirm_delete}
  describe_error={delete_error}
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
