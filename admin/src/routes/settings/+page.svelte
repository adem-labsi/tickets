<script lang="ts">
  // Settings (US4): the groups of settings.json, each with the settings it holds.
  import { base } from '$app/paths';
  import type { SettingDefinition } from '$lib/api/types';
  import { session } from '$lib/auth/session.svelte';
  import { localized, t } from '$lib/i18n/index.svelte';
  import { shownDefinitions } from '$lib/settings/dependsOn';
  import { loadSchema } from '$lib/settings/form.svelte';
  import { groupsOf, groupTitle } from '$lib/settings/groups';
  import { describeError } from '$lib/setup/text';
  import Button from '$lib/ui/Button.svelte';

  let defs = $state<SettingDefinition[]>([]);
  let loaded = $state(false);
  let loadError = $state('');

  async function load() {
    try {
      defs = shownDefinitions(await loadSchema());
      loadError = '';
    } catch (e) {
      loadError = describeError(e);
    }
    loaded = true;
  }
  $effect(() => {
    void load();
  });

  const groups = $derived(groupsOf(defs));
  const query = $derived(session.selectedBranchId ? `?branch=${encodeURIComponent(session.selectedBranchId)}` : '');
</script>

<h1>{t('nav.settings')}</h1>
<p class="muted">{t('settings.intro')}</p>

{#if loadError}
  <p class="alert-error" role="alert">{loadError} <Button onclick={load}>{t('common.retry')}</Button></p>
{:else if !loaded}
  <p class="muted">{t('common.loading')}</p>
{:else}
  <ul class="groups">
    {#each groups as g (g.id)}
      <li class="card" data-group={g.id}>
        <a href="{base}/settings/{encodeURIComponent(g.id)}{query}"><strong>{groupTitle(g.id)}</strong></a>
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
