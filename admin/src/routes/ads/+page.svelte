<script lang="ts">
  // Advertising files of the selected branch (US8 AS6, FR-033): upload PNG, JPEG or MP4 up to
  // 500 MB with progress and cancel, the list with the playlists using each ad, delete when
  // unused. A delete the server still refuses (`409 ad_in_use`) names the playlists.
  import { api, call } from '$lib/api/client';
  import { api_error } from '$lib/api/errors';
  import { accept_of, AD_TYPES, new_ad_upload, upload_ad, type ad_upload } from '$lib/api/upload';
  import type { ad, playlist } from '$lib/api/types';
  import { can } from '$lib/auth/permissions';
  import { session } from '$lib/auth/session.svelte';
  import { i18n, localized, t } from '$lib/i18n/index.svelte';
  import { describe_error } from '$lib/setup/text';
  import { format_duration } from '$lib/time/format';
  import Button from '$lib/ui/Button.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import UploadProgress from '$lib/ui/UploadProgress.svelte';
  import { toasts } from '$lib/ui/toast.svelte';

  const may_edit = $derived(can(session.user?.role, 'ads.edit'));
  const branch_id = $derived(session.selected_branch_id);

  let ads = $state<ad[]>([]);
  let playlists = $state<playlist[]>([]);
  let loaded = $state(false);
  let load_error = $state('');

  async function read_playlists(id: number) {
    const r = await call(api.GET('/playlists', { params: { query: { branch_id: id } } }));
    if (id === branch_id) playlists = r.items;
  }
  async function load(id: number | null = branch_id) {
    if (!id) return;
    try {
      const [a] = await Promise.all([call(api.GET('/ads', { params: { query: { branch_id: id } } })), read_playlists(id)]);
      if (id !== branch_id) return;
      ads = a.items;
      load_error = '';
    } catch (e) {
      load_error = describe_error(e);
    }
    loaded = true;
  }
  $effect(() => {
    loaded = false;
    uploads = [];
    void load(branch_id);
  });

  /** Ad id → names of the playlists that use it. */
  const used_by = $derived.by(() => {
    const out = new Map<number, string[]>();
    for (const p of playlists) for (const id of new Set(p.items.map((i) => i.ad_id))) out.set(id, [...(out.get(id) ?? []), p.name]);
    return out;
  });
  const sorted = $derived([...ads].sort((a, b) => b.created_at.localeCompare(a.created_at)));

  const bytes = (n: number) => {
    const fmt = (v: number, unit: string) => new Intl.NumberFormat(i18n.lang, { style: 'unit', unit, maximumFractionDigits: 1 }).format(v);
    return n >= 1024 * 1024 ? fmt(n / 1024 / 1024, 'megabyte') : fmt(Math.max(1, Math.round(n / 1024)), 'kilobyte');
  };

  // ------------------------------------------------------------------ upload
  let input = $state<HTMLInputElement>();
  let uploads = $state<{ id: number; upload: ad_upload; cancel: () => void }[]>([]);
  let next = 0;

  /** Length of a video in whole seconds, read by the browser; null when it cannot tell. */
  function video_duration(file: File): Promise<number | null> {
    if (!file.type.startsWith('video/')) return Promise.resolve(null);
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const video = document.createElement('video');
      const done = (v: number | null) => {
        clearTimeout(timer);
        URL.revokeObjectURL(url);
        video.removeAttribute('src');
        resolve(v);
      };
      const timer = setTimeout(() => done(null), 3000);
      video.preload = 'metadata';
      video.onloadedmetadata = () => done(Number.isFinite(video.duration) && video.duration >= 1 ? Math.round(video.duration) : null);
      video.onerror = () => done(null);
      video.src = url;
    });
  }

  async function start(files: FileList | null) {
    const id = branch_id;
    if (!files || !id) return;
    for (const file of [...files]) {
      uploads = [...uploads, { id: next++, upload: new_ad_upload(file, id), cancel: () => {} }];
      const live = uploads[uploads.length - 1]!;
      live.upload.duration_sec = await video_duration(file);
      const run = upload_ad(live.upload);
      live.cancel = run.cancel;
      void run.done.then((ad) => {
        if (!ad) return;
        if (ad.branch_id === branch_id && !ads.some((x) => x.id === ad.id)) ads = [...ads, ad];
        toasts.push('success', t('ads.uploaded', { name: ad.title }));
        setTimeout(() => (uploads = uploads.filter((u) => u.id !== live.id)), 2500);
      });
    }
    if (input) input.value = '';
  }

  // ------------------------------------------------------------------ delete
  let deleting = $state<ad | null>(null);
  let confirm_open = $state(false);

  async function confirm_delete() {
    const a = deleting;
    if (!a) return;
    try {
      await call(api.DELETE('/ads/{ad_id}', { params: { path: { ad_id: a.id } } }));
    } catch (e) {
      if (e instanceof api_error && e.code === 'ad_in_use' && branch_id) await read_playlists(branch_id).catch(() => {});
      throw e;
    }
    ads = ads.filter((x) => x.id !== a.id);
    toasts.push('success', t('setup.deleted', { name: a.title }));
  }
  function delete_error(e: unknown): string {
    if (e instanceof api_error && e.code === 'ad_in_use') {
      const names = (e.playlist_ids ?? []).map((id) => playlists.find((p) => p.id === id)?.name ?? String(id));
      return t('error.ad_in_use', { playlists: names.join(', ') });
    }
    return describe_error(e);
  }
</script>

<h1>{t('nav.ads')}</h1>
<p class="muted">{t('ads.intro', { branch: localized(session.selected_branch?.name) })}</p>

{#if may_edit}
  <section class="card upload" aria-labelledby="ads-upload">
    <h2 id="ads-upload">{t('ads.upload')}</h2>
    <div class="uploader">
      <label class="file">
        <span class="btn">{t('library.choose')}</span>
        <input bind:this={input} type="file" name="ad-file" accept={accept_of(AD_TYPES)} multiple disabled={!branch_id} onchange={(e) => start(e.currentTarget.files)} />
      </label>
      <small class="muted">{t('ads.types')}</small>
    </div>
    {#if uploads.length}
      <div class="list">
        {#each uploads as u (u.id)}
          <UploadProgress upload={u.upload} oncancel={() => u.cancel()} ondismiss={() => (uploads = uploads.filter((x) => x.id !== u.id))} />
        {/each}
      </div>
    {/if}
  </section>
{/if}

{#if load_error}
  <p class="alert-error" role="alert">{load_error} <Button onclick={() => load()}>{t('common.retry')}</Button></p>
{:else if !loaded}
  <p class="muted">{t('common.loading')}</p>
{:else if sorted.length === 0}
  <p class="muted" data-testid="ads-empty">{t('ads.none')}</p>
{:else}
  <ul class="ads">
    {#each sorted as a (a.id)}
      {@const used = used_by.get(a.id) ?? []}
      <li class="ad card" data-testid="ad" data-ad={a.id}>
        <div class="thumb" aria-hidden="true">
          {#if a.kind === 'image'}
            <img src={a.url} alt="" loading="lazy" />
          {:else}
            <video src={a.url} preload="metadata" muted></video>
          {/if}
        </div>
        <div class="info">
          <strong class="title"><bdi>{a.title}</bdi></strong>
          <span class="muted meta">
            {t(`ads.kind.${a.kind}`)} · {bytes(a.size_bytes)}{#if a.width && a.height}{' · '}<span class="num" dir="ltr">{a.width}×{a.height}</span>{/if}{#if a.duration_sec}{' · '}{format_duration(a.duration_sec, i18n.lang)}{/if}
          </span>
          {#if used.length}
            <p class="used" data-testid="ad-used">{t('ads.used_by', { playlists: used.join(', ') })}</p>
          {:else}
            <p class="muted unused" data-testid="ad-unused">{t('ads.unused')}</p>
          {/if}
        </div>
        {#if may_edit}
          <div class="actions">
            <Button
              variant="danger"
              data-testid="ad-delete"
              aria-label={t('setup.delete_named', { name: a.title })}
              onclick={() => {
                deleting = a;
                confirm_open = true;
              }}>{t('common.delete')}</Button
            >
          </div>
        {/if}
      </li>
    {/each}
  </ul>
{/if}

<ConfirmDialog
  bind:open={confirm_open}
  title={t('ads.delete_title')}
  message={deleting && used_by.get(deleting.id)?.length ? t('ads.delete_used', { playlists: used_by.get(deleting.id)!.join(', ') }) : t('ads.delete_message')}
  affected={deleting ? [deleting.title] : []}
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
  .uploader {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.75rem;
  }
  .file {
    position: relative;
    display: inline-flex;
  }
  .file input {
    position: absolute;
    inset: 0;
    opacity: 0;
    cursor: pointer;
  }
  .file:has(input:focus-visible) .btn {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .btn {
    display: inline-block;
    padding-block: 0.4rem;
    padding-inline: 0.9rem;
    border-radius: var(--radius);
    background: var(--primary);
    color: var(--on-primary);
    font-weight: 600;
  }
  .list {
    display: grid;
    gap: 0.4rem;
    margin-block-start: 0.5rem;
  }
  .ads {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(22rem, 1fr));
    gap: 0.75rem;
  }
  .ad {
    display: flex;
    gap: 0.75rem;
    align-items: flex-start;
  }
  .thumb {
    flex: none;
    inline-size: 8rem;
    aspect-ratio: 16 / 9;
    display: grid;
    place-items: center;
    background: #111;
    border-radius: var(--radius);
    overflow: hidden;
  }
  .thumb img,
  .thumb video {
    max-inline-size: 100%;
    max-block-size: 100%;
    object-fit: contain;
  }
  .info {
    flex: 1;
    min-inline-size: 0;
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
  }
  .title {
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
  .actions {
    flex: none;
  }
</style>
