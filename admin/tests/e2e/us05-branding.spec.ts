// US5 independent test: as `super`, upload a logo and a font, set the name and two colours, see
// the previews follow before saving, and a connected TV receives the change within 2 seconds
// (SC-006); as `admin`, the same page is read only. Plus the acceptance scenarios: a font as a
// logo is refused, low contrast warns without blocking, the library says where each file is
// used, a used file cannot be deleted, a branch-level background changes only that branch, and
// bank admins may upload only service icons and voice packs (AS8).
import type { Page } from '@playwright/test';
import { expect, login_as, open_live, test, api_of } from './fixtures';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>');
// The mock checks the first bytes only; the preview falls back to the dashboard font.
const TTF = Buffer.concat([Buffer.from([0x00, 0x01, 0x00, 0x00]), Buffer.alloc(60)]);

const asset = (page: Page, name: string) => page.locator('[data-testid=asset]', { hasText: name });

async function upload(page: Page, kind: string, name: string, buffer: Buffer, mime_type = 'application/octet-stream'): Promise<void> {
  await page.locator('select[name=upload-kind]').selectOption(kind);
  await page.locator('input[name=upload-file]').setInputFiles({ name, mimeType: mime_type, buffer });
}

async function asset_id(page: Page, name: string): Promise<string> {
  const r = await api_of(page).get('/assets');
  const { items } = (await r.json()) as { items: { id: string; name: string }[] };
  const a = items.find((x) => x.name === name);
  expect(a, name).toBeTruthy();
  return a!.id;
}

async function effective(page: Page, branch_id: string): Promise<Record<string, unknown>> {
  const r = await api_of(page).get(`/settings?scope=branch&scope_id=${branch_id}`);
  return ((await r.json()) as { effective: Record<string, unknown> }).effective;
}

test.describe('US5 branding', () => {
  test('super sets the look; previews follow edits; a TV gets it within 2 s', async ({ page }) => {
    const tv = await open_live('display', 'br_central', { display_key: 'tv-us05-central' });
    try {
      await login_as(page, 'super', 'branding?branch=br_central');
      await expect(page.getByTestId('settings-form')).toBeVisible();
      await expect(page.getByTestId('branding-readonly')).toHaveCount(0);

      // A logo, uploaded from the branding page; a font is refused as a logo.
      await page.getByTestId('branding-upload').locator('summary').click();
      await upload(page, 'logo', 'police.ttf', TTF);
      await expect(page.getByTestId('upload-error')).toContainText('Types acceptés : PNG, SVG');
      await upload(page, 'logo', 'logo.png', PNG, 'image/png');
      await expect(page.locator('[data-testid=upload][data-state=done]')).toBeVisible();
      await tv.until((l) => l.assets.some((a) => a.name === 'logo.png'), 2000);
      const logo_id = await asset_id(page, 'logo.png');

      // Choose it: the previews show it before saving.
      await page.locator('select[name="brand.logo"]').selectOption({ label: 'logo.png' });
      await expect(page.getByTestId('tv-logo')).toHaveAttribute('src', new RegExp(logo_id));
      await expect(page.getByTestId('kiosk-logo')).toHaveAttribute('src', new RegExp(logo_id));

      // Name and two colours: previews change at once.
      await page.locator('[name="brand.name.fr"]').fill('Banque Exemple');
      await expect(page.getByTestId('kiosk-preview')).toContainText('Banque Exemple');
      await expect(page.getByTestId('ticket-preview')).toContainText('Banque Exemple');
      await expect(page.getByTestId('tv-preview')).toContainText('Banque Exemple');
      await page.locator('[name="theme.primary"]').fill('#AA0000');
      await expect(page.getByTestId('tv-call')).toHaveCSS('background-color', 'rgb(170, 0, 0)');
      await expect(page.getByTestId('kiosk-header')).toHaveCSS('background-color', 'rgb(170, 0, 0)');
      await page.locator('[name="theme.accent"]').fill('#00AA00');
      await expect(page.getByTestId('tv-call').locator('.num')).toHaveCSS('color', 'rgb(0, 170, 0)');
      await expect(page.getByTestId('ticket-width')).toContainText('80 mm');

      // Too little contrast: a warning naming both colours and the screens; saving still works.
      await expect(page.getByTestId('contrast-warning')).toHaveCount(0);
      await page.locator('[name="theme.text_on_primary"]').fill('#B00000');
      const warning = page.locator('[data-testid=contrast-warning][data-pair="theme.text_on_primary/theme.primary"]');
      await expect(warning).toContainText('« Texte sur la couleur principale » sur « Couleur principale »');
      await expect(warning).toContainText('TV, borne, guichet');

      const t0 = Date.now();
      await page.getByTestId('settings-save').click();
      const live = await tv.until((l) => l.settings['theme.primary'] === '#AA0000', 2000);
      expect(Date.now() - t0).toBeLessThan(2000);
      expect(live.settings).toMatchObject({ 'brand.logo': logo_id, 'brand.name': { fr: 'Banque Exemple' }, 'theme.accent': '#00AA00', 'theme.text_on_primary': '#B00000' });
      await expect(page.getByTestId('setting-edited')).toHaveCount(0);
      expect(await effective(page, 'br_central')).toMatchObject({ 'brand.logo': logo_id, 'theme.text_on_primary': '#B00000' });

      // A font, from the library; it shows in the library with where the logo is used.
      await page.getByRole('link', { name: 'Bibliothèque de fichiers' }).click();
      await expect(page).toHaveURL(/branding\/library/);
      await upload(page, 'font', 'Bank Sans.ttf', TTF);
      await expect(page.locator('[data-kind=font]').getByText('Bank Sans.ttf')).toBeVisible();
      await expect(asset(page, 'logo.png').getByTestId('asset-refs')).toHaveText('Logo (Toute la banque)');
      await expect(asset(page, 'Bank Sans.ttf').getByTestId('asset-unused')).toBeVisible();
      await page.getByRole('link', { name: 'Apparence' }).click();
      await page.locator('select[name="brand.font_latin"]').selectOption({ label: 'Bank Sans.ttf' });
      await page.getByTestId('settings-save').click();
      await expect(page.getByTestId('setting-edited')).toHaveCount(0);
    } finally {
      tv.close();
    }
  });

  test('a file in use cannot be deleted; once unused it can', async ({ page }) => {
    await login_as(page, 'super', 'branding/library?branch=br_central');
    await upload(page, 'logo', 'logo.png', PNG, 'image/png');
    await upload(page, 'icon', 'caisse.svg', SVG, 'image/svg+xml');
    await expect(asset(page, 'caisse.svg')).toBeVisible();
    const logo_id = await asset_id(page, 'logo.png');
    const icon_id = await asset_id(page, 'caisse.svg');

    // The logo is used by brand.logo: listed, no delete.
    expect((await api_of(page).patch('/settings', { data: { scope: 'global', scope_id: null, values: { 'brand.logo': logo_id } } })).ok()).toBeTruthy();
    await page.reload();
    await expect(asset(page, 'logo.png').getByTestId('asset-refs')).toHaveText('Logo (Toute la banque)');
    await expect(asset(page, 'logo.png').getByTestId('asset-in-use')).toBeVisible();
    await expect(asset(page, 'logo.png').getByTestId('asset-delete')).toHaveCount(0);

    // The icon looks unused, but a service took it meanwhile: the server refuses with its list.
    await expect(asset(page, 'caisse.svg').getByTestId('asset-unused')).toBeVisible();
    expect((await api_of(page).patch('/services/svc_cash', { data: { icon: icon_id } })).ok()).toBeTruthy();
    await asset(page, 'caisse.svg').getByTestId('asset-delete').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Supprimer' }).click();
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Icône du service A · Retrait d’espèces');
    await page.keyboard.press('Escape');
    await expect(asset(page, 'caisse.svg').getByTestId('asset-refs')).toHaveText('Icône du service A · Retrait d’espèces');

    // Once unused, it goes.
    expect((await api_of(page).patch('/services/svc_cash', { data: { icon: null } })).ok()).toBeTruthy();
    await page.reload();
    await asset(page, 'caisse.svg').getByTestId('asset-delete').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Supprimer' }).click();
    await expect(asset(page, 'caisse.svg')).toHaveCount(0);
    expect((await api_of(page).get(`/assets/${icon_id}`)).status()).toBe(404);
  });

  test('a background set for one branch changes only that branch', async ({ page }) => {
    const east = await open_live('display', 'br_east', { display_key: 'tv-us05-east' });
    try {
      await login_as(page, 'super', 'branding/library?branch=br_central');
      await upload(page, 'background', 'fond.png', PNG, 'image/png');
      await expect(asset(page, 'fond.png')).toBeVisible();
      const bg_id = await asset_id(page, 'fond.png');

      await page.goto('branding?branch=br_central&scope=branch');
      await expect(page.getByTestId('scope-picker').locator('input[value=branch]')).toBeChecked();
      await page.locator('select[name="brand.background"]').selectOption({ label: 'fond.png' });
      await expect(page.getByTestId('tv-preview')).toHaveAttribute('style', new RegExp(bg_id));
      await page.getByTestId('settings-save').click();
      await expect(page.getByTestId('setting-edited')).toHaveCount(0);

      expect((await effective(page, 'br_central'))['brand.background']).toBe(bg_id);
      expect((await effective(page, 'br_east'))['brand.background']).toBeNull();
      await page.waitForTimeout(300);
      expect((await east.live()).settings['brand.background']).toBeNull(); // Est's TV reads its own branch

      // Est's preview, at its own level, has no background.
      await page.locator('select[name=branch]').selectOption('br_east');
      await expect(page).toHaveURL(/branch=br_east/);
      await expect(page.getByTestId('tv-preview')).not.toHaveAttribute('style', new RegExp(bg_id));
    } finally {
      east.close();
    }
  });

  test('a bank admin sees the look read only and may upload only icons and voice packs', async ({ page }) => {
    await login_as(page, 'admin', 'branding?branch=br_central');
    await expect(page.getByTestId('settings-form')).toBeVisible();
    await expect(page.getByTestId('branding-readonly')).toBeVisible();
    const form = page.getByTestId('settings-form');
    await expect(form.locator('input, select, textarea').first()).toBeVisible();
    await expect(form.locator('input:enabled, select:enabled, textarea:enabled')).toHaveCount(0);
    await expect(page.getByTestId('settings-save')).toHaveCount(0);
    await expect(page.getByTestId('branding-upload')).toHaveCount(0);
    await expect(page.getByTestId('tv-preview')).toBeVisible();
    await expect(page.getByTestId('kiosk-preview')).toBeVisible();
    await expect(page.getByTestId('ticket-preview')).toBeVisible();

    await page.getByRole('link', { name: 'Bibliothèque de fichiers' }).click();
    await expect(page.getByTestId('asset-uploader')).toBeVisible();
    const kinds = await page.locator('select[name=upload-kind] option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
    expect(kinds).toEqual(['icon', 'voicePack']);
    await upload(page, 'icon', 'pret.svg', SVG, 'image/svg+xml');
    await expect(asset(page, 'pret.svg').getByTestId('asset-delete')).toBeVisible();
  });
});
