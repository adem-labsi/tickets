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
  import { branch_store } from '$lib/live/branch_store.svelte';
  import type { scope_t } from '$lib/settings/resolve';
  import ScopePicker from '$lib/settings/ScopePicker.svelte';
  import { say } from '$lib/setup/text';
  import { texts_form } from '$lib/texts/form.svelte';
  import { filter_rows, SCREENS, type screen_t, type text_level } from '$lib/texts/rows';
  import TextRowEditor from '$lib/texts/TextRowEditor.svelte';
  import Button from '$lib/ui/Button.svelte';
  import { toasts } from '$lib/ui/toast.svelte';

  const form = new texts_form();

  const level = $derived<text_level>(page.url.searchParams.get('scope') === 'branch' ? 'branch' : 'global');
  const branch_id = $derived(session.selected_branch_id);
  const may_edit = $derived(can(session.user?.role, 'texts.edit'));

  let query = $state('');
  let screen = $state<screen_t | ''>('');
  let changed_only = $state(false);

  $effect(() => {
    if (level === 'global' || branch_id) void form.load(level, branch_id);
  });

  // Someone else changed texts of this branch or the bank (R9).
  $effect(() => branch_store.on('texts', () => void form.changed()));

  const ready = $derived(form.loaded && form.level === level && (level === 'global' || form.branch_id === branch_id));
  const screens = $derived(SCREENS.filter((s) => form.rows.some((r) => r.screens.includes(s))));
  const rows = $derived(filter_rows(form.rows, { query, screen, changed_only }, form.level, form.edits));
  const pending = $derived(Object.keys(form.edits).length);

  function pick(next: scope_t) {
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
    else if (r === 'invalid' && !form.form_error) {
      requestAnimationFrame(() => document.querySelector('[data-text] [aria-invalid="true"]')?.scrollIntoView({ block: 'center' }));
    }
  }
</script>

<h1>{t('nav.texts')}</h1>
<p class="muted intro">{t('texts.intro')}</p>

{#if form.load_error}
  <p class="alert-error" role="alert">{say(form.load_error)} <Button onclick={() => form.load(level, branch_id)}>{t('common.retry')}</Button></p>
{:else if !ready}
  <p class="muted">{t('common.loading')}</p>
{:else}
  <ScopePicker scope={level} service_id={null} scopes={['global', 'branch']} branch={session.selected_branch} services={[]} disabled={form.dirty || form.saving} onchange={pick} />

  <div class="filters" role="search">
    <label class="search">
      <span>{t('common.search')}</span>
      <input type="search" name="text-search" bind:value={query} placeholder={t('texts.search_hint')} />
    </label>
    <label>
      <span>{t('texts.screen')}</span>
      <select name="text-screen" bind:value={screen}>
        <option value="">{t('texts.screen.all')}</option>
        {#each screens as s (s)}<option value={s}>{t(`texts.screen.${s}`)}</option>{/each}
      </select>
    </label>
    <label class="check"><input type="checkbox" name="text-changed" bind:checked={changed_only} /> {t('texts.changed_only')}</label>
    <span class="muted" data-testid="texts-shown" aria-live="polite">{t('texts.shown', { count: rows.length })}</span>
  </div>

  <form class="texts" novalidate onsubmit={save} data-testid="texts-form">
    {#if !may_edit}<p class="note" data-testid="texts-readonly">{t('texts.read_only')}</p>{/if}

    {#if form.conflicts.length}
      <div class="conflicts" role="alert" data-testid="texts-conflict">
        <p>{t('texts.conflict')}</p>
        <ul>
          {#each form.conflicts as key (key)}
            <li data-conflict={key}>
              <code>{key}</code>
              <Button variant="ghost" data-testid="keep-mine" onclick={() => form.keep_mine(key)}>{t('settings.conflict.keep')}</Button>
              <Button variant="ghost" data-testid="take-theirs" onclick={() => form.take_theirs(key)}>{t('settings.conflict.take')}</Button>
            </li>
          {/each}
        </ul>
      </div>
    {/if}

    {#each rows as row (row.key)}
      <TextRowEditor {row} {form} readonly={!may_edit} />
    {:else}
      <p class="muted" data-testid="texts-none">{t('common.no_results')}</p>
    {/each}

    {#if may_edit}
      <div class="bar">
        {#if form.form_error}<p class="alert-error" role="alert" data-testid="texts-error">{say(form.form_error)}</p>{/if}
        {#if form.invalid}<p class="error" data-testid="texts-invalid">{t('texts.fix_first')}</p>{/if}
        <span class="muted">{form.dirty ? t('settings.pending', { count: pending }) : t('settings.no_changes')}</span>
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
