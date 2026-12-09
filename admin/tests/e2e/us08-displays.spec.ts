// US8 independent test: as a branch manager, a TV that connects for the first time is listed as
// new; naming it clears that; "identify" reaches it; when it disconnects it shows offline with
// its last-seen time and no commands. Plus the acceptance scenarios: an image ad upload, a
// playlist item with weight 3 and a weekday-morning schedule that reaches the TVs using it, an
// image without duration refused, deleting a used ad or an assigned playlist refused with the
// reason, and a "calls only" layout for one TV only.
import type { Page } from '@playwright/test';
import { expect, login_as, open_live, test, api_of } from './fixtures';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

interface display_json {
  id: string;
  key: string;
  name: string;
  is_new: boolean;
  playlist_id: string | null;
  layout_overrides: Record<string, unknown>;
}

async function displays(page: Page): Promise<display_json[]> {
  const r = await api_of(page).get('/displays?branch_id=br_central');
  return ((await r.json()) as { items: display_json[] }).items;
}

async function display_by_key(page: Page, key: string): Promise<display_json> {
  let found: display_json | undefined;
  await expect.poll(async () => (found = (await displays(page)).find((d) => d.key === key))).toBeTruthy();
  return found!;
}

const row = (page: Page, display_id: string) => page.locator('tr', { has: page.locator(`[data-display="${display_id}"]`) });
const playlist_row = (page: Page, name: string) => page.locator('tr', { has: page.locator('[data-playlist]', { hasText: name }) });

test.describe('US8 displays, ads and playlists', () => {
  test('a new TV is listed as new, named, identified, and goes offline', async ({ page }) => {
    await login_as(page, 'manager', 'displays?branch=br_central');
    await expect(row(page, 'dsp_hall')).toBeVisible();

    // The TV connects while the page is open: the page learns about it without a reload.
    const tv = await open_live('display', 'br_central', { display_key: 'tv-us08-new' });
    try {
      const { id } = await display_by_key(page, 'tv-us08-new');
      const r = row(page, id);
      await expect(r.getByTestId('display-new')).toBeVisible();
      await expect(r.getByTestId('display-status')).toHaveAttribute('data-status', 'online');

      // Naming it clears "new".
      await r.getByTestId('edit').click();
      const form = page.getByTestId('display-form');
      await form.locator('input[name=name]').fill('Écran accueil');
      await form.locator('input[name=location]').fill('Accueil, à droite');
      await form.getByTestId('form-submit').click();
      await expect(form).toBeHidden();
      await expect(r.getByTestId('display-new')).toHaveCount(0);
      await expect(r).toContainText('Écran accueil');
      await expect(r).toContainText('Accueil, à droite');
      expect((await display_by_key(page, 'tv-us08-new')).is_new).toBe(false);

      // Identify reaches the TV.
      await r.locator('[data-command=identify]').click();
      const cmd = await tv.until((l) => !!l.commands?.some((c) => c.command === 'identify'));
      expect((cmd.display as { id: string }).id).toBe(id);

      // It disconnects: offline within 30 s, with its last-seen time, and no commands.
      tv.close();
      await expect(r.getByTestId('display-status')).toHaveAttribute('data-status', 'offline', { timeout: 30_000 });
      await expect(r.getByTestId('display-last-seen')).toHaveText(/\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}/);
      await expect(r.getByTestId('display-no-commands')).toBeVisible();
      await expect(r.locator('[data-command]')).toHaveCount(0);
      // A TV that was never connected offers no command either.
      await expect(row(page, 'dsp_floor1').locator('[data-command]')).toHaveCount(0);
    } finally {
      tv.close();
    }
  });

  test('an image ad in a weekday-morning playlist reaches the TV; no duration is refused', async ({ page }) => {
    const tv = await open_live('display', 'br_central', { display_key: 'tv-us08-ads' });
    try {
      await login_as(page, 'manager', 'ads?branch=br_central');
      await page.locator('input[name=ad-file]').setInputFiles({ name: 'promo.png', mimeType: 'image/png', buffer: PNG });
      const ad = page.locator('[data-testid=ad]', { hasText: 'promo' });
      await expect(ad).toBeVisible();
      await expect(ad.getByTestId('ad-unused')).toBeVisible();

      await page.getByRole('link', { name: 'Listes de lecture' }).click();
      await page.getByTestId('playlist-new').click();
      const form = page.getByTestId('playlist-form');
      await form.locator('input[name=name]').fill('Matin');
      await form.locator('select[name=add-ad]').selectOption({ label: 'promo (Image)' });
      await form.getByTestId('item-add').click();
      const item = form.getByTestId('playlist-item');
      await expect(item).toHaveCount(1);

      // An image without a duration is refused, with the reason.
      await item.locator('input[name=duration_sec]').fill('');
      await form.getByTestId('form-submit').click();
      await expect(item.getByRole('alert')).toHaveText('Une durée est obligatoire pour une image.');
      await expect(form).toBeVisible();

      await item.locator('input[name=duration_sec]').fill('8');
      await item.locator('input[name=weight]').fill('3');
      await item.locator('input[value=custom]').check();
      for (const day of [1, 2, 3, 4, 5]) await item.locator(`input[name=day][value="${day}"]`).check();
      await item.locator('input[name=start_time]').fill('08:00');
      await item.locator('input[name=end_time]').fill('12:00');
      await form.getByTestId('form-submit').click();
      await expect(form).toBeHidden();

      const pl = playlist_row(page, 'Matin');
      await expect(pl.getByTestId('playlist-items')).toContainText('promo');
      await expect(pl.getByTestId('playlist-items')).toContainText('poids 3');
      await expect(pl.getByTestId('playlist-items')).toContainText('lun., mar., mer., jeu., ven. · 08:00–12:00');
      const { items: lists } = (await (await api_of(page).get('/playlists?branch_id=br_central')).json()) as { items: { id: string; name: string; items: unknown[] }[] };
      const matin = lists.find((p) => p.name === 'Matin')!;
      expect(matin.items).toEqual([
        { ad_id: expect.any(String), duration_sec: 8, weight: 3, schedule: { start_date: null, end_date: null, days_of_week: [1, 2, 3, 4, 5], start_time: '08:00', end_time: '12:00' } },
      ]);
      // The server refuses an image without duration too.
      const ad_id = (matin.items[0] as { ad_id: string }).ad_id;
      const refused = await api_of(page).post('/playlists', { data: { branch_id: 'br_central', name: 'X', items: [{ ad_id, duration_sec: null, weight: 1, schedule: null }] } });
      expect(refused.status()).toBe(400);
      expect(JSON.stringify(await refused.json())).toContain('duration_required');

      // Assign it to the TV: the TV gets it.
      const { id } = await display_by_key(page, 'tv-us08-ads');
      await page.getByRole('link', { name: 'Écrans', exact: true }).click();
      await row(page, id).getByTestId('edit').click();
      const dform = page.getByTestId('display-form');
      await dform.locator('input[name=name]').fill('Écran pub');
      await dform.locator('select[name=playlist_id]').selectOption({ label: 'Matin' });
      await dform.getByTestId('form-submit').click();
      await expect(dform).toBeHidden();
      const changed = await tv.until((l) => l.playlist?.name === 'Matin');
      const items = changed.playlist!.items;
      expect(items[0]).toMatchObject({ weight: 3, schedule: { days_of_week: [1, 2, 3, 4, 5], start_time: '08:00', end_time: '12:00' } });

      // Changing the playlist reaches the TV again.
      await page.getByRole('link', { name: 'Listes de lecture' }).click();
      await playlist_row(page, 'Matin').getByTestId('edit').click();
      await form.getByTestId('playlist-item').locator('input[name=weight]').fill('5');
      await form.getByTestId('form-submit').click();
      await expect(form).toBeHidden();
      await tv.until((l) => l.playlist?.items[0]?.weight === 5);
    } finally {
      tv.close();
    }
  });

  test('a used ad and an assigned playlist cannot be deleted; the reason is shown', async ({ page }) => {
    await login_as(page, 'manager', 'ads?branch=br_central');
    const blue = page.locator('[data-testid=ad]', { hasText: 'Placeholder bleu' });
    await expect(blue.getByTestId('ad-used')).toContainText('Par défaut');
    await blue.getByTestId('ad-delete').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Supprimer' }).click();
    await expect(page.getByRole('dialog').getByRole('alert')).toHaveText('Cette publicité est utilisée par des listes de lecture : Par défaut.');
    await page.keyboard.press('Escape');
    await expect(blue).toBeVisible();

    await page.goto('playlists?branch=br_central');
    await playlist_row(page, 'Par défaut').getByTestId('delete').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Supprimer' }).click();
    const alert = page.getByRole('dialog').getByRole('alert');
    await expect(alert).toContainText('Cette liste de lecture est affectée à des écrans');
    await expect(alert).toContainText('Écran hall');
    await expect(alert).toContainText('Écran étage 1');
    await page.keyboard.press('Escape');
    await expect(playlist_row(page, 'Par défaut')).toBeVisible();
  });

  test('a "calls only" layout for one TV leaves the others on the branch layout', async ({ page }) => {
    const hall = await open_live('display', 'br_central', { display_key: 'dev-display-hall' });
    const other = await open_live('display', 'br_central', { display_key: 'tv-us08-other' });
    try {
      await login_as(page, 'manager', 'displays?branch=br_central');
      const branch_layout = ((await (await api_of(page).get('/settings?scope=branch&scope_id=br_central')).json()) as { effective: Record<string, unknown> }).effective['display.layout'];
      expect(branch_layout).not.toBe('callsOnly');
      const r = row(page, 'dsp_hall');
      await expect(r.getByTestId('display-same')).toBeVisible();

      await r.getByTestId('edit').click();
      const form = page.getByTestId('display-form');
      const layout = form.locator('[data-override="display.layout"]');
      await expect(layout.getByTestId('override-source')).toHaveText('Comme l’agence');
      await layout.locator('select[name="display.layout"]').selectOption('callsOnly');
      await expect(layout.getByTestId('override-source')).toHaveText('Propre à cet écran');
      await form.getByTestId('form-submit').click();
      await expect(form).toBeHidden();
      await expect(r.getByTestId('display-own')).toHaveText('1 réglage propre');

      // Only that TV reads "calls only".
      await hall.until((l) => l.settings['display.layout'] === 'callsOnly');
      expect((await other.live()).settings['display.layout']).toBe(branch_layout);
      const all = await displays(page);
      expect(all.find((d) => d.id === 'dsp_hall')!.layout_overrides).toEqual({ 'display.layout': 'callsOnly' });
      expect(all.find((d) => d.key === 'tv-us08-other')!.layout_overrides).toEqual({});

      // Back to the branch value: the override goes away.
      await r.getByTestId('edit').click();
      await layout.getByTestId('use-branch').click();
      await expect(layout.getByTestId('override-source')).toHaveText('Comme l’agence');
      await form.getByTestId('form-submit').click();
      await expect(form).toBeHidden();
      await expect(r.getByTestId('display-same')).toBeVisible();
      expect((await displays(page)).find((d) => d.id === 'dsp_hall')!.layout_overrides).toEqual({});
    } finally {
      hall.close();
      other.close();
    }
  });
});
