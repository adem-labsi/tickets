<script lang="ts">
  // A page of settings with live previews (US7: kiosk, ticket): the settings of some groups at
  // bank or branch level through the settings form, next to previews that follow unsaved edits.
  // The level is in the URL (`?scope=branch`).
  import type { Snippet } from 'svelte';
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import { page } from '$app/state';
  import { session } from '$lib/auth/session.svelte';
  import { t } from '$lib/i18n/index.svelte';
  import { settings_form as form_state } from '$lib/settings/form.svelte';
  import type { scope_t } from '$lib/settings/resolve';
  import ScopePicker from '$lib/settings/ScopePicker.svelte';
  import SettingsForm from '$lib/settings/SettingsForm.svelte';
  import { say } from '$lib/setup/text';
  import Button from '$lib/ui/Button.svelte';
  import type { preview_data } from './model';
  import { preview_source } from './source.svelte';

  interface props {
    /** Page path, for the level in the URL (`/kiosk`). */
    path: string;
    /** Settings groups shown, in order. */
    groups: string[];
    intro: string;
    previews: Snippet<[preview_data]>;
  }
  let { path, groups, intro, previews }: props = $props();

  const form = new form_state();
  const source = preview_source(form);

  const scope = $derived<scope_t>(page.url.searchParams.get('scope') === 'branch' ? 'branch' : 'global');
  const branch_id = $derived(session.selected_branch_id);
  const definitions = $derived(groups.flatMap((g) => form.definitions.filter((d) => d.group === g)));
  const scopes = $derived((['global', 'branch'] as scope_t[]).filter((s) => definitions.some((d) => d.scopes.includes(s))));

  const target = $derived.by(() => {
    if (scope === 'global') return { scope, scope_id: null, branch_id };
    return branch_id ? { scope, scope_id: branch_id, branch_id } : null;
  });

  $effect(() => {
    if (target) void form.load(target);
  });

  function pick(next: scope_t) {
    const q = new URLSearchParams(page.url.searchParams);
    if (next === 'global') q.delete('scope');
    else q.set('scope', next);
    const s = q.toString();
    void goto(`${base}${path}${s ? `?${s}` : ''}`, { replaceState: true, keepFocus: true, noScroll: true });
  }
</script>

<p class="muted">{intro}</p>

{#if form.load_error}
  <p class="alert-error" role="alert">{say(form.load_error)} <Button onclick={() => target && form.load(target)}>{t('common.retry')}</Button></p>
{:else if !form.loaded}
  <p class="muted">{t('common.loading')}</p>
{:else}
  <div class="layout">
    <section class="edit">
      <ScopePicker {scope} service_id={null} {scopes} branch={session.selected_branch} services={[]} disabled={form.dirty || form.saving} onchange={(s) => pick(s)} />
      {#if target && form.scope === target.scope && form.scope_id === target.scope_id}
        <SettingsForm {form} {definitions} assets={source.assets} />
      {:else}
        <p class="muted">{t('common.loading')}</p>
      {/if}
    </section>

    <aside class="previews" aria-label={t('preview.title')}>
      <h2>{t('preview.title')}</h2>
      <p class="muted small">{form.dirty ? t('preview.unsaved') : t('preview.saved')}</p>
      {@render previews(source.data)}
    </aside>
  </div>
{/if}

<style>
  .layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 30rem);
    gap: 1.5rem;
    align-items: start;
  }
  @media (max-width: 1100px) {
    .layout {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .previews {
    position: sticky;
    inset-block-start: 0.5rem;
    max-block-size: calc(100vh - 1rem);
    overflow-y: auto;
    padding-inline-end: 0.25rem;
    display: grid;
    gap: 1rem;
  }
  .previews h2 {
    margin: 0;
    font-size: 1.1rem;
  }
  .small {
    margin: 0;
    font-size: 0.85rem;
  }
</style>
