// US3 independent test: the bank admin creates a branch, a service, a priority category, a
// counter and an agent; the kiosk gets the service and the agent can sign in. Plus the
// acceptance scenarios: taken code, delete refused (waiting tickets, open counter), reorder,
// roles a bank admin may give, no delete of one's own account.
import type { Locator, Page } from '@playwright/test';
import { bearer, expect, login_as, MOCK, open_live, test } from './fixtures';

const CENTRAL = 1;

type api_service = { id: number; code: string; sort_order: number; active: boolean; name: { fr: string } };

async function services(): Promise<api_service[]> {
  const r = await fetch(`${MOCK}/services`, { headers: await bearer('admin') }); // a device sees active services only
  return ((await r.json()) as { items: api_service[] }).items;
}

async function issue(service_id: number): Promise<void> {
  const r = await fetch(`${MOCK}/tickets`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ branch_id: CENTRAL, service_id }) });
  expect(r.status).toBe(201);
}

/** Open a setup tab and wait for its list. */
async function open_setup(page: Page, tab: string, user = 'admin'): Promise<void> {
  await login_as(page, user, `setup/${tab}?branch=${CENTRAL}`);
  await expect(page.getByTestId('setup-new')).toBeVisible();
  await expect(page.getByText('Chargement…')).toHaveCount(0);
}

/** Switch tab and wait until the new page has loaded its list. */
async function goto_tab(page: Page, label: string, tab: string): Promise<void> {
  await page.getByRole('navigation', { name: 'Organisation' }).getByRole('link', { name: label }).click();
  await expect(page).toHaveURL(new RegExp(`/setup/${tab}\\?`));
  await expect(page.getByText('Chargement…')).toHaveCount(0);
}

/** Codes of the services in the order shown. */
const shown_codes = (page: Page) => page.getByTestId('service-row').evaluateAll((els) => els.map((e) => e.getAttribute('data-code')));

const form = (page: Page, testid: string) => page.getByTestId(testid);
async function fill_i18n(f: Locator, name: string, fr: string, en?: string, ar?: string) {
  await f.locator(`input[name="${name}.fr"]`).fill(fr);
  if (en) await f.locator(`input[name="${name}.en"]`).fill(en);
  if (ar) await f.locator(`input[name="${name}.ar"]`).fill(ar);
}
const table_row = (page: Page, text: string) => page.locator('tbody tr').filter({ hasText: text });

test.describe('US3 bank structure', () => {
  test('create a branch, a service, a priority, a counter and an agent; kiosk and sign-in follow', async ({ page }) => {
    // Branch.
    await open_setup(page, 'branches');
    await page.getByTestId('setup-new').click();
    const b = form(page, 'branch-form');
    await b.locator('input[name=code]').fill('AG-003');
    await fill_i18n(b, 'name', 'Agence Ouest', 'West Branch', 'وكالة الغرب');
    await b.locator('select[name=timezone]').selectOption('Africa/Algiers');
    await b.getByTestId('form-submit').click();
    await expect(b).toBeHidden();
    await expect(table_row(page, 'AG-003')).toContainText('Agence Ouest');
    // The branch selector knows it at once.
    await expect(page.locator('select[name=branch] option', { hasText: 'Agence Ouest' })).toHaveCount(1);

    // Service E with its three names: listed last (its sort position).
    await goto_tab(page, 'Services', 'services');
    await page.getByTestId('setup-new').click();
    const s = form(page, 'service-form');
    await s.locator('input[name=code]').fill('e');
    await expect(s.locator('input[name=code]')).toHaveValue('E');
    await fill_i18n(s, 'name', 'Change de devises', 'Currency exchange', 'صرف العملات');
    await s.locator('input[name=color]').fill('#00897B');
    await s.getByTestId('form-submit').click();
    await expect(s).toBeHidden();
    await expect(page.getByTestId('sortable-item').last()).toHaveAttribute('data-key', /^\d+$/);
    await expect(page.getByTestId('service-row').last()).toHaveAttribute('data-code', 'E');
    const created = (await services()).find((x) => x.code === 'E')!;
    expect(created.name).toEqual({ fr: 'Change de devises', en: 'Currency exchange', ar: 'صرف العملات' });

    // The kiosk gets it in /live.
    const kiosk = await open_live('kiosk', CENTRAL);
    try {
      const live = (await kiosk.live()) as unknown as { services: api_service[] };
      expect(live.services.map((x) => x.code)).toContain('E');
    } finally {
      kiosk.close();
    }

    // Priority category.
    await goto_tab(page, 'Priorités', 'priorities');
    await page.getByTestId('setup-new').click();
    const p = form(page, 'priority-form');
    await fill_i18n(p, 'name', 'Clients professionnels', 'Business customers');
    await p.locator('input[name=weight]').fill('4');
    await p.getByTestId('form-submit').click();
    await expect(p).toBeHidden();
    await expect(table_row(page, 'Clients professionnels')).toContainText('4');

    // Counter 6 of Centrale, serving E.
    await goto_tab(page, 'Guichets', 'counters');
    await page.getByTestId('setup-new').click();
    const c = form(page, 'counter-form');
    await expect(c.locator('input[name=number]')).toHaveValue('6');
    await c.locator(`input[name=service_ids][value="${created.id}"]`).check();
    await c.getByTestId('form-submit').click();
    await expect(c).toBeHidden();
    const counter_row = table_row(page, 'Guichet 6');
    await expect(counter_row).toContainText('E');

    // Agent on that counter.
    await goto_tab(page, 'Utilisateurs', 'users');
    await page.getByTestId('setup-new').click();
    const u = form(page, 'user-form');
    await u.locator('input[name=display_name]').fill('Leïla T.');
    await u.locator('input[name=username]').fill('agent9');
    await u.locator('input[name=password]').fill('secret-123');
    await expect(u.locator('select[name=role]')).toHaveValue('agent');
    await expect(u.locator(`input[name=branch_ids][value="${CENTRAL}"]`)).toBeChecked();
    await u.locator('select[name=counter_id]').selectOption({ label: 'Agence Centrale · Guichet 6' });
    await u.getByTestId('form-submit').click();
    await expect(u).toBeHidden();
    await expect(table_row(page, 'agent9')).toContainText('Guichet 6');

    // The new agent signs in to the counter application.
    const login = await fetch(`${MOCK}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'agent9', password: 'secret-123' }) });
    expect(login.status).toBe(200);
    const { user: me } = await login.json();
    expect(me).toMatchObject({ role: 'agent', branch_ids: [CENTRAL] });
    expect(me.counter_id).toEqual(expect.any(Number));
  });

  test('a code already in use is refused on the field and nothing is saved', async ({ page }) => {
    const before = (await services()).length;
    await open_setup(page, 'services');
    await page.getByTestId('setup-new').click();
    const s = form(page, 'service-form');
    await s.locator('input[name=code]').fill('A');
    await fill_i18n(s, 'name', 'Doublon');
    await s.getByTestId('form-submit').click();
    await expect(s.getByText('Ce code est déjà utilisé.')).toBeVisible();
    await expect(s.locator('input[name=code]')).toHaveAttribute('aria-invalid', 'true');
    await expect(s).toBeVisible();
    expect((await services()).length).toBe(before);
  });

  test('a service with waiting customers is not deleted; deactivating it is offered', async ({ page }) => {
    await issue(1);
    await open_setup(page, 'services');
    await page.locator('[data-testid=service-row][data-code=A]').getByTestId('delete').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Supprimer' }).click();
    const offer = page.getByRole('dialog', { name: 'Des clients attendent ce service' });
    await expect(offer).toBeVisible();
    await offer.getByRole('button', { name: 'Désactiver' }).click();
    await expect(offer).toBeHidden();
    await expect(page.locator('[data-testid=service-row][data-code=A]')).toContainText('Désactivé');
    const cash = (await services()).find((x) => x.id === 1)!;
    expect(cash.active).toBe(false);
  });

  test('an open counter cannot be deleted: close it first', async ({ page }) => {
    await open_setup(page, 'counters');
    await table_row(page, 'Guichet 1').getByTestId('delete').click();
    const dlg = page.getByRole('dialog', { name: 'Supprimer ce guichet ?' });
    await dlg.getByRole('button', { name: 'Supprimer' }).click();
    await expect(dlg.getByRole('alert')).toHaveText('Ce guichet est ouvert : fermez-le d’abord.');
    await expect(dlg).toBeVisible();
  });

  test('services are reordered by drag and drop or with the arrows; the order is saved and the kiosk uses it', async ({ page }) => {
    await open_setup(page, 'services');
    const items = page.getByTestId('sortable-item');
    await expect(items).toHaveCount(4);
    // Drag D (last) onto A (first).
    await items.nth(3).dragTo(items.nth(0));
    await expect(page.getByText('Ordre enregistré.')).toBeVisible();
    await expect.poll(() => shown_codes(page)).toEqual(['D', 'A', 'B', 'C']);
    expect((await services()).sort((a, b) => a.sort_order - b.sort_order).map((x) => x.code)).toEqual(['D', 'A', 'B', 'C']);

    // Keyboard: move B up.
    await page.locator('[data-testid=sortable-item]', { has: page.locator('[data-code=B]') }).getByTestId('move-up').click();
    await expect.poll(() => shown_codes(page)).toEqual(['D', 'B', 'A', 'C']);
    const saved = async () => (await services()).sort((a, b) => a.sort_order - b.sort_order).map((x) => x.code);
    await expect.poll(saved).toEqual(['D', 'B', 'A', 'C']);
    await page.reload();
    await expect.poll(() => shown_codes(page)).toEqual(['D', 'B', 'A', 'C']);

    const kiosk = await open_live('kiosk', CENTRAL);
    try {
      const live = (await kiosk.live()) as unknown as { services: api_service[] };
      expect(live.services.sort((a, b) => a.sort_order - b.sort_order).map((x) => x.code)).toEqual(['D', 'B', 'A', 'C']);
    } finally {
      kiosk.close();
    }
  });

  test('a bank admin cannot give bank_admin or superadmin; a superadmin can', async ({ page }) => {
    await open_setup(page, 'users', 'admin');
    await page.getByTestId('setup-new').click();
    const roles = () => form(page, 'user-form').locator('select[name=role] option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
    expect(await roles()).toEqual(['viewer', 'agent', 'branch_manager']);
    // Nor manage the accounts that have those roles.
    await page.keyboard.press('Escape');
    await expect(table_row(page, 'Super Admin').getByTestId('edit')).toHaveCount(0);
    await expect(table_row(page, 'Super Admin').getByTestId('delete')).toHaveCount(0);

    await page.context().clearCookies();
    await open_setup(page, 'users', 'super');
    await page.getByTestId('setup-new').click();
    expect(await roles()).toEqual(['viewer', 'agent', 'branch_manager', 'bank_admin', 'superadmin']);
  });

  test("an agent's counter is one of its branches' counters", async ({ page }) => {
    await open_setup(page, 'users');
    await table_row(page, 'Amina B.').getByTestId('edit').click();
    const u = form(page, 'user-form');
    const counters = () => u.locator('select[name=counter_id] option').allTextContents();
    expect(await counters()).not.toContain('Agence Est · Guichet 1');
    await u.locator('input[name=branch_ids][value="2"]').check();
    await u.locator('input[name=branch_ids][value="1"]').uncheck();
    expect(await counters()).toEqual(['Aucun', 'Agence Est · Guichet 1', 'Agence Est · Guichet 2']);
    await expect(u.locator('select[name=counter_id]')).toHaveValue('');
  });

  test('nobody can delete their own account', async ({ page }) => {
    await open_setup(page, 'users');
    const own = table_row(page, 'Admin Banque');
    await expect(own).toContainText('vous');
    await expect(own.getByTestId('edit')).toHaveCount(1);
    await expect(own.getByTestId('delete')).toHaveCount(0);
    await expect(table_row(page, 'Amina B.').getByTestId('delete')).toHaveCount(1);
  });
});
