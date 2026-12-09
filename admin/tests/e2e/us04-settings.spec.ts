// US4 independent test: set a value at bank level, override it for one branch, compare both
// branches, reset the override. Plus the acceptance scenarios: wrong opening hours are pointed
// out and nothing is saved, deprecated settings never show, `depends_on` hides, managers and
// viewers read only, and an edit by someone else updates the form or raises the banner (R9).
import type { Browser, Page } from '@playwright/test';
import { expect, login_as, test, api_of } from './fixtures';

const GRACE = 'missed_call.grace_minutes';
const row = (page: Page, key: string) => page.locator(`[data-setting="${key}"]`);
const source = (page: Page, key: string) => row(page, key).getByTestId('setting-source');
const input = (page: Page, key: string) => page.locator(`[name="${key}"]`);

/** Stored values at one level, read as the bank admin would (the mock needs a session). */
async function stored(page: Page, scope: string, scope_id?: string): Promise<Record<string, unknown>> {
  const q = new URLSearchParams({ scope, ...(scope_id && { scope_id }) });
  const r = await api_of(page).get(`/settings?${q}`);
  expect(r.ok()).toBeTruthy();
  const { values } = (await r.json()) as { values: { key: string; value: unknown }[] };
  return Object.fromEntries(values.map((v) => [v.key, v.value]));
}

/** Open a settings group and wait for its form. */
async function open_group(page: Page, user: string, group: string, query = 'branch=br_central'): Promise<void> {
  await login_as(page, user, `settings/${group}?${query}`);
  await expect(page.getByTestId('settings-form')).toBeVisible();
}

async function save(page: Page): Promise<void> {
  await page.getByTestId('settings-save').click();
  await expect(page.getByTestId('settings-save')).toBeDisabled();
  await expect(page.getByTestId('setting-edited')).toHaveCount(0);
}

async function pick_scope(page: Page, scope: 'global' | 'branch'): Promise<void> {
  await page.getByTestId('scope-picker').locator(`input[value=${scope}]`).check();
  await expect(page).toHaveURL(scope === 'global' ? /settings\/missed_call\?branch=[a-z_]+$/ : /scope=branch/);
  await expect(page.getByTestId('settings-form')).toBeVisible();
}

test.describe('US4 settings', () => {
  test('bank value, branch override, both branches compared, override reset', async ({ page }) => {
    await open_group(page, 'admin', 'missed_call');
    await expect(page.locator('h1')).toHaveText('Clients absents');
    // Every setting shows its label, help and level.
    await expect(row(page, 'missed_call.policy')).toContainText('Ticket appelé absent');
    await expect(row(page, 'missed_call.policy')).toContainText('Que faire lorsqu');
    await expect(source(page, GRACE)).toHaveAttribute('data-source', 'default');
    await expect(input(page, GRACE)).toHaveValue('15');

    // Bank level.
    await input(page, GRACE).fill('25');
    await expect(row(page, GRACE).getByTestId('setting-edited')).toBeVisible();
    await save(page);
    await expect(source(page, GRACE)).toHaveAttribute('data-source', 'global');
    expect((await stored(page, 'global'))[GRACE]).toBe(25);

    // Centrale follows the bank, then overrides it.
    await pick_scope(page, 'branch');
    await expect(input(page, GRACE)).toHaveValue('25');
    await expect(source(page, GRACE)).toHaveAttribute('data-source', 'global');
    await expect(row(page, GRACE).getByTestId('use-above')).toHaveCount(0);
    await input(page, GRACE).fill('40');
    await save(page);
    await expect(source(page, GRACE)).toHaveAttribute('data-source', 'branch');
    await expect(source(page, GRACE)).toHaveText('Agence');
    expect((await stored(page, 'branch', 'br_central'))[GRACE]).toBe(40);

    // Est still has the bank's value; the level stays "branch" when switching branch.
    await page.locator('select[name=branch]').selectOption('br_east');
    await expect(page).toHaveURL(/branch=br_east/);
    await expect(page).toHaveURL(/scope=branch/);
    await expect(input(page, GRACE)).toHaveValue('25');
    await expect(source(page, GRACE)).toHaveAttribute('data-source', 'global');
    await expect(source(page, GRACE)).toHaveText('Banque');

    // Back to Centrale: use the bank's value.
    await page.locator('select[name=branch]').selectOption('br_central');
    await expect(input(page, GRACE)).toHaveValue('40');
    await row(page, GRACE).getByRole('button', { name: 'Utiliser la valeur de la banque' }).click();
    await expect(input(page, GRACE)).toHaveValue('25');
    await expect(source(page, GRACE)).toHaveAttribute('data-source', 'global');
    await save(page);
    await expect(input(page, GRACE)).toHaveValue('25');
    await expect(source(page, GRACE)).toHaveAttribute('data-source', 'global');
    expect(GRACE in (await stored(page, 'branch', 'br_central'))).toBe(false);
  });

  test('a service overrides its branch', async ({ page }) => {
    await open_group(page, 'admin', 'missed_call', 'branch=br_central&scope=service&service=svc_cash');
    await expect(page.getByTestId('scope-picker').locator('select[name=scope-service]')).toHaveValue('svc_cash');
    await input(page, GRACE).fill('5');
    await save(page);
    await expect(source(page, GRACE)).toHaveAttribute('data-source', 'service');
    expect((await stored(page, 'service', 'svc_cash'))[GRACE]).toBe(5);
    // "Use the branch's value" at service level.
    await expect(row(page, GRACE).getByRole('button', { name: 'Utiliser la valeur de l’agence' })).toBeVisible();
  });

  test('wrong opening hours are pointed out and nothing is saved', async ({ page }) => {
    await open_group(page, 'admin', 'hours');
    const monday = row(page, 'hours.weekly').locator('[data-day="1"]');
    await monday.locator('input[name="hours.weekly.1.0.from"]').fill('16:00');
    await monday.locator('input[name="hours.weekly.1.0.to"]').fill('08:00');
    await expect(monday.locator('[data-path="hours.weekly.1.0"]')).toHaveText('Le début doit précéder la fin.');
    await page.getByTestId('settings-save').click();
    await expect(monday.locator('input[name="hours.weekly.1.0.from"]')).toHaveAttribute('aria-invalid', 'true');
    await expect(row(page, 'hours.weekly').getByTestId('setting-edited')).toBeVisible();
    expect('hours.weekly' in (await stored(page, 'global'))).toBe(false);

    // A second range overlapping the first is pointed out too; fixing both saves.
    await monday.locator('input[name="hours.weekly.1.0.from"]').fill('08:00');
    await monday.locator('input[name="hours.weekly.1.0.to"]').fill('12:00');
    await monday.getByTestId('hours-add').click();
    await monday.locator('input[name="hours.weekly.1.1.from"]').fill('11:00');
    await monday.locator('input[name="hours.weekly.1.1.to"]').fill('18:00');
    await expect(monday.locator('[data-path="hours.weekly.1.1"]')).toHaveText('Les plages se chevauchent.');
    await monday.locator('input[name="hours.weekly.1.1.from"]').fill('13:00');
    await expect(page.locator('[data-setting] [role=alert]')).toHaveCount(0);
    await save(page);
    expect((await stored(page, 'global'))['hours.weekly']).toMatchObject({ '1': [{ from: '08:00', to: '12:00' }, { from: '13:00', to: '18:00' }] });
  });

  test('deprecated settings are never shown', async ({ page }) => {
    await open_group(page, 'admin', 'display');
    await expect(row(page, 'display.layout')).toBeVisible();
    await expect(row(page, 'display.primary_color')).toHaveCount(0);
    await expect(row(page, 'display.accent_color')).toHaveCount(0);
    await page.goto('settings?branch=br_central');
    await expect(page.locator('[data-group=display]')).toBeVisible();
    await expect(page.locator('[data-group=display]')).not.toContainText('Couleur principale');
  });

  test('a setting that depends on another hides', async ({ page }) => {
    await open_group(page, 'admin', 'missed_call');
    await expect(row(page, GRACE)).toBeVisible();
    await expect(row(page, 'missed_call.auto_recall_count')).toHaveCount(0);
    await input(page, 'missed_call.policy').selectOption('autoRecall');
    await expect(row(page, GRACE)).toHaveCount(0);
    await expect(row(page, 'missed_call.auto_recall_count')).toBeVisible();
    await expect(row(page, 'missed_call.auto_recall_interval_sec')).toBeVisible();
    await page.getByTestId('settings-cancel').click();
    await expect(row(page, GRACE)).toBeVisible();
  });

  for (const user of ['manager', 'viewer']) {
    test(`${user} reads settings but cannot change them`, async ({ page }) => {
      await open_group(page, user, 'missed_call', 'branch=br_central&scope=branch');
      await expect(page.getByTestId('settings-readonly')).toBeVisible();
      await expect(input(page, 'missed_call.policy')).toBeDisabled();
      await expect(input(page, GRACE)).toBeDisabled();
      await expect(input(page, GRACE)).toHaveValue('15');
      await expect(page.getByTestId('settings-save')).toHaveCount(0);
      await expect(page.getByTestId('use-above')).toHaveCount(0);
    });
  }

  test('an edit by someone else updates the form or raises the banner', async ({ page, browser }) => {
    await open_group(page, 'admin', 'missed_call');
    const other = await second_admin(browser);

    // Not being edited here: the new value just shows.
    await input(other, GRACE).fill('50');
    await save(other);
    await expect(input(page, GRACE)).toHaveValue('50');
    await expect(source(page, GRACE)).toHaveAttribute('data-source', 'global');
    await expect(page.getByTestId('settings-conflict')).toHaveCount(0);

    // Being edited here: the banner names it; keep mine, then take theirs.
    await input(page, GRACE).fill('30');
    await input(other, GRACE).fill('60');
    await save(other);
    const banner = page.getByTestId('settings-conflict');
    await expect(banner).toContainText('Délai de grâce');
    await expect(input(page, GRACE)).toHaveValue('30');
    await banner.getByTestId('keep-mine').click();
    await expect(banner).toHaveCount(0);
    await expect(input(page, GRACE)).toHaveValue('30');

    await input(other, GRACE).fill('70');
    await save(other);
    await expect(banner).toBeVisible();
    await banner.getByTestId('take-theirs').click();
    await expect(input(page, GRACE)).toHaveValue('70');
    await expect(page.getByTestId('setting-edited')).toHaveCount(0);
    await other.context().close();
  });
});

async function second_admin(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ baseURL: 'http://localhost:5173/admin/', locale: 'fr-FR', viewport: { width: 1280, height: 720 } });
  const other = await ctx.newPage();
  await open_group(other, 'admin', 'missed_call');
  return other;
}
