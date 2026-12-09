// US2 independent test: the live view follows the server within 2 s without reload; cancel
// and reset work; it says when it is not live and comes back by itself (FR-008, SC-001).
import { request as pw_request, type APIRequestContext, type Page } from '@playwright/test';
import { bearer, expect, login_as, MOCK, test } from './fixtures';

const CENTRAL = 'br_central';

async function issue(service_id: string): Promise<{ id: string; number: string }> {
  const res = await fetch(`${MOCK}/tickets`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ branch_id: CENTRAL, service_id }),
  });
  expect(res.status).toBe(201);
  return res.json();
}

/** Requests to the mock as this user (Bearer token). */
async function as(username: string): Promise<APIRequestContext> {
  return pw_request.newContext({ baseURL: `${MOCK}/`, extraHTTPHeaders: await bearer(username) });
}
/** An agent at counter 1 (svc_cash). */
const agent_at_counter1 = () => as('agent1');

const card = (page: Page, service_id: string) => page.locator(`[data-testid=service-card][data-service=${service_id}]`);
const waiting = (page: Page, service_id: string) => card(page, service_id).getByTestId('waiting-count');
const row = (page: Page, number: string) => page.locator('tbody tr').filter({ has: page.getByTestId('ticket-number').getByText(number, { exact: true }) });

/** Open the live view and wait until it is live with today's tickets read. */
async function open_live(page: Page, user = 'manager'): Promise<void> {
  await login_as(page, user, `live?branch=${CENTRAL}`);
  await expect(page.getByTestId('live-badge')).toHaveAttribute('data-status', 'live');
  await expect(page.getByTestId('tickets-loading')).toHaveCount(0);
}

test.describe('US2 live view', () => {
  test('a ticket issued at the kiosk shows within 2 s, without reload', async ({ page }) => {
    await open_live(page);
    const before = Number(await waiting(page, 'svc_cash').textContent());
    const t = await issue('svc_cash');
    await expect(waiting(page, 'svc_cash')).toHaveText(String(before + 1), { timeout: 2000 });
    await expect(row(page, t.number)).toBeVisible({ timeout: 2000 });
    await expect(row(page, t.number).getByTestId('ticket-status')).toHaveText('En attente');
  });

  test('call, start and finish at a counter update the counter row and the ticket', async ({ page }) => {
    await open_live(page);
    const t = await issue('svc_cash');
    await expect(row(page, t.number)).toBeVisible();
    const agent = await agent_at_counter1();
    const counter = page.locator('[data-testid=counter-row][data-counter=ctr_c1]');
    try {
      expect((await agent.post('counters/ctr_c1/call-next', { data: {} })).ok()).toBeTruthy();
      await expect(counter.getByTestId('counter-ticket')).toContainText(t.number, { timeout: 2000 });
      await expect(row(page, t.number).getByTestId('ticket-status')).toHaveText('Appelé', { timeout: 2000 });

      expect((await agent.post('counters/ctr_c1/start', { data: {} })).ok()).toBeTruthy();
      await expect(row(page, t.number).getByTestId('ticket-status')).toHaveText('En service', { timeout: 2000 });
      await expect(counter.getByTestId('counter-ticket')).toContainText('En service');

      expect((await agent.post('counters/ctr_c1/complete', { data: {} })).ok()).toBeTruthy();
      await expect(row(page, t.number).getByTestId('ticket-status')).toHaveText('Terminé', { timeout: 2000 });
      await expect(counter.getByTestId('counter-ticket')).not.toContainText(t.number);

      expect((await agent.post('counters/ctr_c1/pause', { data: {} })).ok()).toBeTruthy();
      await expect(counter.getByTestId('counter-status')).toHaveText('En pause', { timeout: 2000 });
    } finally {
      await agent.dispose();
    }
  });

  test('cancelling a ticket asks first, then it shows as cancelled and leaves the queue', async ({ page }) => {
    await open_live(page);
    const t = await issue('svc_account');
    await expect(waiting(page, 'svc_account')).toHaveText('1');

    await row(page, t.number).getByTestId('cancel-ticket').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText(t.number); // names what is affected (FR-005)
    await dialog.getByRole('button', { name: 'Annuler le ticket' }).click();
    await expect(dialog).toBeHidden();

    await expect(row(page, t.number).getByTestId('ticket-status')).toHaveText('Annulé', { timeout: 2000 });
    await expect(waiting(page, 'svc_account')).toHaveText('0');
    await expect(row(page, t.number).getByTestId('cancel-ticket')).toHaveCount(0); // final
  });

  test('closing the confirmation changes nothing', async ({ page }) => {
    await open_live(page);
    const t = await issue('svc_account');
    await row(page, t.number).getByTestId('cancel-ticket').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Annuler', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(row(page, t.number).getByTestId('ticket-status')).toHaveText('En attente');
  });

  test('resetting a queue cancels its waiting tickets and says how many', async ({ page }) => {
    await open_live(page);
    const cash = [await issue('svc_loans'), await issue('svc_loans'), await issue('svc_loans')];
    const other = await issue('svc_transfer');
    await expect(waiting(page, 'svc_loans')).toHaveText('3');

    await card(page, 'svc_loans').getByTestId('reset-queue').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Crédit');
    await expect(dialog).toContainText('3 tickets');
    await dialog.getByRole('button', { name: 'Vider la file' }).click();

    await expect(page.getByRole('status').filter({ hasText: 'Crédit : 3 tickets annulés.' })).toBeVisible();
    await expect(waiting(page, 'svc_loans')).toHaveText('0', { timeout: 2000 });
    for (const t of cash) await expect(row(page, t.number).getByTestId('ticket-status')).toHaveText('Annulé');
    await expect(row(page, other.number).getByTestId('ticket-status')).toHaveText('En attente');
    await expect(card(page, 'svc_loans').getByTestId('reset-queue')).toBeDisabled();
  });

  test('when the connection drops it says so, keeps the data, and comes back by itself', async ({ page }) => {
    let blocked = false;
    await page.route(/\/events(\?|$)/, (route) => (blocked ? route.abort('internetdisconnected') : route.fallback()));
    await open_live(page);
    const t = await issue('svc_cash');
    await expect(row(page, t.number)).toBeVisible();
    const count = await waiting(page, 'svc_cash').textContent();

    blocked = true;
    await fetch(`${MOCK}/_mock/drop-streams`, { method: 'POST' });
    const badge = page.getByTestId('live-badge');
    await expect(badge).toHaveAttribute('data-status', 'offline');
    await expect(badge).toContainText('Hors ligne depuis');
    await expect(waiting(page, 'svc_cash')).toHaveText(count!); // last known values kept
    await expect(row(page, t.number)).toBeVisible();

    // Issued while offline: shown once /events is back (/live + ticket read).
    const later = await issue('svc_cash');
    blocked = false;
    await expect(badge).toHaveAttribute('data-status', 'live', { timeout: 20_000 });
    await expect(row(page, later.number)).toBeVisible({ timeout: 2000 });
    await expect(waiting(page, 'svc_cash')).toHaveText(String(Number(count) + 1));
  });

  test('search by number and filter by service and status', async ({ page }) => {
    await open_live(page);
    const a1 = await issue('svc_cash');
    const a2 = await issue('svc_cash');
    const b1 = await issue('svc_account');
    await expect(row(page, b1.number)).toBeVisible();
    const numbers = () => page.getByTestId('ticket-number').allTextContents();

    await page.locator('input[name=number]').fill(a2.number.toLowerCase());
    await expect.poll(numbers).toEqual([a2.number]);
    await page.locator('input[name=number]').fill(a1.number.slice(0, 1));
    await expect.poll(numbers).toEqual([a2.number, a1.number]);
    await page.locator('input[name=number]').fill('');

    await page.locator('select[name=service]').selectOption('svc_account');
    await expect.poll(numbers).toEqual([b1.number]);
    await page.locator('select[name=service]').selectOption('');

    await row(page, a1.number).getByTestId('cancel-ticket').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Annuler le ticket' }).click();
    await page.locator('select[name=status]').selectOption('cancelled');
    await expect.poll(numbers).toEqual([a1.number]);
    await page.locator('select[name=status]').selectOption('waiting');
    await expect.poll(numbers).toEqual([b1.number, a2.number]);
  });

  test('a viewer sees the live data but no cancel or reset button', async ({ page }) => {
    await open_live(page, 'viewer');
    const t = await issue('svc_cash');
    await expect(row(page, t.number)).toBeVisible({ timeout: 2000 });
    await expect(page.getByTestId('service-card').first()).toBeVisible();
    await expect(page.getByTestId('reset-queue')).toHaveCount(0);
    await expect(page.getByTestId('cancel-ticket')).toHaveCount(0);
  });

  for (const user of ['viewer', 'manager', 'admin']) {
    test(`counters show their agent by name for ${user} (CR-7)`, async ({ page }) => {
      await open_live(page, user);
      await expect(page.locator('[data-testid=counter-row][data-counter=ctr_c1] td').nth(2)).toHaveText('Amina B.');
    });
  }

  test('an agent created while the page is open shows by name once seated', async ({ page }) => {
    await open_live(page);
    const admin = await as('admin');
    try {
      const created = await admin.post('users', {
        data: { username: 'agent_new', display_name: 'Lina N.', role: 'agent', password: 'longpassword', branch_ids: [CENTRAL], counter_id: 'ctr_c5' },
      });
      expect(created.status()).toBe(201);
      const { id } = await created.json();
      expect((await admin.post('counters/ctr_c5/open', { data: { agent_user_id: id } })).ok()).toBeTruthy();
    } finally {
      await admin.dispose();
    }
    const c5 = page.locator('[data-testid=counter-row][data-counter=ctr_c5]');
    await expect(c5.getByTestId('counter-status')).toHaveText('Ouvert', { timeout: 2000 });
    await expect(c5.locator('td').nth(2)).toHaveText('Lina N.', { timeout: 2000 });
  });
});
