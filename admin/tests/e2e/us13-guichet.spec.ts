// Counter screen (guichet), against the Go API's demo data: agent1 sits at counter 1 of the
// central branch (open, service 1 = A "Retrait d’espèces"), agent4 at counter 4 (services 2, 3).
import type { Page } from '@playwright/test';
import { api_of, bearer, expect, login_as, MOCK, open_live, test } from './fixtures';

const CENTRAL = 1;

async function issue(service_id: number): Promise<{ id: number; number: string }> {
  const r = await fetch(`${MOCK}/tickets`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ branch_id: CENTRAL, service_id }) });
  expect(r.status).toBe(201);
  return (await r.json()) as { id: number; number: string };
}

async function ticket(id: number): Promise<{ status: string; service_id: number; counter_id: number | null }> {
  const r = await fetch(`${MOCK}/tickets/${id}`, { headers: await bearer('super') });
  return (await r.json()) as { status: string; service_id: number; counter_id: number | null };
}

async function open_guichet(page: Page, user = 'agent1'): Promise<void> {
  await login_as(page, user, 'agent');
  await expect(page.getByTestId('live-badge')).toHaveAttribute('data-status', 'live');
}

const queue = (page: Page, service_id: number) => page.locator(`[data-testid=queue-service][data-service="${service_id}"]`);

test.describe('US13 counter screen', () => {
  test('a new customer shows in the queue; call, start and finish', async ({ page }) => {
    await open_guichet(page);
    await expect(page.getByTestId('guichet-title')).toHaveText('Guichet 1');
    await expect(page.getByTestId('counter-status')).toHaveAttribute('data-status', 'open');
    await expect(page.getByTestId('no-current')).toBeVisible();
    await expect(page.getByTestId('action-call-next')).toBeDisabled(); // nobody waits

    // Issued at the kiosk: on the screen within 2 s, without reload.
    const t = await issue(1);
    await expect(queue(page, 1).getByTestId('waiting-ticket')).toHaveCount(1, { timeout: 2000 });
    await expect(queue(page, 1).getByTestId('waiting-ticket')).toContainText(t.number);

    await page.getByTestId('action-call-next').click();
    await expect(page.getByTestId('current-number')).toHaveText(t.number);
    await expect(page.getByTestId('current-ticket')).toHaveAttribute('data-status', 'called');
    await expect(queue(page, 1).getByTestId('waiting-ticket')).toHaveCount(0);
    await expect(page.getByTestId('action-call-next')).toBeDisabled(); // start, miss or transfer first

    await page.getByTestId('action-recall').click();
    await expect(page.getByTestId('current-status')).toContainText('rappelé 1 fois');

    await page.getByTestId('action-start').click();
    await expect(page.getByTestId('current-ticket')).toHaveAttribute('data-status', 'serving');
    await page.getByTestId('action-complete').click();
    await expect(page.getByTestId('no-current')).toBeVisible();
    expect((await ticket(t.id)).status).toBe('done');
  });

  test('a customer from the list is called out of turn; an absent one is marked so', async ({ page }) => {
    const first = await issue(1);
    const second = await issue(1);
    await open_guichet(page);
    await expect(queue(page, 1).getByTestId('waiting-ticket')).toHaveCount(2);
    await queue(page, 1).locator(`[data-testid=waiting-ticket][data-ticket="${second.id}"]`).getByTestId('call-ticket').click();
    await expect(page.getByTestId('current-number')).toHaveText(second.number);
    await page.getByTestId('action-miss').click();
    await expect(page.getByTestId('no-current')).toBeVisible();
    expect((await ticket(second.id)).status).toBe('missed');
    expect((await ticket(first.id)).status).toBe('waiting');
  });

  test('a paused counter calls nobody until it opens again; closing frees it', async ({ page }) => {
    await issue(1);
    await open_guichet(page);
    await page.getByTestId('action-pause').click();
    await expect(page.getByTestId('counter-status')).toHaveAttribute('data-status', 'paused');
    await expect(page.getByTestId('action-call-next')).toBeDisabled();
    await expect(page.getByTestId('call-ticket').first()).toBeDisabled();

    await page.getByTestId('action-open').click();
    await expect(page.getByTestId('counter-status')).toHaveAttribute('data-status', 'open');
    await expect(page.getByTestId('action-call-next')).toBeEnabled();

    await page.getByTestId('action-close').click();
    await expect(page.getByTestId('counter-status')).toHaveAttribute('data-status', 'closed');
    await expect(page.getByTestId('no-current')).toHaveText('Ouvrez le guichet pour appeler des clients.');
  });

  test('a customer is transferred to another service; the dashboard sees it', async ({ page }) => {
    const t = await issue(1);
    const dashboard = await open_live('dashboard', CENTRAL, { as: 'manager' });
    try {
      await open_guichet(page);
      await page.getByTestId('action-call-next').click();
      await expect(page.getByTestId('current-number')).toHaveText(t.number);
      const form = page.getByTestId('transfer');
      await form.locator('select[name=to_service]').selectOption('3');
      await form.getByTestId('action-transfer').click();
      await expect(page.getByTestId('no-current')).toBeVisible();
      const after = await ticket(t.id);
      expect(after).toMatchObject({ status: 'waiting', service_id: 3 });
      await dashboard.until((l) => (l.queues as { service_id: number; waiting_count: number }[]).some((q) => q.service_id === 3 && q.waiting_count === 1));
    } finally {
      dashboard.close();
    }
  });

  test('a refusal from the server is shown in the agent’s language', async ({ page }) => {
    const gone = await issue(1);
    const cancelled = await fetch(`${MOCK}/tickets/${gone.id}/cancel`, { method: 'POST', headers: { 'content-type': 'application/json', ...(await bearer('manager')) }, body: '{}' });
    expect(cancelled.ok).toBeTruthy();
    const t = await issue(1);
    await open_guichet(page);
    // The click asks for the cancelled ticket, as a screen that missed the cancellation would.
    await page.route('**/counters/1/call-ticket', (r) => r.continue({ postData: JSON.stringify({ ticket_id: gone.id }) }));
    await queue(page, 1).locator(`[data-testid=waiting-ticket][data-ticket="${t.id}"]`).getByTestId('call-ticket').click();
    await expect(page.getByRole('alert')).toHaveText(/Ce ticket ne peut pas être appelé\./);
    await expect(page.getByTestId('no-current')).toBeVisible();
    expect((await ticket(t.id)).status).toBe('waiting');
  });

  test('an agent without a counter chooses one; the choice is kept', async ({ page }) => {
    await login_as(page, 'admin', 'setup/users'); // drop agent2's counter, as an admin would
    const agent2 = 7;
    expect((await api_of(page).patch(`/users/${agent2}`, { data: { counter_id: null } })).ok()).toBeTruthy();

    await open_guichet(page, 'agent2');
    await expect(page.getByTestId('no-counter')).toBeVisible();
    await page.getByTestId('counter-select').selectOption('3');
    await expect(page.getByTestId('guichet-title')).toHaveText('Guichet 3');
    await page.reload();
    await expect(page.getByTestId('guichet-title')).toHaveText('Guichet 3');
  });
});
