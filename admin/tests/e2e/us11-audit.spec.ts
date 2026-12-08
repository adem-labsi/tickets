// US11 independent test: change a setting and reset a queue, then find both in the audit log,
// newest first, with the right user and the values before and after. Plus the acceptance
// scenarios: filters by period, user and action; "load older" appends the next page; a branch
// manager sees only their branches' entries.
import type { Page } from '@playwright/test';
import { expect, loginAs, MOCK, PASSWORD, test } from './fixtures';

const GRACE = 'missedCall.graceMinutes';

/** Act through the API as another user, without touching the browser's session. */
async function as(username: string) {
  const res = await fetch(`${MOCK}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password: PASSWORD }),
  });
  expect(res.ok, `login ${username}`).toBeTruthy();
  const cookie = res.headers.get('set-cookie')!.split(';')[0]!;
  return async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${MOCK}${path}`, {
      method,
      headers: { cookie, ...(body !== undefined && { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    expect(r.ok, `${method} ${path}`).toBeTruthy();
    return r.json();
  };
}

const actions = (page: Page) => page.getByTestId('audit-action');
const rows = (page: Page) => page.getByTestId('audit-list').locator('tbody tr');

async function openAudit(page: Page, user: string): Promise<void> {
  await loginAs(page, user, 'audit?branch=br_central');
  await expect(page.locator('h1')).toHaveText('Journal');
  await expect(page.getByTestId('audit-list')).toBeVisible();
}

async function filter(page: Page, fields: { user?: string; action?: string; from?: string; to?: string; branch?: string }): Promise<void> {
  const form = page.getByTestId('audit-filters');
  if (fields.from !== undefined) await form.locator('input[name=from]').fill(fields.from);
  if (fields.to !== undefined) await form.locator('input[name=to]').fill(fields.to);
  if (fields.user !== undefined) await form.locator('select[name=user]').selectOption(fields.user);
  if (fields.action !== undefined) await form.locator('select[name=action]').selectOption(fields.action);
  if (fields.branch !== undefined) await form.locator('select[name=branch]').selectOption(fields.branch);
  await page.getByTestId('audit-apply').click();
}

test.describe('US11 audit', () => {
  test('a setting change and a queue reset are found, newest first, with before and after', async ({ page }) => {
    const admin = await as('admin');
    await admin('PATCH', '/settings', { scope: 'global', values: { [GRACE]: 25 } });
    await admin('PATCH', '/settings', { scope: 'global', values: { [GRACE]: 30 } });
    await admin('POST', '/tickets', { branchId: 'br_central', serviceId: 'svc_cash' });
    await admin('POST', '/tickets', { branchId: 'br_central', serviceId: 'svc_cash' });
    const { cancelled } = await admin('POST', '/services/svc_cash/reset?branchId=br_central');
    expect(cancelled).toBeGreaterThanOrEqual(2);

    await openAudit(page, 'admin');
    // AS1: newest first.
    await expect(actions(page).nth(0)).toHaveAttribute('data-action', 'queue.reset');
    await expect(actions(page).nth(0)).toHaveText('File vidée');
    await expect(actions(page).nth(1)).toHaveAttribute('data-action', 'settings.update');
    await expect(actions(page).nth(2)).toHaveAttribute('data-action', 'settings.update');
    await expect(rows(page).nth(0).getByTestId('audit-user')).toHaveText('admin');
    await expect(rows(page).nth(0).getByTestId('audit-branch')).toHaveText('Agence Centrale');
    await expect(rows(page).nth(1).getByTestId('audit-branch')).toHaveText('Toute la banque');

    // AS3: before and after side by side.
    await rows(page).nth(1).getByTestId('audit-open').click();
    const detail = page.getByTestId('audit-detail');
    await expect(detail).toBeVisible();
    await expect(detail).toContainText('Paramètres modifiés');
    const grace = detail.locator(`[data-testid=diff-row][data-path="${GRACE}"]`);
    await expect(grace).toHaveAttribute('data-kind', 'changed');
    await expect(grace.getByTestId('diff-before')).toHaveText('25');
    await expect(grace.getByTestId('diff-after')).toHaveText('30');
    await page.keyboard.press('Escape');
    await expect(detail).toBeHidden();

    // The first change had no stored value before it: the value was added.
    await rows(page).nth(2).getByTestId('audit-open').click();
    await expect(grace).toHaveAttribute('data-kind', 'added');
    await expect(grace.getByTestId('diff-before')).toHaveText('—');
    await expect(grace.getByTestId('diff-after')).toHaveText('25');
    await page.keyboard.press('Escape');

    // The reset says how many tickets were waiting.
    await rows(page).nth(0).getByTestId('audit-open').click();
    const waiting = detail.locator('[data-testid=diff-row][data-path=waiting]');
    await expect(waiting).toHaveAttribute('data-kind', 'removed');
    await expect(waiting.getByTestId('diff-before')).toHaveText(String(cancelled));
    await page.keyboard.press('Escape');
  });

  test('filters by user, action and period', async ({ page }) => {
    const admin = await as('admin');
    const manager = await as('manager');
    await admin('PATCH', '/settings', { scope: 'global', values: { [GRACE]: 20 } });
    await manager('POST', '/services/svc_cash/reset?branchId=br_central');
    await admin('POST', '/services/svc_cash/reset?branchId=br_east');

    await openAudit(page, 'admin');
    await expect(actions(page).nth(2)).toBeVisible();

    // AS2: user.
    await filter(page, { user: 'usr_manager' });
    await expect(actions(page)).toHaveCount(1);
    await expect(rows(page).getByTestId('audit-user')).toHaveText('manager');

    // AS2: action, together with the user, then alone.
    await filter(page, { user: '', action: 'queue.reset' });
    await expect(actions(page)).toHaveCount(2);
    for (const a of await actions(page).all()) await expect(a).toHaveAttribute('data-action', 'queue.reset');
    await expect(rows(page).getByTestId('audit-branch')).toHaveText(['Agence Est', 'Agence Centrale']);

    // Branch.
    await filter(page, { branch: 'br_east' });
    await expect(actions(page)).toHaveCount(1);
    await expect(rows(page).getByTestId('audit-branch')).toHaveText('Agence Est');

    // AS2: period. A period with nothing in it says so; a reversed one is refused.
    await filter(page, { branch: '', action: '', from: '2020-01-01', to: '2020-01-31' });
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toHaveText('Aucune action pour ces filtres.');
    await page.getByTestId('audit-filters').locator('input[name=from]').fill('2020-02-15');
    await expect(page.getByTestId('audit-filters').getByRole('alert')).toHaveText('La date de début doit précéder la date de fin.');
    await expect(page.getByTestId('audit-apply')).toBeDisabled();

    // Clearing brings back the last 30 days, every user and action.
    await page.getByTestId('audit-clear').click();
    await expect(actions(page).first()).toHaveAttribute('data-action', 'queue.reset');
    await expect(page.getByTestId('audit-filters').locator('select[name=user]')).toHaveValue('');
    expect(await actions(page).count()).toBeGreaterThanOrEqual(3);
  });

  test('"load older" appends the next page', async ({ page }) => {
    const admin = await as('admin');
    for (let i = 0; i < 60; i++) await admin('PATCH', '/settings', { scope: 'global', values: { [GRACE]: 10 + i } });
    const total = (await admin('GET', `/audit?from=2000-01-01T00:00:00Z&to=2100-01-01T00:00:00Z&limit=500`)).items.length;
    expect(total).toBeGreaterThan(50);

    await openAudit(page, 'admin');
    await expect(actions(page)).toHaveCount(50);
    const newest = await rows(page).first().textContent();
    await expect(page.getByTestId('audit-end')).toHaveCount(0);
    await page.getByTestId('audit-older').click();
    await expect(actions(page)).toHaveCount(Math.min(total, 100));
    // Appended below: the newest entry stays on top.
    await expect(rows(page).first()).toHaveText(newest!);
    if (total <= 100) {
      await expect(page.getByTestId('audit-older')).toHaveCount(0);
      await expect(page.getByTestId('audit-end')).toBeVisible();
    }
    await expect(page.getByTestId('audit-count')).toHaveText(`${Math.min(total, 100)} actions affichées`);
  });

  test('a branch manager sees only the entries of their branches', async ({ page }) => {
    const admin = await as('admin');
    await admin('PATCH', '/settings', { scope: 'global', values: { [GRACE]: 22 } });
    await admin('POST', '/services/svc_cash/reset?branchId=br_central');
    await admin('POST', '/services/svc_cash/reset?branchId=br_east');
    await admin('PATCH', '/settings', { scope: 'branch', scopeId: 'br_east', values: { [GRACE]: 12 } });

    await openAudit(page, 'manager2');
    await expect(actions(page)).toHaveCount(2);
    await expect(actions(page)).toHaveText(['Paramètres modifiés', 'File vidée']);
    // One branch: no branch column, no branch filter.
    await expect(page.getByTestId('audit-branch')).toHaveCount(0);
    await expect(page.getByTestId('audit-filters').locator('select[name=branch]')).toHaveCount(0);
    // Users met in the log are offered (managers cannot list users).
    await expect(page.getByTestId('audit-filters').locator('select[name=user] option')).toHaveText(['Tous les utilisateurs', 'admin']);

    await rows(page).nth(1).getByTestId('audit-open').click();
    await expect(page.getByTestId('audit-detail')).toContainText('svc_cash');
  });
});
