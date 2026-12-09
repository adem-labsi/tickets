<script lang="ts">
  // Bank structure (US3): one tab per kind of thing the bank admin sets up.
  import { base } from '$app/paths';
  import { page } from '$app/state';
  import { session } from '$lib/auth/session.svelte';
  import { t } from '$lib/i18n/index.svelte';
  import Tabs from '$lib/ui/Tabs.svelte';

  let { children } = $props();

  const SECTIONS = ['branches', 'services', 'priorities', 'counters', 'users'] as const;
  const query = $derived(session.selected_branch_id ? `?branch=${encodeURIComponent(session.selected_branch_id)}` : '');
  const current = $derived(page.url.pathname.slice(`${base}/setup/`.length).split('/')[0] ?? '');
  const tabs = $derived(SECTIONS.map((id) => ({ id, label: t(`setup.tab.${id}`), href: `${base}/setup/${id}${query}` })));
</script>

<h1>{t('nav.setup')}</h1>
<Tabs {tabs} value={current} label={t('nav.setup')} />
{@render children()}
