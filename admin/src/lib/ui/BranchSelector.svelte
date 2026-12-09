<script lang="ts">
  // Hidden when the user reaches one branch only (US1 AS3; one-branch servers).
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import { page } from '$app/state';
  import { session } from '$lib/auth/session.svelte';
  import { route_of } from '$lib/auth/permissions';
  import { localized, t } from '$lib/i18n/index.svelte';

  /** Isolate a name like <bdi> does, since <option> holds text only (research R6). */
  const FSI = String.fromCharCode(0x2068);
  const PDI = String.fromCharCode(0x2069);
  const isolate = (s: string) => FSI + s + PDI;

  function change(id: string) {
    const path = page.url.pathname.slice(base.length) || '/';
    const stay = !!route_of(path)?.branch_scoped;
    // On the same page, keep its other parameters (the settings level, a filter…).
    const query = new URLSearchParams(stay ? page.url.searchParams : undefined);
    query.set('branch', id);
    void goto(`${base}${stay ? path : '/live'}?${query}`);
  }
</script>

{#if session.branches.length > 1}
  <label class="branch">
    <span>{t('shell.branch')}</span>
    <select name="branch" value={session.selected_branch_id} onchange={(e) => change(e.currentTarget.value)}>
      {#each session.branches as b (b.id)}
        <option value={b.id}>{isolate(localized(b.name))}</option>
      {/each}
    </select>
  </label>
{:else if session.selected_branch}
  <span class="branch single"><bdi>{localized(session.selected_branch.name)}</bdi></span>
{/if}

<style>
  .branch {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
  }
  select {
    inline-size: auto;
    min-inline-size: 12rem;
    padding-block: 0.25rem;
  }
  .single {
    font-weight: 600;
  }
</style>
