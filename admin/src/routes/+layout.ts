// SPA only: every page depends on the signed-in user (research R2).
// Route guard (research R5, routes-and-roles.md "Navigation rules").
import { redirect } from '@sveltejs/kit';
import { base } from '$app/paths';
import { boot, branchFor, landing, safeNext, selectBranch, session, verify } from '$lib/auth/session.svelte';
import { canOpen, routeOf } from '$lib/auth/permissions';
import { initLanguage } from '$lib/i18n/index.svelte';
import type { LayoutLoad } from './$types';

export const ssr = false;
export const prerender = false;

let languageReady = false;

export const load: LayoutLoad = async ({ url, fetch }) => {
  if (!languageReady) {
    initLanguage();
    languageReady = true;
  }
  await boot(fetch);

  const path = url.pathname.slice(base.length).replace(/\/+$/, '') || '/';

  if (path === '/login') {
    if (session.user) redirect(307, base + landing(session.user, url.searchParams.get('next'), branchFor(null)));
    return { shell: false, allowed: true };
  }

  if (!session.user || !(await verify(fetch))) {
    const next = path === '/' ? null : safeNext(path + url.search);
    redirect(307, `${base}/login${next ? `?next=${encodeURIComponent(next)}` : ''}`);
  }
  const user = session.user!;

  if (user.role === 'agent') {
    if (path !== '/agent') redirect(307, `${base}/agent`);
    selectBranch(null);
    return { shell: false, allowed: true };
  }
  if (path === '/agent') redirect(307, `${base}/`);

  if (path === '/') redirect(307, base + landing(user, null, branchFor(null)));

  if (routeOf(path)?.branchScoped) {
    const fromUrl = url.searchParams.get('branch');
    const branch = branchFor(fromUrl);
    if (!branch) redirect(307, `${base}/no-branch`);
    if (branch !== fromUrl) {
      const to = new URL(url);
      to.searchParams.set('branch', branch);
      redirect(307, to.pathname + to.search);
    }
    if (branch !== session.selectedBranchId) selectBranch(branch);
  } else if (path === '/no-branch' && session.branches.length) {
    redirect(307, `${base}/`);
  } else if (!session.selectedBranchId) {
    // A page of the whole bank (/profile) opened directly: the header still follows the last
    // branch (or the first), as it would have when coming from the menu.
    const branch = branchFor(null);
    if (branch) selectBranch(branch);
  }

  return { shell: true, allowed: canOpen(user.role, path) };
};
