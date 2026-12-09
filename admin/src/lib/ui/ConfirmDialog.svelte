<script lang="ts">
  // Confirmation that names what is affected (FR-005). Errors stay in the dialog.
  import Dialog from './Dialog.svelte';
  import Button from './Button.svelte';
  import { t } from '$lib/i18n/index.svelte';

  interface props {
    open: boolean;
    title: string;
    message: string;
    /** What the action touches, shown as a list (names are isolated with <bdi>). */
    affected?: string[];
    confirm_label?: string;
    danger?: boolean;
    irreversible?: boolean;
    /** May throw: the error text is shown and the dialog stays open. */
    onconfirm: () => unknown | Promise<unknown>;
    oncancel?: () => void;
    describe_error?: (e: unknown) => string;
  }
  let {
    open = $bindable(),
    title,
    message,
    affected = [],
    confirm_label,
    danger = false,
    irreversible = false,
    onconfirm,
    oncancel,
    describe_error = () => t('error.generic'),
  }: props = $props();

  let busy = $state(false);
  let error = $state('');

  $effect(() => {
    if (open) error = '';
  });

  async function confirm() {
    busy = true;
    error = '';
    try {
      await onconfirm();
      open = false;
    } catch (e) {
      error = describe_error(e);
    } finally {
      busy = false;
    }
  }
</script>

<Dialog bind:open {title} onclose={oncancel}>
  <p>{message}</p>
  {#if affected.length}
    <ul class="affected">
      {#each affected as a (a)}<li><bdi>{a}</bdi></li>{/each}
    </ul>
  {/if}
  {#if irreversible}<p class="muted">{t('common.irreversible')}</p>{/if}
  {#if error}<p class="err" role="alert">{error}</p>{/if}
  {#snippet footer()}
    <Button onclick={() => (open = false)} disabled={busy}>{t('common.cancel')}</Button>
    <Button variant={danger ? 'danger' : 'primary'} {busy} onclick={confirm}>{confirm_label ?? t('common.confirm')}</Button>
  {/snippet}
</Dialog>

<style>
  .affected {
    margin-block: 0.5rem;
    padding-inline-start: 1.25rem;
    font-weight: 600;
  }
  .err {
    color: var(--danger);
    background: var(--danger-bg);
    padding: 0.5rem 0.75rem;
    border-radius: var(--radius);
  }
</style>
