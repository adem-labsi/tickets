// SPA only: every page depends on the signed-in user (research R2).
// Route guard (research R5, routes-and-roles.md "Navigation rules").
import { redirect } from '@sveltejs/kit';
import { base } from '$app/paths';
import { boot, branch_for, landing, safe_next, select_branch, session, verify } from '$lib/auth/session.svelte';
import { can_open, route_of } from '$lib/auth/permissions';
import { init_language } from '$lib/i18n/index.svelte';
import type { LayoutLoad } from './$types';

export const ssr = false;
export const prerender = false;

let language_ready = false;

export const load: LayoutLoad = async ({ url, fetch }) => {
  if (!language_ready) {
    init_language();
    language_ready = true;
  }
  await boot(fetch);

  const path = url.pathname.slice(base.length).replace(/\/+$/, '') || '/';

  if (path === '/login') {
    if (session.user) redirect(307, base + landing(session.user, url.searchParams.get('next'), branch_for(null)));
    return { shell: false, allowed: true };
  }

  if (!session.user || !(await verify(fetch))) {
    const next = path === '/' ? null : safe_next(path + url.search);
    redirect(307, `${base}/login${next ? `?next=${encodeURIComponent(next)}` : ''}`);
  }
  const user = session.user!;

  if (user.role === 'agent') {
    if (path !== '/agent') redirect(307, `${base}/agent`);
    select_branch(null);
    return { shell: false, allowed: true };
  }
  if (path === '/agent') redirect(307, `${base}/`);

  if (path === '/') redirect(307, base + landing(user, null, branch_for(null)));

  if (route_of(path)?.branch_scoped) {
    const from_url = url.searchParams.get('branch');
    const branch = branch_for(from_url);
    if (!branch) redirect(307, `${base}/no-branch`);
    if (String(branch) !== from_url) {
      const to = new URL(url);
      to.searchParams.set('branch', String(branch));
      redirect(307, to.pathname + to.search);
    }
    if (branch !== session.selected_branch_id) select_branch(branch);
  } else if (path === '/no-branch' && session.branches.length) {
    redirect(307, `${base}/`);
  } else if (!session.selected_branch_id) {
    // A page of the whole bank (/profile) opened directly: the header still follows the last
    // branch (or the first), as it would have when coming from the menu.
    const branch = branch_for(null);
    if (branch) select_branch(branch);
  }

  return { shell: true, allowed: can_open(user.role, path) };
};
