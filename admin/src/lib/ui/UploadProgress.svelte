<script lang="ts">
  // One upload in progress (research R13): file name, progress, cancel while sending, and the
  // reason when it failed.
  import type { upload_progress_state } from '$lib/api/upload';
  import { t } from '$lib/i18n/index.svelte';
  import { say } from '$lib/setup/text';
  import Button from './Button.svelte';

  interface props {
    upload: upload_progress_state;
    oncancel?: () => void;
    ondismiss?: () => void;
  }
  let { upload, oncancel, ondismiss }: props = $props();

  const active = $derived(upload.state === 'checking' || upload.state === 'sending');
  const percent = $derived(Math.round(upload.progress * 100));
</script>

<div class="upload" data-testid="upload" data-state={upload.state} role="group" aria-label={upload.file.name}>
  <span class="name"><bdi>{upload.file.name}</bdi></span>
  {#if active}
    <progress max="100" value={upload.state === 'checking' ? undefined : percent} aria-label={t('upload.progress', { name: upload.file.name })}></progress>
    <span class="muted" aria-live="polite">{upload.state === 'checking' ? t('upload.checking') : t('upload.percent', { percent })}</span>
    {#if oncancel}<Button variant="ghost" data-testid="upload-cancel" onclick={oncancel}>{t('common.cancel')}</Button>{/if}
  {:else if upload.state === 'done'}
    <span class="ok" role="status">{t('upload.done')}</span>
  {:else if upload.state === 'cancelled'}
    <span class="muted" role="status">{t('upload.cancelled')}</span>
  {:else if upload.issues.length > 1}
    <!-- Every problem of the file at once (a voice pack lists each missing recording). -->
    <div class="err issues" role="alert" data-testid="upload-error">
      <span>{t('upload.issues', { count: upload.issues.length })}</span>
      <ul>
        {#each upload.issues as issue, i (i)}<li data-testid="upload-issue">{say(issue)}</li>{/each}
      </ul>
    </div>
  {:else}
    <span class="err" role="alert" data-testid="upload-error">{say(upload.error) || t('error.generic')}</span>
  {/if}
  {#if !active && ondismiss}<Button variant="ghost" onclick={ondismiss} aria-label={t('common.dismiss')}>×</Button>{/if}
</div>

<style>
  .upload {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 0.75rem;
    padding-block: 0.4rem;
    padding-inline: 0.6rem;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
  }
  .name {
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  progress {
    inline-size: 10rem;
  }
  .ok {
    color: var(--success);
  }
  .err {
    color: var(--danger);
  }
  .issues {
    flex-basis: 100%;
    order: 1;
  }
  .issues ul {
    margin: 0.2rem 0 0;
    padding-inline-start: 1.1rem;
  }
</style>
