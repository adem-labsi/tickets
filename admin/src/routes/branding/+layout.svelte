<script lang="ts">
  // The bank's look (US5): the look itself (name, logos, fonts, colours, with previews) and the
  // library of files it uses.
  import { base } from '$app/paths';
  import { page } from '$app/state';
  import { session } from '$lib/auth/session.svelte';
  import { t } from '$lib/i18n/index.svelte';
  import Tabs from '$lib/ui/Tabs.svelte';

  let { children } = $props();

  const query = $derived(session.selected_branch_id ? `?branch=${encodeURIComponent(session.selected_branch_id)}` : '');
  const current = $derived(page.url.pathname.replace(/\/+$/, '').endsWith('/library') ? 'library' : 'look');
  const tabs = $derived([
    { id: 'look', label: t('branding.tab.look'), href: `${base}/branding${query}` },
    { id: 'library', label: t('branding.tab.library'), href: `${base}/branding/library${query}` },
  ]);
</script>

<h1>{t('nav.branding')}</h1>
<Tabs {tabs} value={current} label={t('nav.branding')} />
{@render children()}
