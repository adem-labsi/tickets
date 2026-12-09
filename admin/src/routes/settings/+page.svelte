<script lang="ts">
  // Settings (US4): the groups of settings.json, each with the settings it holds.
  import { base } from '$app/paths';
  import type { setting_definition } from '$lib/api/types';
  import { session } from '$lib/auth/session.svelte';
  import { localized, t } from '$lib/i18n/index.svelte';
  import { shown_definitions } from '$lib/settings/depends_on';
  import { load_schema } from '$lib/settings/form.svelte';
  import { groups_of, group_title } from '$lib/settings/groups';
  import { describe_error } from '$lib/setup/text';
  import Button from '$lib/ui/Button.svelte';

  let defs = $state<setting_definition[]>([]);
  let loaded = $state(false);
  let load_error = $state('');

  async function load() {
    try {
      defs = shown_definitions(await load_schema());
      load_error = '';
    } catch (e) {
      load_error = describe_error(e);
    }
    loaded = true;
  }
  $effect(() => {
    void load();
  });

  const groups = $derived(groups_of(defs));
  const query = $derived(session.selected_branch_id ? `?branch=${encodeURIComponent(session.selected_branch_id)}` : '');
</script>

<h1>{t('nav.settings')}</h1>
<p class="muted">{t('settings.intro')}</p>

{#if load_error}
  <p class="alert-error" role="alert">{load_error} <Button onclick={load}>{t('common.retry')}</Button></p>
{:else if !loaded}
  <p class="muted">{t('common.loading')}</p>
{:else}
  <ul class="groups">
    {#each groups as g (g.id)}
      <li class="card" data-group={g.id}>
        <a href="{base}/settings/{encodeURIComponent(g.id)}{query}"><strong>{group_title(g.id)}</strong></a>
        <p class="muted">{g.definitions.map((d) => localized(d.label)).join(' · ')}</p>
      </li>
    {/each}
  </ul>
{/if}

<style>
  .groups {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(18rem, 1fr));
    gap: 0.75rem;
  }
  .groups li {
    margin: 0;
  }
  .groups p {
    margin-block: 0.3rem 0;
    font-size: 0.9rem;
  }
</style>
