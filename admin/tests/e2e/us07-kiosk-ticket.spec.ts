// US7 independent test: switch the kiosk layout and the ticket blocks; the previews follow and a
// kiosk receives the effective settings. Plus the acceptance scenarios: large buttons with the
// real services (AS1), one language → no language choice (AS2), blocks reordered or removed at
// 58 and 80 mm (AS3), never Arabic on the ticket (AS4), unknown QR variable refused with the
// allowed ones (AS5), the printed logo read only for a bank admin (AS6).
import type { Page } from '@playwright/test';
import { expect, loginAs, openWs, test } from './fixtures';

interface Svc {
  id: string;
  name: { fr: string };
  active: boolean;
  color: string | null;
}

const ARABIC = /[؀-ۿ]/;

async function blocksShown(page: Page): Promise<string[]> {
  return page.getByTestId('ticket-preview').locator('[data-block]').evaluateAll((els) => els.map((e) => e.getAttribute('data-block') ?? ''));
}

async function effective(page: Page, branchId: string): Promise<Record<string, unknown>> {
  const r = await page.request.get(`/api/v1/settings?scope=branch&scopeId=${branchId}`);
  return ((await r.json()) as { effective: Record<string, unknown> }).effective;
}

test.describe('US7 kiosk and ticket', () => {
  test('large buttons show the real services; a kiosk receives the layout', async ({ page }) => {
    const kiosk = await openWs('kiosk', 'br_central');
    try {
      await loginAs(page, 'admin', 'kiosk?branch=br_central');
      await expect(page.getByTestId('settings-form')).toBeVisible();
      const preview = page.getByTestId('kiosk-preview');
      await expect(preview).toHaveAttribute('data-template', 'grid');

      await page.locator('select[name="kiosk.template"]').selectOption('largeButtons');
      await expect(preview).toHaveAttribute('data-template', 'largeButtons');
      const { items } = (await (await page.request.get('/api/v1/services')).json()) as { items: Svc[] };
      const active = items.filter((s) => s.active);
      expect(active.length).toBeGreaterThan(0);
      await expect(preview.locator('[data-service]')).toHaveCount(active.length);
      for (const s of active) {
        const button = preview.locator(`[data-service="${s.id}"]`);
        await expect(button).toContainText(s.name.fr);
        if (s.color) await expect(button).toHaveCSS('background-color', hexToRgb(s.color));
      }

      // The list layout too, and the welcome screen.
      await page.locator('select[name="kiosk.template"]').selectOption('list');
      await expect(preview).toHaveAttribute('data-template', 'list');
      await page.getByTestId('kiosk-screen-picker').getByLabel('Écran d’accueil').check();
      await expect(preview).toHaveAttribute('data-screen', 'welcome');
      await expect(page.getByTestId('kiosk-welcome')).toContainText('Bienvenue');
      await page.locator('select[name="kiosk.idleScreen"]').selectOption('services');
      await expect(preview).toHaveAttribute('data-screen', 'services');

      await page.locator('select[name="kiosk.template"]').selectOption('largeButtons');
      await page.getByTestId('settings-save').click();
      await expect(page.getByTestId('setting-edited')).toHaveCount(0);
      const changed = await kiosk.waitFor('settings.changed', (m) => (m.data as { effective: Record<string, unknown> }).effective['kiosk.template'] === 'largeButtons', 2000);
      expect((changed.data as { keys: string[] }).keys).toEqual(expect.arrayContaining(['kiosk.template', 'kiosk.idleScreen']));
      expect(await effective(page, 'br_central')).toMatchObject({ 'kiosk.template': 'largeButtons', 'kiosk.idleScreen': 'services' });
    } finally {
      kiosk.close();
    }
  });

  test('one kiosk language: no language choice', async ({ page }) => {
    await loginAs(page, 'admin', 'kiosk?branch=br_central');
    const langs = page.locator('[data-setting="kiosk.languages"]');
    await expect(page.getByTestId('kiosk-lang-choice')).toBeVisible();
    await langs.locator('[data-value=ar] [data-testid=enumlist-remove]').click();
    await expect(langs.getByTestId('sortable-item')).toHaveCount(1);
    await expect(page.getByTestId('kiosk-lang-choice')).toHaveCount(0);
    await page.getByTestId('kiosk-screen-picker').getByLabel('Écran d’accueil').check();
    await expect(page.getByTestId('kiosk-welcome')).toBeVisible();
    await expect(page.getByTestId('kiosk-lang-choice')).toHaveCount(0);
  });

  test('ticket blocks follow at 58 and 80 mm, never in Arabic', async ({ page }) => {
    const kiosk = await openWs('kiosk', 'br_central');
    try {
      await loginAs(page, 'admin', 'ticket?branch=br_central');
      await expect(page.getByTestId('settings-form')).toBeVisible();
      const preview = page.getByTestId('ticket-preview');
      const field = page.locator('[data-setting="ticket.fields"]');
      const start = await blocksShown(page);
      expect(start).toEqual(['logo', 'bankName', 'branchName', 'header', 'number', 'service', 'dateTime', 'queueInfo', 'footer']);

      // Move the number to the top, drop the logo, add the QR code.
      for (let i = 0; i < 4; i++) await field.locator('[data-testid=sortable-item][data-key=number] [data-testid=move-up]').click();
      await expect.poll(() => blocksShown(page)).toEqual(['number', 'logo', 'bankName', 'branchName', 'header', 'service', 'dateTime', 'queueInfo', 'footer']);
      await field.locator('input[name="ticket.fields.logo"]').uncheck();
      await field.locator('input[name="ticket.fields.qr"]').check();
      const blocks = ['number', 'bankName', 'branchName', 'header', 'service', 'dateTime', 'queueInfo', 'footer', 'qr'];
      await expect.poll(() => blocksShown(page)).toEqual(blocks);
      await expect(page.getByTestId('ticket-qr-text')).toBeVisible();

      // Real paper width.
      for (const mm of [58, 80]) {
        await page.locator('select[name="ticket.paperWidthMm"]').selectOption(String(mm));
        await expect(preview).toHaveAttribute('data-width-mm', String(mm));
        await expect(page.getByTestId('ticket-width')).toContainText(`${mm} mm`);
        const box = await preview.boundingBox();
        expect(Math.abs(box!.width - (mm * 96) / 25.4)).toBeLessThan(1);
        expect(await blocksShown(page)).toEqual(blocks);
      }

      // Never Arabic, though the kiosk offers Arabic; both printed languages show.
      const kioskLangs = (await effective(page, 'br_central'))['kiosk.languages'];
      expect(kioskLangs).toContain('ar');
      await page.locator('[data-setting="ticket.languages"] [data-testid=enumlist-add][data-value=en]').click();
      await expect(preview.locator('[lang=en]').first()).toBeVisible();
      expect(await preview.innerText()).not.toMatch(ARABIC);
      await expect(preview.locator('[lang=ar]')).toHaveCount(0);

      await page.getByTestId('settings-save').click();
      await expect(page.getByTestId('setting-edited')).toHaveCount(0);
      const changed = await kiosk.waitFor('settings.changed', (m) => JSON.stringify((m.data as { effective: Record<string, unknown> }).effective['ticket.fields']) === JSON.stringify(blocks), 2000);
      expect((changed.data as { effective: Record<string, unknown> }).effective['ticket.paperWidthMm']).toBe('80');
    } finally {
      kiosk.close();
    }
  });

  test('an unknown QR variable is refused with the allowed ones', async ({ page }) => {
    await loginAs(page, 'admin', 'ticket?branch=br_central');
    const row = page.locator('[data-setting="ticket.qrContent"]');
    await row.locator('input[name="ticket.qrContent"]').fill('{foo}');
    await expect(row.getByRole('alert')).toContainText('{foo}');
    for (const v of ['{ticketId}', '{number}', '{branchCode}', '{serviceCode}', '{issuedAt}']) await expect(row.getByRole('alert')).toContainText(v);
    await page.getByTestId('settings-save').click();
    await expect(row.getByTestId('setting-edited')).toBeVisible();
    expect((await effective(page, 'br_central'))['ticket.qrContent']).toBe('{ticketId}');

    // The server says the same.
    const r = await page.request.patch('/api/v1/settings', { data: { scope: 'global', scopeId: null, values: { 'ticket.qrContent': '{foo}' } } });
    expect(r.status()).toBe(400);
    expect(JSON.stringify(await r.json())).toContain('unknown_variable');

    // A variable button inserts a known token; the error goes and the value saves.
    await row.locator('input[name="ticket.qrContent"]').fill('Q-');
    await row.locator('[data-testid=qr-variable][data-value=number]').click();
    await expect(row.locator('input[name="ticket.qrContent"]')).toHaveValue('Q-{number}');
    await expect(row.getByRole('alert')).toHaveCount(0);
    await page.locator('[data-setting="ticket.fields"] input[name="ticket.fields.qr"]').check();
    await expect(page.getByTestId('ticket-qr-text')).toHaveText(/^Q-[A-Z]045$/);
    await page.getByTestId('settings-save').click();
    await expect(page.getByTestId('setting-edited')).toHaveCount(0);
    expect((await effective(page, 'br_central'))['ticket.qrContent']).toBe('Q-{number}');
  });

  test('the printed logo is read only for a bank admin, the rest editable', async ({ page }) => {
    await loginAs(page, 'admin', 'ticket?branch=br_central');
    await expect(page.getByTestId('settings-form')).toBeVisible();
    await expect(page.locator('select[name="ticket.logo"]')).toBeDisabled();
    await expect(page.locator('[data-setting="ticket.logo"]')).toContainText('🔒');
    for (const name of ['ticket.paperWidthMm', 'ticket.qrContent', 'ticket.headerText.fr', 'ticket.footerText.fr', 'ticket.fields.qr']) {
      await expect(page.locator(`[name="${name}"]`), name).toBeEnabled();
    }
    await expect(page.getByTestId('settings-save')).toBeVisible();

    await loginAs(page, 'super', 'ticket?branch=br_central');
    await expect(page.locator('select[name="ticket.logo"]')).toBeEnabled();
  });
});

function hexToRgb(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}
