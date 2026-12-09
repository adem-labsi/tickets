<script lang="ts">
  // A form in a dialog: Enter submits, the dialog stays open until `onsubmit` says it is done,
  // and a message about the whole form shows above the buttons. What was typed is kept on
  // error (Principle II: an unreachable server loses nothing).
  import type { Snippet } from 'svelte';
  import Dialog from './Dialog.svelte';
  import Button from './Button.svelte';
  import { t } from '$lib/i18n/index.svelte';

  interface props {
    open: boolean;
    title: string;
    submit_label?: string;
    /** Resolve true to close the dialog. */
    onsubmit: () => Promise<boolean> | boolean;
    form_error?: string;
    wide?: boolean;
    testid?: string;
    children: Snippet;
  }
  let { open = $bindable(), title, submit_label, onsubmit, form_error = '', wide = false, testid, children }: props = $props();
  let busy = $state(false);

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    busy = true;
    try {
      if (await onsubmit()) open = false;
    } finally {
      busy = false;
    }
  }
</script>

<Dialog bind:open {title} {wide}>
  <form novalidate onsubmit={submit} data-testid={testid}>
    {@render children()}
    {#if form_error}<p class="err" role="alert" data-testid="form-error">{form_error}</p>{/if}
    <div class="actions">
      <Button onclick={() => (open = false)} disabled={busy}>{t('common.cancel')}</Button>
      <Button type="submit" variant="primary" {busy} data-testid="form-submit">{submit_label ?? t('common.save')}</Button>
    </div>
  </form>
</Dialog>

<style>
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
    padding-block-start: 0.75rem;
    border-block-start: 1px solid var(--border);
  }
  .err {
    color: var(--danger);
    background: var(--danger-bg);
    padding: 0.5rem 0.75rem;
    border-radius: var(--radius);
  }
</style>
