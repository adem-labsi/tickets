// US3 independent test: the bank admin creates a branch, a service, a priority category, a
// counter and an agent; the kiosk gets the service and the agent can sign in. Plus the
// acceptance scenarios: taken code, delete refused (waiting tickets, open counter), reorder,
// roles a bank admin may give, no delete of one's own account.
import type { Locator, Page } from '@playwright/test';
import { expect, loginAs, MOCK, openWs, test } from './fixtures';

const CENTRAL = 'br_central';

type ApiService = { id: string; code: string; sortOrder: number; active: boolean; name: { fr: string } };

async function services(): Promise<ApiService[]> {
  const r = await fetch(`${MOCK}/services`);
  return ((await r.json()) as { items: ApiService[] }).items;
}

async function issue(serviceId: string): Promise<void> {
  const r = await fetch(`${MOCK}/tickets`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ branchId: CENTRAL, serviceId }) });
  expect(r.status).toBe(201);
}

/** Open a setup tab and wait for its list. */
async function openSetup(page: Page, tab: string, user = 'admin'): Promise<void> {
  await loginAs(page, user, `setup/${tab}?branch=${CENTRAL}`);
  await expect(page.getByTestId('setup-new')).toBeVisible();
  await expect(page.getByText('Chargement…')).toHaveCount(0);
}

/** Switch tab and wait until the new page has loaded its list. */
async function gotoTab(page: Page, label: string, tab: string): Promise<void> {
  await page.getByRole('navigation', { name: 'Organisation' }).getByRole('link', { name: label }).click();
  await expect(page).toHaveURL(new RegExp(`/setup/${tab}\\?`));
  await expect(page.getByText('Chargement…')).toHaveCount(0);
}

/** Codes of the services in the order shown. */
const shownCodes = (page: Page) => page.getByTestId('service-row').evaluateAll((els) => els.map((e) => e.getAttribute('data-code')));

const form = (page: Page, testid: string) => page.getByTestId(testid);
async function fillI18n(f: Locator, name: string, fr: string, en?: string, ar?: string) {
  await f.locator(`input[name="${name}.fr"]`).fill(fr);
  if (en) await f.locator(`input[name="${name}.en"]`).fill(en);
  if (ar) await f.locator(`input[name="${name}.ar"]`).fill(ar);
}
const tableRow = (page: Page, text: string) => page.locator('tbody tr').filter({ hasText: text });

test.describe('US3 bank structure', () => {
  test('create a branch, a service, a priority, a counter and an agent; kiosk and sign-in follow', async ({ page }) => {
    // Branch.
    await openSetup(page, 'branches');
    await page.getByTestId('setup-new').click();
    const b = form(page, 'branch-form');
    await b.locator('input[name=code]').fill('AG-003');
    await fillI18n(b, 'name', 'Agence Ouest', 'West Branch', 'وكالة الغرب');
    await b.locator('select[name=timezone]').selectOption('Africa/Algiers');
    await b.getByTestId('form-submit').click();
    await expect(b).toBeHidden();
    await expect(tableRow(page, 'AG-003')).toContainText('Agence Ouest');
    // The branch selector knows it at once.
    await expect(page.locator('select[name=branch] option', { hasText: 'Agence Ouest' })).toHaveCount(1);

    // Service E with its three names: listed last (its sort position).
    await gotoTab(page, 'Services', 'services');
    await page.getByTestId('setup-new').click();
    const s = form(page, 'service-form');
    await s.locator('input[name=code]').fill('e');
    await expect(s.locator('input[name=code]')).toHaveValue('E');
    await fillI18n(s, 'name', 'Change de devises', 'Currency exchange', 'صرف العملات');
    await s.locator('input[name=color]').fill('#00897B');
    await s.getByTestId('form-submit').click();
    await expect(s).toBeHidden();
    await expect(page.getByTestId('sortable-item').last()).toHaveAttribute('data-key', /^svc_/);
    await expect(page.getByTestId('service-row').last()).toHaveAttribute('data-code', 'E');
    const created = (await services()).find((x) => x.code === 'E')!;
    expect(created.name).toEqual({ fr: 'Change de devises', en: 'Currency exchange', ar: 'صرف العملات' });

    // The kiosk gets it in its snapshot.
    const kiosk = await openWs('kiosk', CENTRAL);
    try {
      const snap = (await kiosk.waitFor('snapshot')) as { data: { services: ApiService[] } };
      expect(snap.data.services.map((x) => x.code)).toContain('E');
    } finally {
      kiosk.close();
    }

    // Priority category.
    await gotoTab(page, 'Priorités', 'priorities');
    await page.getByTestId('setup-new').click();
    const p = form(page, 'priority-form');
    await fillI18n(p, 'name', 'Clients professionnels', 'Business customers');
    await p.locator('input[name=weight]').fill('4');
    await p.getByTestId('form-submit').click();
    await expect(p).toBeHidden();
    await expect(tableRow(page, 'Clients professionnels')).toContainText('4');

    // Counter 6 of Centrale, serving E.
    await gotoTab(page, 'Guichets', 'counters');
    await page.getByTestId('setup-new').click();
    const c = form(page, 'counter-form');
    await expect(c.locator('input[name=number]')).toHaveValue('6');
    await c.locator(`input[name=serviceIds][value=${created.id}]`).check();
    await c.getByTestId('form-submit').click();
    await expect(c).toBeHidden();
    const counterRow = tableRow(page, 'Guichet 6');
    await expect(counterRow).toContainText('E');

    // Agent on that counter.
    await gotoTab(page, 'Utilisateurs', 'users');
    await page.getByTestId('setup-new').click();
    const u = form(page, 'user-form');
    await u.locator('input[name=displayName]').fill('Leïla T.');
    await u.locator('input[name=username]').fill('agent9');
    await u.locator('input[name=password]').fill('secret-123');
    await expect(u.locator('select[name=role]')).toHaveValue('agent');
    await expect(u.locator(`input[name=branchIds][value=${CENTRAL}]`)).toBeChecked();
    await u.locator('select[name=counterId]').selectOption({ label: 'Agence Centrale · Guichet 6' });
    await u.getByTestId('form-submit').click();
    await expect(u).toBeHidden();
    await expect(tableRow(page, 'agent9')).toContainText('Guichet 6');

    // The new agent signs in to the counter application.
    const login = await fetch(`${MOCK}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'agent9', password: 'secret-123' }) });
    expect(login.status).toBe(200);
    const me = await login.json();
    expect(me).toMatchObject({ role: 'agent', branchIds: [CENTRAL] });
    expect(me.counterId).toMatch(/^ctr_/);
  });

  test('a code already in use is refused on the field and nothing is saved', async ({ page }) => {
    const before = (await services()).length;
    await openSetup(page, 'services');
    await page.getByTestId('setup-new').click();
    const s = form(page, 'service-form');
    await s.locator('input[name=code]').fill('A');
    await fillI18n(s, 'name', 'Doublon');
    await s.getByTestId('form-submit').click();
    await expect(s.getByText('Ce code est déjà utilisé.')).toBeVisible();
    await expect(s.locator('input[name=code]')).toHaveAttribute('aria-invalid', 'true');
    await expect(s).toBeVisible();
    expect((await services()).length).toBe(before);
  });

  test('a service with waiting customers is not deleted; deactivating it is offered', async ({ page }) => {
    await issue('svc_cash');
    await openSetup(page, 'services');
    await page.locator('[data-testid=service-row][data-code=A]').getByTestId('delete').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Supprimer' }).click();
    const offer = page.getByRole('dialog', { name: 'Des clients attendent ce service' });
    await expect(offer).toBeVisible();
    await offer.getByRole('button', { name: 'Désactiver' }).click();
    await expect(offer).toBeHidden();
    await expect(page.locator('[data-testid=service-row][data-code=A]')).toContainText('Désactivé');
    const cash = (await services()).find((x) => x.id === 'svc_cash')!;
    expect(cash.active).toBe(false);
  });

  test('an open counter cannot be deleted: close it first', async ({ page }) => {
    await openSetup(page, 'counters');
    await tableRow(page, 'Guichet 1').getByTestId('delete').click();
    const dlg = page.getByRole('dialog', { name: 'Supprimer ce guichet ?' });
    await dlg.getByRole('button', { name: 'Supprimer' }).click();
    await expect(dlg.getByRole('alert')).toHaveText('Ce guichet est ouvert : fermez-le d’abord.');
    await expect(dlg).toBeVisible();
  });

  test('services are reordered by drag and drop or with the arrows; the order is saved and the kiosk uses it', async ({ page }) => {
    await openSetup(page, 'services');
    const items = page.getByTestId('sortable-item');
    await expect(items).toHaveCount(4);
    // Drag D (last) onto A (first).
    await items.nth(3).dragTo(items.nth(0));
    await expect(page.getByText('Ordre enregistré.')).toBeVisible();
    await expect.poll(() => shownCodes(page)).toEqual(['D', 'A', 'B', 'C']);
    expect((await services()).sort((a, b) => a.sortOrder - b.sortOrder).map((x) => x.code)).toEqual(['D', 'A', 'B', 'C']);

    // Keyboard: move B up.
    await page.locator('[data-testid=sortable-item]', { has: page.locator('[data-code=B]') }).getByTestId('move-up').click();
    await expect.poll(() => shownCodes(page)).toEqual(['D', 'B', 'A', 'C']);
    const saved = async () => (await services()).sort((a, b) => a.sortOrder - b.sortOrder).map((x) => x.code);
    await expect.poll(saved).toEqual(['D', 'B', 'A', 'C']);
    await page.reload();
    await expect.poll(() => shownCodes(page)).toEqual(['D', 'B', 'A', 'C']);

    const kiosk = await openWs('kiosk', CENTRAL);
    try {
      const snap = (await kiosk.waitFor('snapshot')) as { data: { services: ApiService[] } };
      expect(snap.data.services.sort((a, b) => a.sortOrder - b.sortOrder).map((x) => x.code)).toEqual(['D', 'B', 'A', 'C']);
    } finally {
      kiosk.close();
    }
  });

  test('a bank admin cannot give bank_admin or superadmin; a superadmin can', async ({ page }) => {
    await openSetup(page, 'users', 'admin');
    await page.getByTestId('setup-new').click();
    const roles = () => form(page, 'user-form').locator('select[name=role] option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
    expect(await roles()).toEqual(['viewer', 'agent', 'branch_manager']);
    // Nor manage the accounts that have those roles.
    await page.keyboard.press('Escape');
    await expect(tableRow(page, 'Super Admin').getByTestId('edit')).toHaveCount(0);
    await expect(tableRow(page, 'Super Admin').getByTestId('delete')).toHaveCount(0);

    await page.context().clearCookies();
    await openSetup(page, 'users', 'super');
    await page.getByTestId('setup-new').click();
    expect(await roles()).toEqual(['viewer', 'agent', 'branch_manager', 'bank_admin', 'superadmin']);
  });

  test("an agent's counter is one of its branches' counters", async ({ page }) => {
    await openSetup(page, 'users');
    await tableRow(page, 'Amina B.').getByTestId('edit').click();
    const u = form(page, 'user-form');
    const counters = () => u.locator('select[name=counterId] option').allTextContents();
    expect(await counters()).not.toContain('Agence Est · Guichet 1');
    await u.locator('input[name=branchIds][value=br_east]').check();
    await u.locator('input[name=branchIds][value=br_central]').uncheck();
    expect(await counters()).toEqual(['Aucun', 'Agence Est · Guichet 1', 'Agence Est · Guichet 2']);
    await expect(u.locator('select[name=counterId]')).toHaveValue('');
  });

  test('nobody can delete their own account', async ({ page }) => {
    await openSetup(page, 'users');
    const own = tableRow(page, 'Admin Banque');
    await expect(own).toContainText('vous');
    await expect(own.getByTestId('edit')).toHaveCount(1);
    await expect(own.getByTestId('delete')).toHaveCount(0);
    await expect(tableRow(page, 'Amina B.').getByTestId('delete')).toHaveCount(1);
  });
});
