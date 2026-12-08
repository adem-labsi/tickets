<script lang="ts">
  // App shell (US1): menu filtered by role, branch selector, language, user, sign-out,
  // server time. Agents and the sign-in page get no shell.
  import '../app.css';
  import { base } from '$app/paths';
  import { page } from '$app/state';
  import { menuFor } from '$lib/auth/permissions';
  import { session, signOut } from '$lib/auth/session.svelte';
  import { i18n, t } from '$lib/i18n/index.svelte';
  import { serverClock } from '$lib/time/serverClock';
  import { formatTime } from '$lib/time/format';
  import BranchSelector from '$lib/ui/BranchSelector.svelte';
  import LanguageSwitch from '$lib/ui/LanguageSwitch.svelte';
  import Toast from '$lib/ui/Toast.svelte';

  let { data, children } = $props();

  /** Default page of a menu section. */
  const START: Record<string, string> = { '/setup': '/setup/branches' };

  const menu = $derived(menuFor(session.user?.role));
  const branchQuery = $derived(session.selectedBranchId ? `?branch=${encodeURIComponent(session.selectedBranchId)}` : '');
  const path = $derived(page.url.pathname.slice(base.length) || '/');
  const timeZone = $derived(session.selectedBranch?.timezone ?? session.branches[0]?.timezone ?? 'UTC');

  let now = $state(serverClock.now());
  $effect(() => {
    const timer = setInterval(() => (now = serverClock.now()), 1000);
    return () => clearInterval(timer);
  });
</script>

<svelte:head><title>{t('app.title')}</title></svelte:head>

{#if data.shell}
  <div class="shell">
    <header class="top">
      <strong class="brand">{t('app.title')}</strong>
      <BranchSelector />
      <div class="spacer"></div>
      <LanguageSwitch />
      {#if session.user}
        <span class="user" title={t('shell.signedInAs', { name: session.user.displayName })}>
          <bdi>{session.user.displayName}</bdi> <span class="muted">· {t(`role.${session.user.role}`)}</span>
        </span>
        <button type="button" class="signout" onclick={() => signOut()}>{t('shell.signOut')}</button>
      {/if}
    </header>

    <nav class="side" aria-label={t('nav.menu')}>
      <ul>
        {#each menu as item (item.path)}
          {@const href = `${base}${START[item.path] ?? item.path}${item.branchScoped ? branchQuery : ''}`}
          {@const active = path === item.path || path.startsWith(item.path + '/')}
          <li><a {href} data-route={item.path} class:active aria-current={active ? 'page' : undefined}>{t(item.label)}</a></li>
        {/each}
      </ul>
    </nav>

    <main>
      {#if data.allowed}
        {@render children()}
      {:else}
        <section class="card blocked" data-testid="not-allowed">
          <h1>{t('notAllowed.title')}</h1>
          <p>{t('notAllowed.body')}</p>
          <a href="{base}/">{t('notAllowed.home')}</a>
        </section>
      {/if}
    </main>

    <footer class="bottom muted">
      {t('shell.serverTime')} : <span class="num" data-testid="server-time">{formatTime(now, timeZone, i18n.lang, true)}</span>
    </footer>
  </div>
{:else}
  {@render children()}
{/if}

<Toast />

<style>
  .shell {
    display: grid;
    grid-template-columns: 14rem 1fr;
    grid-template-rows: auto 1fr auto;
    grid-template-areas: 'top top' 'side main' 'side bottom';
    min-block-size: 100vh;
  }
  .top {
    grid-area: top;
    display: flex;
    align-items: center;
    gap: 1rem;
    padding-block: 0.5rem;
    padding-inline: 1rem;
    background: var(--surface);
    border-block-end: 1px solid var(--border);
  }
  .brand {
    font-size: 1.05rem;
  }
  .spacer {
    flex: 1;
  }
  .signout {
    border: 1px solid var(--border);
    background: var(--surface);
    border-radius: var(--radius);
    padding-block: 0.25rem;
    padding-inline: 0.7rem;
    cursor: pointer;
  }
  .side {
    grid-area: side;
    background: var(--surface);
    border-inline-end: 1px solid var(--border);
    padding-block: 0.75rem;
  }
  .side ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .side a {
    display: block;
    padding-block: 0.45rem;
    padding-inline: 1rem;
    color: var(--text);
    text-decoration: none;
    border-inline-start: 3px solid transparent;
  }
  .side a:hover {
    background: var(--surface-2);
  }
  .side a.active {
    border-inline-start-color: var(--primary);
    background: var(--surface-2);
    font-weight: 600;
  }
  main {
    grid-area: main;
    padding: 1.25rem;
    min-inline-size: 0;
  }
  .bottom {
    grid-area: bottom;
    padding-block: 0.4rem;
    padding-inline: 1.25rem;
    font-size: 0.85rem;
  }
  .blocked {
    max-inline-size: 36rem;
  }
</style>
