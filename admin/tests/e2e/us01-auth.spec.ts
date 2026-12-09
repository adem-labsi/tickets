// US1 independent test: sign in as each seeded user; menu, branch selector, languages,
// sign-out, and coming back after the session is lost.
import { menu_for } from '../../src/lib/auth/permissions';
import { expect, login_as, reset_mock, sign_in_with_form, test, USERS, type username, api_of } from './fixtures';

const menu = (page: import('@playwright/test').Page) => page.locator('nav [data-route]');

test.describe('US1 sign-in and roles', () => {
  for (const username of ['viewer', 'manager', 'admin', 'super'] as username[]) {
    test(`${username}: signs in through the form and sees the menu of the role`, async ({ page }) => {
      await page.goto('login');
      const started = Date.now();
      await sign_in_with_form(page, username);
      await expect(page).toHaveURL(/\/admin\/live\?branch=br_/);
      await expect(page.getByTestId('branch-name')).not.toBeEmpty();
      expect(Date.now() - started).toBeLessThan(2000); // US1 AS1
      const expected = menu_for(USERS[username].role).map((r) => r.path);
      await expect(menu(page)).toHaveCount(expected.length);
      expect(await menu(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-route')))).toEqual(expected);
    });
  }

  test('a wrong password shows one message that names no field', async ({ page }) => {
    await page.goto('login');
    await sign_in_with_form(page, 'admin', 'wrong-password');
    const error = page.getByTestId('login-error');
    await expect(error).toBeVisible();
    const wrong_password = await error.textContent();
    await expect(page).toHaveURL(/\/admin\/login/);

    await sign_in_with_form(page, 'nobody-by-that-name', 'whatever');
    await expect(error).toBeVisible();
    expect(await error.textContent()).toBe(wrong_password);
  });

  test('an agent is sent to the counter application', async ({ page }) => {
    await page.goto('login');
    await sign_in_with_form(page, 'agent1');
    await expect(page).toHaveURL(/\/admin\/agent$/);
    await expect(page.getByTestId('agent-page').locator('a[href="/guichet/"]')).toBeVisible();
    await expect(menu(page)).toHaveCount(0);
    await page.goto('live');
    await expect(page).toHaveURL(/\/admin\/agent$/);
  });

  test('a manager of one branch has no branch choice; an admin chooses among all', async ({ page }) => {
    await login_as(page, 'manager');
    await expect(page).toHaveURL(/branch=br_central/);
    await expect(page.locator('select[name=branch]')).toHaveCount(0);

    await page.context().clearCookies();
    await login_as(page, 'admin');
    const select = page.locator('select[name=branch]');
    await expect(select.locator('option')).toHaveCount(2);
    await select.selectOption('br_east');
    await expect(page).toHaveURL(/branch=br_east/);
    await expect(page.getByTestId('branch-name')).toHaveText('Agence Est');

    // A page of the whole bank opened directly keeps the last branch in the selector.
    await page.goto('profile');
    await expect(page.locator('h1')).toHaveText('Profil client');
    await expect(select).toHaveValue('br_east');
  });

  test('the interface switches between French, English and Arabic (RTL)', async ({ page }) => {
    await login_as(page, 'admin');
    const live = page.locator('nav [data-route="/live"]');
    await expect(live).toHaveText('En direct');
    const lang = page.locator('select[name=language]');

    await lang.selectOption('en');
    await expect(live).toHaveText('Live');
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');

    await lang.selectOption('ar');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
    await expect(live).toHaveText('مباشر');

    // The choice stays on this browser.
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(live).toHaveText('مباشر');
  });

  test("the bank's default language applies when this browser has no choice", async ({ page }) => {
    await login_as(page, 'admin', 'live');
    const set = await api_of(page).patch('/settings', { data: { scope: 'global', values: { 'ui.default_language': 'en' } } });
    expect(set.ok()).toBeTruthy();
    await page.reload();
    await expect(page.locator('nav [data-route="/live"]')).toHaveText('Live'); // browser is fr-FR
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    // A choice made on this browser wins over the bank's default.
    await page.locator('select[name=language]').selectOption('fr');
    await page.reload();
    await expect(page.locator('nav [data-route="/live"]')).toHaveText('En direct');
  });

  test('after the session is lost, a click goes to sign-in, then back to the same page', async ({ page }) => {
    await login_as(page, 'admin', 'live?branch=br_east');
    await expect(page.getByTestId('branch-name')).toHaveText('Agence Est');
    // Let the page finish its own reads first: a read that meets the reset sends it to sign-in
    // by itself, before the click this test is about.
    await expect(page.getByTestId('live-badge')).toHaveAttribute('data-status', 'live');
    await expect(page.getByTestId('tickets-loading')).toHaveCount(0);
    await reset_mock(); // drops every session, like a server restart
    await page.locator('nav [data-route="/stats"]').click();
    await expect(page).toHaveURL(/\/admin\/login\?next=/);
    await sign_in_with_form(page, 'admin');
    await expect(page).toHaveURL(/\/admin\/stats\?branch=br_east$/);
  });

  test('sign-out ends the session', async ({ page }) => {
    await login_as(page, 'viewer');
    await page.getByRole('button', { name: 'Se déconnecter' }).click();
    await expect(page).toHaveURL(/\/admin\/login$/);
    await page.goto('live');
    await expect(page).toHaveURL(/\/admin\/login\?next=%2Flive/);
  });
});
