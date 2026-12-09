<script lang="ts">
  // Send a file to the library: the kind (only those the user may upload, CR-6), the language
  // for a voice pack, then the file. Each upload shows its progress and can be cancelled.
  import type { asset, asset_kind, lang } from '$lib/api/types';
  import { accept_for, new_upload, upload_asset, type upload } from '$lib/api/upload';
  import { t } from '$lib/i18n/index.svelte';
  import UploadProgress from '$lib/ui/UploadProgress.svelte';

  interface props {
    /** Kinds offered, in order. */
    kinds: readonly asset_kind[];
    /** Kind selected first. */
    initial_kind?: asset_kind;
    onuploaded?: (asset: asset) => void;
  }
  let { kinds, initial_kind, onuploaded }: props = $props();

  const LANGS: lang[] = ['ar', 'fr', 'en'];
  const uid = `upl-${Math.random().toString(36).slice(2, 9)}`;

  let kind = $state<asset_kind | ''>('');
  let language = $state<lang | ''>('');
  let input = $state<HTMLInputElement>();
  let uploads = $state<{ id: number; upload: upload; cancel: () => void }[]>([]);
  let next = 0;

  $effect(() => {
    if (!kind || !kinds.includes(kind)) kind = initial_kind && kinds.includes(initial_kind) ? initial_kind : (kinds[0] ?? '');
  });

  function start(files: FileList | null) {
    if (!files || !kind) return;
    for (const file of files) {
      const entry = { id: next++, upload: new_upload(file, kind, language || null), cancel: () => {} };
      uploads = [...uploads, entry];
      // Work on the reactive copy so progress shows.
      const live = uploads[uploads.length - 1]!;
      const run = upload_asset(live.upload);
      live.cancel = run.cancel;
      void run.done.then((asset) => {
        if (asset) {
          onuploaded?.(asset);
          setTimeout(() => (uploads = uploads.filter((u) => u.id !== live.id)), 2500);
        }
      });
    }
    if (input) input.value = '';
  }
</script>

{#if kinds.length}
  <div class="uploader" data-testid="asset-uploader">
    <label for="{uid}-kind">{t('library.kind')}</label>
    <select id="{uid}-kind" name="upload-kind" bind:value={kind}>
      {#each kinds as k (k)}<option value={k}>{t(`asset.kind.${k}`)}</option>{/each}
    </select>
    {#if kind === 'voicePack'}
      <label for="{uid}-lang">{t('library.language')}</label>
      <select id="{uid}-lang" name="upload-language" bind:value={language} required>
        <option value="" disabled>{t('library.pick_language')}</option>
        {#each LANGS as l (l)}<option value={l}>{t(`lang.${l}`)}</option>{/each}
      </select>
    {/if}
    <label class="file">
      <span class="btn">{t('library.choose')}</span>
      <input
        bind:this={input}
        type="file"
        name="upload-file"
        accept={kind ? accept_for(kind) : undefined}
        disabled={!kind || (kind === 'voicePack' && !language)}
        multiple
        onchange={(e) => start(e.currentTarget.files)}
      />
    </label>
    <small class="muted hint">{kind ? t(`asset.types.${kind}`) : ''} · {t('library.max_size')}</small>
  </div>
  {#if uploads.length}
    <div class="list">
      {#each uploads as u (u.id)}
        <UploadProgress upload={u.upload} oncancel={() => u.cancel()} ondismiss={() => (uploads = uploads.filter((x) => x.id !== u.id))} />
      {/each}
    </div>
  {/if}
{/if}

<style>
  .uploader {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.75rem;
  }
  .uploader select {
    inline-size: auto;
    max-inline-size: 18rem;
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
  .file input:disabled {
    cursor: not-allowed;
  }
  .file:has(input:disabled) .btn {
    opacity: 0.5;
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
  .hint {
    flex-basis: 100%;
  }
  .list {
    display: grid;
    gap: 0.4rem;
    margin-block-start: 0.5rem;
  }
</style>
