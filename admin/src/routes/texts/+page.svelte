<script lang="ts">
  // Customer texts (US6, FR-026..FR-028): every text of the server's catalog, for the whole
  // bank or the selected branch (`?scope=branch`), with search, a screen filter and "changed
  // only". All edits are saved in one PATCH /texts; the server's issues land on `key.<lang>`.
  // Someone else's change re-reads the texts and names the ones being edited here (R9).
  // Read only without `texts.edit`.
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import { page } from '$app/state';
  import { can } from '$lib/auth/permissions';
  import { session } from '$lib/auth/session.svelte';
  import { t } from '$lib/i18n/index.svelte';
  import { branchStore } from '$lib/live/branchStore.svelte';
  import type { Scope } from '$lib/settings/resolve';
  import ScopePicker from '$lib/settings/ScopePicker.svelte';
  import { say } from '$lib/setup/text';
  import { TextsForm } from '$lib/texts/form.svelte';
  import { filterRows, SCREENS, type Screen, type TextLevel } from '$lib/texts/rows';
  import TextRowEditor from '$lib/texts/TextRowEditor.svelte';
  import Button from '$lib/ui/Button.svelte';
  import { toasts } from '$lib/ui/toast.svelte';

  const form = new TextsForm();

  const level = $derived<TextLevel>(page.url.searchParams.get('scope') === 'branch' ? 'branch' : 'global');
  const branchId = $derived(session.selectedBranchId);
  const mayEdit = $derived(can(session.user?.role, 'texts.edit'));

  let query = $state('');
  let screen = $state<Screen | ''>('');
  let changedOnly = $state(false);

  $effect(() => {
    if (level === 'global' || branchId) void form.load(level, branchId);
  });

  // Someone else changed texts of this branch or the bank (R9).
  $effect(() => branchStore.on('texts.changed', (keys) => void form.changed(keys)));

  const ready = $derived(form.loaded && form.level === level && (level === 'global' || form.branchId === branchId));
  const screens = $derived(SCREENS.filter((s) => form.rows.some((r) => r.screens.includes(s))));
  const rows = $derived(filterRows(form.rows, { query, screen, changedOnly }, form.level, form.edits));
  const pending = $derived(Object.keys(form.edits).length);

  function pick(next: Scope) {
    const q = new URLSearchParams(page.url.searchParams);
    if (next === 'branch') q.set('scope', 'branch');
    else q.delete('scope');
    const s = q.toString();
    void goto(`${base}/texts${s ? `?${s}` : ''}`, { replaceState: true, keepFocus: true, noScroll: true });
  }

  async function save(e: SubmitEvent) {
    e.preventDefault();
    const r = await form.save();
    if (r === 'saved') toasts.push('success', t('texts.saved'));
    else if (r === 'invalid' && !form.formError) {
      requestAnimationFrame(() => document.querySelector('[data-text] [aria-invalid="true"]')?.scrollIntoView({ block: 'center' }));
    }
  }
</script>

<h1>{t('nav.texts')}</h1>
<p class="muted intro">{t('texts.intro')}</p>

{#if form.loadError}
  <p class="alert-error" role="alert">{say(form.loadError)} <Button onclick={() => form.load(level, branchId)}>{t('common.retry')}</Button></p>
{:else if !ready}
  <p class="muted">{t('common.loading')}</p>
{:else}
  <ScopePicker scope={level} serviceId={null} scopes={['global', 'branch']} branch={session.selectedBranch} services={[]} disabled={form.dirty || form.saving} onchange={pick} />

  <div class="filters" role="search">
    <label class="search">
      <span>{t('common.search')}</span>
      <input type="search" name="text-search" bind:value={query} placeholder={t('texts.searchHint')} />
    </label>
    <label>
      <span>{t('texts.screen')}</span>
      <select name="text-screen" bind:value={screen}>
        <option value="">{t('texts.screen.all')}</option>
        {#each screens as s (s)}<option value={s}>{t(`texts.screen.${s}`)}</option>{/each}
      </select>
    </label>
    <label class="check"><input type="checkbox" name="text-changed" bind:checked={changedOnly} /> {t('texts.changedOnly')}</label>
    <span class="muted" data-testid="texts-shown" aria-live="polite">{t('texts.shown', { count: rows.length })}</span>
  </div>

  <form class="texts" novalidate onsubmit={save} data-testid="texts-form">
    {#if !mayEdit}<p class="note" data-testid="texts-readonly">{t('texts.readOnly')}</p>{/if}

    {#if form.conflicts.length}
      <div class="conflicts" role="alert" data-testid="texts-conflict">
        <p>{t('texts.conflict')}</p>
        <ul>
          {#each form.conflicts as key (key)}
            <li data-conflict={key}>
              <code>{key}</code>
              <Button variant="ghost" data-testid="keep-mine" onclick={() => form.keepMine(key)}>{t('settings.conflict.keep')}</Button>
              <Button variant="ghost" data-testid="take-theirs" onclick={() => form.takeTheirs(key)}>{t('settings.conflict.take')}</Button>
            </li>
          {/each}
        </ul>
      </div>
    {/if}

    {#each rows as row (row.key)}
      <TextRowEditor {row} {form} readonly={!mayEdit} />
    {:else}
      <p class="muted" data-testid="texts-none">{t('common.noResults')}</p>
    {/each}

    {#if mayEdit}
      <div class="bar">
        {#if form.formError}<p class="alert-error" role="alert" data-testid="texts-error">{say(form.formError)}</p>{/if}
        {#if form.invalid}<p class="error" data-testid="texts-invalid">{t('texts.fixFirst')}</p>{/if}
        <span class="muted">{form.dirty ? t('settings.pending', { count: pending }) : t('settings.noChanges')}</span>
        <Button type="button" disabled={!form.dirty || form.saving} onclick={() => form.cancel()} data-testid="texts-cancel">{t('common.cancel')}</Button>
        <Button type="submit" variant="primary" disabled={!form.dirty || form.saving || form.invalid} data-testid="texts-save">{form.saving ? t('settings.saving') : t('common.save')}</Button>
      </div>
    {/if}
  </form>
{/if}

<style>
  .intro {
    margin-block: 0 1rem;
  }
  .filters {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 0.6rem 1rem;
    margin-block-end: 0.75rem;
  }
  .filters label {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .filters .search input {
    min-inline-size: 18rem;
  }
  .filters .check {
    flex-direction: row;
    align-items: center;
    gap: 0.4rem;
  }
  .note {
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding-block: 0.5rem;
    padding-inline: 0.75rem;
  }
  .conflicts {
    border: 1px solid var(--warning);
    background: var(--warning-bg);
    border-radius: var(--radius);
    padding-block: 0.5rem;
    padding-inline: 0.75rem;
    margin-block-end: 0.75rem;
  }
  .conflicts p {
    margin-block: 0 0.4rem;
    font-weight: 600;
  }
  .conflicts ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .conflicts li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  .bar {
    position: sticky;
    inset-block-end: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 0.6rem;
    padding-block: 0.6rem;
    background: var(--bg);
    border-block-start: 1px solid var(--border);
    margin-block-start: 0.5rem;
  }
  .bar .alert-error,
  .bar .error {
    flex-basis: 100%;
    margin: 0;
  }
  .error {
    color: var(--danger);
  }
</style>
