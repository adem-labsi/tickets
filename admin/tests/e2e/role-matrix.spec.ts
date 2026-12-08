// SC-007: for every role, the menu and every page of routes-and-roles.md follow permissions.ts.
// Later stories extend this file with their action buttons.
import { canOpen, menuFor } from '../../src/lib/auth/permissions';
import { expect, loginAs, test, USERS, type Username } from './fixtures';

const ROUTES = [
  '/live', '/setup/branches', '/setup/services', '/setup/priorities', '/setup/counters', '/setup/users',
  '/settings', '/branding', '/branding/library', '/texts', '/kiosk', '/ticket', '/displays', '/ads',
  '/playlists', '/voice', '/stats', '/audit', '/profile',
];

for (const username of ['viewer', 'manager', 'admin', 'super'] as Username[]) {
  const role = USERS[username].role;
  test(`role matrix: ${username} (${role})`, async ({ page }) => {
    await loginAs(page, username, 'live');
    await expect(page.locator('nav [data-route="/live"]')).toBeVisible();
    const menu = await page.locator('nav [data-route]').evaluateAll((els) => els.map((e) => e.getAttribute('data-route')));
    expect(menu).toEqual(menuFor(role).map((r) => r.path));

    for (const route of ROUTES) {
      await page.goto(route.slice(1));
      await expect(page.locator('main')).toBeVisible();
      const blocked = page.getByTestId('not-allowed');
      if (canOpen(role, route)) await expect(blocked, `${role} ${route}`).toHaveCount(0);
      else await expect(blocked, `${role} ${route}`).toBeVisible();
    }
  });
}

test('role matrix: agent reaches only /agent', async ({ page }) => {
  await loginAs(page, 'agent1', 'live');
  for (const route of ROUTES) {
    await page.goto(route.slice(1));
    await expect(page, route).toHaveURL(/\/admin\/agent$/);
  }
});
