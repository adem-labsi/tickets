// US2 independent test: the live view follows the server within 2 s without reload; cancel
// and reset work; it says when it is not live and comes back by itself (FR-008, SC-001).
import { request as pwRequest, type APIRequestContext, type Page, type WebSocketRoute } from '@playwright/test';
import { expect, loginAs, MOCK, PASSWORD, test } from './fixtures';

const CENTRAL = 'br_central';

async function issue(serviceId: string): Promise<{ id: string; number: string }> {
  const res = await fetch(`${MOCK}/tickets`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ branchId: CENTRAL, serviceId }),
  });
  expect(res.status).toBe(201);
  return res.json();
}

/** An agent at counter 1 (svc_cash), with its own cookies. */
async function agentAtCounter1(): Promise<APIRequestContext> {
  const ctx = await pwRequest.newContext({ baseURL: `${MOCK}/` });
  const res = await ctx.post('auth/login', { data: { username: 'agent1', password: PASSWORD } });
  expect(res.ok()).toBeTruthy();
  return ctx;
}

const card = (page: Page, serviceId: string) => page.locator(`[data-testid=service-card][data-service=${serviceId}]`);
const waiting = (page: Page, serviceId: string) => card(page, serviceId).getByTestId('waiting-count');
const row = (page: Page, number: string) => page.locator('tbody tr').filter({ has: page.getByTestId('ticket-number').getByText(number, { exact: true }) });

/** Open the live view and wait until it is live with today's tickets read. */
async function openLive(page: Page, user = 'manager'): Promise<void> {
  await loginAs(page, user, `live?branch=${CENTRAL}`);
  await expect(page.getByTestId('live-badge')).toHaveAttribute('data-status', 'live');
  await expect(page.getByTestId('tickets-loading')).toHaveCount(0);
}

test.describe('US2 live view', () => {
  test('a ticket issued at the kiosk shows within 2 s, without reload', async ({ page }) => {
    await openLive(page);
    const before = Number(await waiting(page, 'svc_cash').textContent());
    const t = await issue('svc_cash');
    await expect(waiting(page, 'svc_cash')).toHaveText(String(before + 1), { timeout: 2000 });
    await expect(row(page, t.number)).toBeVisible({ timeout: 2000 });
    await expect(row(page, t.number).getByTestId('ticket-status')).toHaveText('En attente');
  });

  test('call, start and finish at a counter update the counter row and the ticket', async ({ page }) => {
    await openLive(page);
    const t = await issue('svc_cash');
    await expect(row(page, t.number)).toBeVisible();
    const agent = await agentAtCounter1();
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
    await openLive(page);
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
    await openLive(page);
    const t = await issue('svc_account');
    await row(page, t.number).getByTestId('cancel-ticket').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Annuler', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(row(page, t.number).getByTestId('ticket-status')).toHaveText('En attente');
  });

  test('resetting a queue cancels its waiting tickets and says how many', async ({ page }) => {
    await openLive(page);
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
    let current: WebSocketRoute | null = null;
    await page.routeWebSocket(/\/api\/v1\/ws/, (ws) => {
      if (blocked) {
        void ws.close();
        return;
      }
      current = ws;
      ws.connectToServer();
    });
    await openLive(page);
    const t = await issue('svc_cash');
    await expect(row(page, t.number)).toBeVisible();
    const count = await waiting(page, 'svc_cash').textContent();

    blocked = true;
    await current!.close();
    const badge = page.getByTestId('live-badge');
    await expect(badge).toHaveAttribute('data-status', 'offline');
    await expect(badge).toContainText('Hors ligne depuis');
    await expect(waiting(page, 'svc_cash')).toHaveText(count!); // last known values kept
    await expect(row(page, t.number)).toBeVisible();

    // Issued while offline: shown once the socket is back (snapshot + ticket read).
    const later = await issue('svc_cash');
    blocked = false;
    await expect(badge).toHaveAttribute('data-status', 'live', { timeout: 20_000 });
    await expect(row(page, later.number)).toBeVisible({ timeout: 2000 });
    await expect(waiting(page, 'svc_cash')).toHaveText(String(Number(count) + 1));
  });

  test('search by number and filter by service and status', async ({ page }) => {
    await openLive(page);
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
    await openLive(page, 'viewer');
    const t = await issue('svc_cash');
    await expect(row(page, t.number)).toBeVisible({ timeout: 2000 });
    await expect(page.getByTestId('service-card').first()).toBeVisible();
    await expect(page.getByTestId('reset-queue')).toHaveCount(0);
    await expect(page.getByTestId('cancel-ticket')).toHaveCount(0);
  });

  for (const user of ['viewer', 'manager', 'admin']) {
    test(`counters show their agent by name for ${user} (CR-7)`, async ({ page }) => {
      await openLive(page, user);
      await expect(page.locator('[data-testid=counter-row][data-counter=ctr_c1] td').nth(2)).toHaveText('Amina B.');
    });
  }

  test('an agent created while the page is open shows by name once seated', async ({ page }) => {
    await openLive(page);
    const admin = await pwRequest.newContext({ baseURL: `${MOCK}/` });
    try {
      expect((await admin.post('auth/login', { data: { username: 'admin', password: PASSWORD } })).ok()).toBeTruthy();
      const created = await admin.post('users', {
        data: { username: 'agent_new', displayName: 'Lina N.', role: 'agent', password: 'longpassword', branchIds: [CENTRAL], counterId: 'ctr_c5' },
      });
      expect(created.status()).toBe(201);
      const { id } = await created.json();
      expect((await admin.post('counters/ctr_c5/open', { data: { agentUserId: id } })).ok()).toBeTruthy();
    } finally {
      await admin.dispose();
    }
    const c5 = page.locator('[data-testid=counter-row][data-counter=ctr_c5]');
    await expect(c5.getByTestId('counter-status')).toHaveText('Ouvert', { timeout: 2000 });
    await expect(c5.locator('td').nth(2)).toHaveText('Lina N.', { timeout: 2000 });
  });
});
