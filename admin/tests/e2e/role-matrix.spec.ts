// SC-007: for every role, the menu and every page of routes-and-roles.md follow permissions.ts.
// Later stories extend this file with their action buttons.
import { can, can_edit_asset_kind, can_edit_setting, can_open, menu_for } from '../../src/lib/auth/permissions';
import { expect, login_as, MOCK, test, USERS, type username, api_of } from './fixtures';

const ROUTES = [
  '/live', '/setup/branches', '/setup/services', '/setup/priorities', '/setup/counters', '/setup/users',
  '/settings', '/branding', '/branding/library', '/texts', '/kiosk', '/ticket', '/displays', '/ads',
  '/playlists', '/voice', '/stats', '/audit', '/profile',
];

for (const username of ['viewer', 'manager', 'admin', 'super'] as username[]) {
  const role = USERS[username].role;
  test(`role matrix: ${username} (${role})`, async ({ page }) => {
    await login_as(page, username, 'live');
    await expect(page.locator('nav [data-route="/live"]')).toBeVisible();
    const menu = await page.locator('nav [data-route]').evaluateAll((els) => els.map((e) => e.getAttribute('data-route')));
    expect(menu).toEqual(menu_for(role).map((r) => r.path));

    for (const route of ROUTES) {
      await page.goto(route.slice(1));
      await expect(page.locator('main')).toBeVisible();
      const blocked = page.getByTestId('not-allowed');
      if (can_open(role, route)) await expect(blocked, `${role} ${route}`).toHaveCount(0);
      else await expect(blocked, `${role} ${route}`).toBeVisible();
    }

    // US3: create/edit/delete on every setup page; only a superadmin may grant admin roles.
    if (can(role, 'setup.edit')) {
      for (const tab of ['branches', 'services', 'priorities', 'counters', 'users']) {
        await page.goto(`setup/${tab}?branch=br_central`);
        await expect(page.getByTestId('setup-new'), `${role} ${tab}`).toBeVisible();
      }
      await page.getByTestId('setup-new').click();
      await expect(page.locator('[data-testid=user-form] select[name=role]')).toBeVisible();
      const admin_roles = page.locator('[data-testid=user-form] select[name=role] option[value=bank_admin], [data-testid=user-form] select[name=role] option[value=superadmin]');
      await expect(admin_roles, `${role} grant admin roles`).toHaveCount(can(role, 'user.grantAdmin') ? 2 : 0);
      await page.keyboard.press('Escape');
    }

    // US4: every staff role reads settings, admins save them; the bank's look is superadmin's (CR-6).
    await page.goto('settings/missed_call?branch=br_central');
    await expect(page.getByTestId('settings-form')).toBeVisible();
    const policy = page.locator('[name="missed_call.policy"]');
    if (can(role, 'settings.edit')) await expect(policy, `${role} settings edit`).toBeEnabled();
    else await expect(policy, `${role} settings edit`).toBeDisabled();
    await expect(page.getByTestId('settings-save'), `${role} settings save`).toHaveCount(can(role, 'settings.edit') ? 1 : 0);
    await page.goto('settings/brand?branch=br_central');
    await expect(page.getByTestId('settings-form')).toBeVisible();
    const brand_name = page.locator('[name="brand.name.fr"]');
    if (can_edit_setting(role, { edit_role: 'superadmin' })) await expect(brand_name, `${role} brand`).toBeEnabled();
    else await expect(brand_name, `${role} brand`).toBeDisabled();

    // US5: the look is read only below superadmin; the library offers the kinds the role may change.
    if (can_open(role, '/branding')) {
      await page.goto('branding?branch=br_central');
      await expect(page.getByTestId('settings-form')).toBeVisible();
      const primary = page.locator('[name="theme.primary"]');
      if (can_edit_setting(role, { edit_role: 'superadmin' })) await expect(primary, `${role} theme`).toBeEnabled();
      else await expect(primary, `${role} theme`).toBeDisabled();
      await expect(page.getByTestId('branding-readonly'), `${role} branding note`).toHaveCount(can(role, 'branding.edit') ? 0 : 1);

      const { items: defs } = await (await api_of(page).get('/settings/schema')).json();
      await page.goto('branding/library?branch=br_central');
      await expect(page.locator('[data-kind=logo]')).toBeVisible();
      const kinds = ['logo', 'logoMono', 'background', 'font', 'ticketLogo', 'icon', 'voicePack'] as const;
      const offered = await page.locator('select[name=upload-kind] option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
      expect(offered, `${role} upload kinds`).toEqual(kinds.filter((k) => can_edit_asset_kind(role, k, defs)));
    }

    // US6: every staff role reads the customer texts, admins change them.
    await page.goto('texts?branch=br_central');
    await expect(page.getByTestId('texts-form')).toBeVisible();
    const now_serving = page.locator('[name="tv.now_serving.fr"]');
    if (can(role, 'texts.edit')) await expect(now_serving, `${role} texts edit`).not.toHaveAttribute('readonly');
    else await expect(now_serving, `${role} texts edit`).toHaveAttribute('readonly', '');
    await expect(page.getByTestId('texts-save'), `${role} texts save`).toHaveCount(can(role, 'texts.edit') ? 1 : 0);

    // US7: admins set the kiosk and the ticket; the printed logo is superadmin's (CR-6).
    if (can_open(role, '/kiosk')) {
      await page.goto('kiosk?branch=br_central');
      await expect(page.getByTestId('settings-form')).toBeVisible();
      await expect(page.getByTestId('kiosk-preview')).toBeVisible();
      const template = page.locator('[name="kiosk.template"]');
      if (can(role, 'settings.edit')) await expect(template, `${role} kiosk edit`).toBeEnabled();
      else await expect(template, `${role} kiosk edit`).toBeDisabled();
    }
    if (can_open(role, '/ticket')) {
      await page.goto('ticket?branch=br_central');
      await expect(page.getByTestId('settings-form')).toBeVisible();
      await expect(page.getByTestId('ticket-preview')).toBeVisible();
      const qr = page.locator('[name="ticket.qr_content"]');
      if (can(role, 'settings.edit')) await expect(qr, `${role} ticket edit`).toBeEnabled();
      else await expect(qr, `${role} ticket edit`).toBeDisabled();
      const logo = page.locator('[name="ticket.logo"]');
      if (can_edit_setting(role, { edit_role: 'superadmin' })) await expect(logo, `${role} ticket logo`).toBeEnabled();
      else await expect(logo, `${role} ticket logo`).toBeDisabled();
    }

    // US8: managers and above manage the TVs, the ads and the playlists.
    if (can(role, 'displays.edit')) {
      await page.goto('displays?branch=br_central');
      await expect(page.locator('tr', { has: page.locator('[data-display="dsp_hall"]') }).getByTestId('edit'), `${role} displays edit`).toBeVisible();
    }
    if (can(role, 'ads.edit')) {
      await page.goto('ads?branch=br_central');
      await expect(page.locator('input[name=ad-file]'), `${role} ads upload`).toHaveCount(1);
      await expect(page.getByTestId('ad-delete').first(), `${role} ads delete`).toBeVisible();
      await page.goto('playlists?branch=br_central');
      await expect(page.getByTestId('playlist-new'), `${role} playlists new`).toBeVisible();
    }

    // US9: the voice page uploads a pack per language for those who may change voices.
    if (can_open(role, '/voice')) {
      const { items: defs } = await (await api_of(page).get('/settings/schema')).json();
      await page.goto('voice?branch=br_central');
      await expect(page.locator('[data-testid=voice-lang]')).toHaveCount(3);
      const may_upload = can(role, 'voice.edit') && can_edit_asset_kind(role, 'voicePack', defs);
      await expect(page.locator('input[name=voice-file]'), `${role} voice upload`).toHaveCount(may_upload ? 3 : 0);
    }

    // US10: every staff role reads statistics; per-agent figures are for bank admins and above.
    await page.goto('stats?branch=br_central');
    await expect(page.getByTestId('stats-summary')).toBeVisible();
    await expect(page.locator('select[name=by] option[value=agent]'), `${role} stats by agent`).toHaveCount(can(role, 'stats.byAgent') ? 1 : 0);
    await expect(page.locator('select[name=scope]'), `${role} stats all branches`).toHaveCount(USERS[username].branches.length > 1 ? 1 : 0);

    // US11: managers and above read the audit log; the user list feeds its filter for admins.
    if (can(role, 'audit.view')) {
      await page.goto('audit?branch=br_central');
      await expect(page.getByTestId('audit-list'), `${role} audit`).toBeVisible();
      const listed_user = page.getByTestId('audit-filters').locator('select[name=user] option[value=usr_viewer]');
      await expect(listed_user, `${role} audit users`).toHaveCount(can(role, 'setup.edit') ? 1 : 0);
    }

    // US12: bank admins and above export and import the client profile; below superadmin a
    // file that changes the bank's look is refused, and the page says so up front (CR-6).
    if (can_open(role, '/profile')) {
      await page.goto('profile');
      await expect(page.getByTestId('profile-export'), `${role} profile export`).toHaveCount(can(role, 'profile.export') ? 1 : 0);
      await expect(page.locator('input[name=profile-file]'), `${role} profile import`).toHaveCount(can(role, 'profile.import') ? 1 : 0);
      await expect(page.getByTestId('profile-look-note'), `${role} profile look`).toHaveCount(can_edit_setting(role, { edit_role: 'superadmin' }) ? 0 : 1);
    }

    // US2: cancel and reset on the live view.
    const res = await fetch(`${MOCK}/tickets`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ branch_id: 'br_central', service_id: 'svc_cash' }),
    });
    const { number } = await res.json();
    await page.goto('live?branch=br_central');
    // The simulator keeps adding tickets, so look only at the row of the one made here.
    const own_row = page.locator('tr', { has: page.getByTestId('ticket-number').getByText(number, { exact: true }) });
    await expect(own_row).toBeVisible();
    await expect(own_row.getByTestId('cancel-ticket'), `${role} cancel`).toHaveCount(can(role, 'ticket.cancel') ? 1 : 0);
    await expect(page.getByTestId('reset-queue').first(), `${role} reset`).toHaveCount(can(role, 'queue.reset') ? 1 : 0);
  });
}

test('role matrix: agent reaches only /agent', async ({ page }) => {
  await login_as(page, 'agent1', 'live');
  for (const route of ROUTES) {
    await page.goto(route.slice(1));
    await expect(page, route).toHaveURL(/\/admin\/agent$/);
  }
});
