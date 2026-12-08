// US6 independent test: the French wording of a TV text at bank level and its Arabic for one
// branch; the effective texts of both branches; a connected TV receives `texts.changed`
// (< 2 s, SC-006). Plus the acceptance scenarios: length count and limit, placeholders, no
// Arabic on a ticket, Arabic typed right to left, reset to the level above, search, screen
// filter, "changed only", read only below bank admin, and someone else's change (R9).
import type { Page } from '@playwright/test';
import { expect, loginAs, openWs, test } from './fixtures';

type Effective = Record<string, Record<string, string>>;
const text = (page: Page, key: string) => page.locator(`[data-text="${key}"]`);
const lang = (page: Page, key: string, l: string) => text(page, key).locator(`tr[data-lang=${l}]`);
const input = (page: Page, key: string, l: string) => page.locator(`[name="${key}.${l}"]`);
const source = (page: Page, key: string, l: string) => lang(page, key, l).getByTestId('text-source');

async function open(page: Page, user: string, query = 'branch=br_central'): Promise<void> {
  await loginAs(page, user, `texts?${query}`);
  await expect(page.getByTestId('texts-form')).toBeVisible();
}

async function save(page: Page): Promise<void> {
  await page.getByTestId('texts-save').click();
  await expect(page.getByTestId('text-edited')).toHaveCount(0);
  await expect(page.getByTestId('texts-save')).toBeDisabled();
}

async function effective(page: Page, branchId: string): Promise<Effective> {
  const r = await page.request.get(`/api/v1/texts?scope=branch&scopeId=${branchId}`);
  expect(r.ok()).toBeTruthy();
  return (await r.json()).effective;
}

async function stored(page: Page, scope: string, scopeId?: string): Promise<Record<string, unknown>> {
  const q = new URLSearchParams({ scope, ...(scopeId && { scopeId }) });
  const { values } = (await (await page.request.get(`/api/v1/texts?${q}`)).json()) as { values: { key: string; value: unknown }[] };
  return Object.fromEntries(values.map((v) => [v.key, v.value]));
}

test.describe('US6 customer texts', () => {
  test('bank wording, Arabic for one branch, both branches compared, TV updated, reset', async ({ page }) => {
    const KEY = 'tv.nowServing';
    const central = await openWs('display', 'br_central', { displayKey: 'tv-us06-central' });
    const east = await openWs('display', 'br_east', { displayKey: 'tv-us06-east' });
    try {
      await open(page, 'admin');
      await expect(page.locator('h1')).toHaveText('Textes clients');
      // Where it appears, the default in each language, the current wording and its level.
      await expect(text(page, KEY).getByTestId('text-screens')).toHaveText('TV');
      await expect(lang(page, KEY, 'fr').getByTestId('text-default')).toHaveText('Appel en cours');
      await expect(lang(page, KEY, 'ar').getByTestId('text-default')).toHaveText('النداء الحالي');
      await expect(lang(page, KEY, 'en').getByTestId('text-current')).toHaveText('Now calling');
      await expect(source(page, KEY, 'fr')).toHaveAttribute('data-source', 'default');

      // Bank level, French.
      await input(page, KEY, 'fr').fill('À vous');
      await expect(text(page, KEY).getByTestId('text-edited')).toBeVisible();
      const sent = Date.now();
      await save(page);
      await expect(source(page, KEY, 'fr')).toHaveAttribute('data-source', 'global');
      const tvEast = await east.waitFor('texts.changed', (m) => (m.data as { effective: Effective }).effective[KEY]?.fr === 'À vous', 2000);
      expect(Date.now() - sent).toBeLessThan(2000);
      expect((tvEast.data as { keys: string[] }).keys).toEqual([KEY]);

      // Centrale, Arabic, typed right to left.
      await page.getByTestId('scope-picker').locator('input[value=branch]').check();
      await expect(page).toHaveURL(/scope=branch/);
      await expect(lang(page, KEY, 'fr').getByTestId('text-current')).toHaveText('À vous');
      await expect(source(page, KEY, 'fr')).toHaveAttribute('data-source', 'global');
      await expect(input(page, KEY, 'ar')).toHaveAttribute('dir', 'rtl');
      await expect(input(page, KEY, 'ar')).toHaveAttribute('lang', 'ar');
      await expect(input(page, KEY, 'fr')).toHaveAttribute('dir', 'ltr');
      await input(page, KEY, 'ar').fill('دورك');
      await save(page);
      await expect(source(page, KEY, 'ar')).toHaveAttribute('data-source', 'branch');
      await central.waitFor('texts.changed', (m) => (m.data as { effective: Effective }).effective[KEY]?.ar === 'دورك', 2000);

      // Effective texts of both branches.
      expect((await effective(page, 'br_central'))[KEY]).toEqual({ fr: 'À vous', en: 'Now calling', ar: 'دورك' });
      expect((await effective(page, 'br_east'))[KEY]).toEqual({ fr: 'À vous', en: 'Now calling', ar: 'النداء الحالي' });

      // Reset: the level above applies again.
      await lang(page, KEY, 'ar').getByTestId('text-reset-lang').click();
      await expect(source(page, KEY, 'ar')).toHaveAttribute('data-source', 'default');
      await expect(lang(page, KEY, 'ar').getByTestId('text-current')).toHaveText('النداء الحالي');
      await save(page);
      expect(await stored(page, 'branch', 'br_central')).toEqual({});
      await page.getByTestId('scope-picker').locator('input[value=global]').check();
      await expect(source(page, KEY, 'fr')).toHaveAttribute('data-source', 'global');
      await text(page, KEY).getByTestId('text-reset').click();
      await expect(source(page, KEY, 'fr')).toHaveAttribute('data-source', 'default');
      await save(page);
      expect(await stored(page, 'global')).toEqual({});
    } finally {
      central.close();
      east.close();
    }
  });

  test('length, placeholders and languages are checked as the admin types', async ({ page }) => {
    await open(page, 'admin');
    // tv.ticket: at most 16 characters.
    await input(page, 'tv.ticket', 'fr').fill('x'.repeat(16));
    await expect(lang(page, 'tv.ticket', 'fr').getByTestId('text-count')).toHaveText('16 / 16 caractères');
    await expect(lang(page, 'tv.ticket', 'fr').getByTestId('text-error')).toHaveCount(0);
    await input(page, 'tv.ticket', 'fr').fill('x'.repeat(17));
    await expect(lang(page, 'tv.ticket', 'fr').getByTestId('text-count')).toHaveText('17 / 16 caractères');
    await expect(lang(page, 'tv.ticket', 'fr').getByTestId('text-error')).toContainText('16');
    await expect(page.getByTestId('texts-save')).toBeDisabled();
    await expect(page.getByTestId('texts-invalid')).toBeVisible();
    await text(page, 'tv.ticket').getByTestId('text-revert').click();

    // Placeholders: removing or misspelling {count} lists the expected ones.
    await input(page, 'kiosk.peopleWaiting', 'fr').fill('personnes en attente');
    await expect(lang(page, 'kiosk.peopleWaiting', 'fr').getByTestId('text-error')).toContainText('{count}');
    await input(page, 'kiosk.peopleWaiting', 'fr').fill('{cout} personnes');
    await expect(lang(page, 'kiosk.peopleWaiting', 'fr').getByTestId('text-error')).toContainText('{count}');
    await expect(page.getByTestId('texts-save')).toBeDisabled();
    await input(page, 'kiosk.peopleWaiting', 'fr').fill('{count} personnes');
    await expect(lang(page, 'kiosk.peopleWaiting', 'fr').getByTestId('text-error')).toHaveCount(0);
    // A text with no placeholder may not gain one.
    await input(page, 'tv.waiting', 'en').fill('{count} waiting');
    await expect(lang(page, 'tv.waiting', 'en').getByTestId('text-error')).toBeVisible();
    await input(page, 'tv.waiting', 'en').fill('');
    await expect(page.getByTestId('texts-save')).toBeEnabled();

    // Printed tickets: French and English only.
    await expect(text(page, 'ticket.service').locator('tr[data-lang]')).toHaveCount(2);
    await expect(input(page, 'ticket.service', 'ar')).toHaveCount(0);
    await expect(text(page, 'ticket.service').getByTestId('text-ticket-note')).toBeVisible();

    await save(page);
    expect(await stored(page, 'global')).toEqual({ 'kiosk.peopleWaiting': { fr: '{count} personnes' } });
  });

  test('search, filter by screen, changed only', async ({ page }) => {
    const r = await page.request.post('/api/v1/auth/login', { data: { username: 'admin', password: 'demo' } });
    expect(r.ok()).toBeTruthy();
    expect((await page.request.patch('/api/v1/texts', { data: { scope: 'global', scopeId: null, values: { 'kiosk.back': { fr: 'Précédent' } } } })).ok()).toBeTruthy();
    await open(page, 'admin');
    const all = await page.locator('[data-text]').count();
    expect(all).toBeGreaterThan(20);

    await page.locator('[name=text-search]').fill('derniers');
    await expect(page.locator('[data-text]')).toHaveCount(1);
    await expect(text(page, 'tv.recentCalls')).toBeVisible();
    await page.locator('[name=text-search]').fill('Précédent');
    await expect(page.locator('[data-text]')).toHaveCount(1);
    await expect(text(page, 'kiosk.back')).toBeVisible();
    await page.locator('[name=text-search]').fill('');

    await page.locator('select[name=text-screen]').selectOption('ticket');
    const tickets = await page.locator('[data-text]').evaluateAll((els) => els.map((e) => e.getAttribute('data-text')));
    expect(tickets.length).toBeGreaterThan(0);
    expect(tickets.every((k) => k?.startsWith('ticket.'))).toBe(true);
    await page.locator('select[name=text-screen]').selectOption('');

    await page.locator('[name=text-changed]').check();
    await expect(page.locator('[data-text]')).toHaveCount(1);
    await expect(text(page, 'kiosk.back')).toBeVisible();
    await page.locator('[name=text-changed]').uncheck();
    await expect(page.locator('[data-text]')).toHaveCount(all);
  });

  test('managers and viewers read only', async ({ page }) => {
    for (const user of ['manager', 'viewer']) {
      await open(page, user);
      await expect(page.getByTestId('texts-readonly')).toBeVisible();
      await expect(input(page, 'tv.nowServing', 'fr')).toHaveAttribute('readonly', '');
      await expect(page.getByTestId('texts-save')).toHaveCount(0);
      await expect(page.getByTestId('text-reset-lang')).toHaveCount(0);
    }
  });

  test('a change by someone else re-reads the texts and names the one being edited', async ({ page }) => {
    await open(page, 'admin');
    await input(page, 'tv.nowServing', 'fr').fill('Mine');
    const patch = (values: Record<string, unknown>) => page.request.patch('/api/v1/texts', { data: { scope: 'global', scopeId: null, values } });
    expect((await patch({ 'tv.nowServing': { fr: 'Theirs' }, 'tv.waiting': { fr: 'Patientez' } })).ok()).toBeTruthy();
    await expect(page.getByTestId('texts-conflict')).toContainText('tv.nowServing');
    await expect(lang(page, 'tv.waiting', 'fr').getByTestId('text-current')).toHaveText('Patientez');
    await expect(input(page, 'tv.nowServing', 'fr')).toHaveValue('Mine');
    await page.getByTestId('take-theirs').click();
    await expect(input(page, 'tv.nowServing', 'fr')).toHaveValue('Theirs');
    await expect(page.getByTestId('texts-conflict')).toHaveCount(0);
  });
});
