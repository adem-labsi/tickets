// US9 independent test: as `admin`, upload an invalid and a valid French voice pack; the
// invalid one is refused with every missing recording named (AS1), a French pack is refused as
// Arabic (AS2), the valid pack's sample is built from its recordings (AS3, audio playback is
// stubbed: headless browsers have no sound), using it reaches a connected TV, and removing it
// brings back the TV's own voice (AS4).
import type { Page } from '@playwright/test';
import { expect, login_as, open_live, test, api_of } from './fixtures';
import { VOICE_PACKS } from './fixtures/voice-packs';

const section = (page: Page, lang: string) => page.locator(`[data-testid=voice-lang][data-lang=${lang}]`);

async function upload(page: Page, lang: string, name: string, buffer: Buffer): Promise<void> {
  await section(page, lang).locator('input[name=voice-file]').setInputFiles({ name, mimeType: 'application/zip', buffer });
}

async function global_voice(page: Page, lang: string): Promise<unknown> {
  const r = await api_of(page).get('/settings?scope=global');
  return ((await r.json()) as { effective: Record<string, unknown> }).effective[`announcement.voice_pack.${lang}`];
}

test.beforeEach(async ({ page }) => {
  // Each clip "plays" at once and ends; the page cannot tell. Sources are recorded.
  await page.addInitScript(() => {
    const w = window as unknown as { __played: string[] };
    w.__played = [];
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      w.__played.push(this.src);
      setTimeout(() => this.dispatchEvent(new Event('ended')), 10);
      return Promise.resolve();
    };
    HTMLMediaElement.prototype.pause = () => {};
  });
});

test.describe('US9 voice', () => {
  test('admin uploads, listens, uses and removes a French voice; a TV follows', async ({ page }) => {
    const tv = await open_live('display', 'br_central', { display_key: 'tv-us09-central' });
    try {
      await login_as(page, 'admin', 'voice?branch=br_central');
      await expect(page.locator('h1')).toHaveText('Voix');
      for (const lang of ['ar', 'fr', 'en']) await expect(section(page, lang).getByTestId('voice-active')).toContainText('Voix livrée avec la TV');

      // AS1: missing recordings are listed, each by name; nothing is added.
      const fr = section(page, 'fr');
      await upload(page, 'fr', 'voix-incomplete.zip', VOICE_PACKS.fr_missing_clips());
      const issues = fr.getByTestId('upload-issue');
      await expect(issues).toHaveCount(2);
      // Names are isolated (U+2068…U+2069) so they keep their direction in Arabic.
      await expect(issues).toHaveText(['Fichier son manquant : \u2068guichet.wav\u2069.', 'Fichier son manquant : \u206845.wav\u2069.']);
      await expect(fr.getByTestId('voice-pack')).toHaveCount(0);

      // AS2: a French pack is refused for Arabic.
      await upload(page, 'ar', 'voix-fr.zip', VOICE_PACKS.fr_as_ar());
      await expect(section(page, 'ar').getByTestId('upload-error')).toHaveText('Ce pack de voix n’est pas en العربية (voir la langue dans pack.json).');
      await expect(section(page, 'ar').getByTestId('voice-pack')).toHaveCount(0);

      // A valid French pack is added to the French list only.
      await upload(page, 'fr', 'voix-banque.zip', VOICE_PACKS.valid_fr());
      const pack = fr.locator('[data-testid=voice-pack]', { hasText: 'voix-banque.zip' });
      await expect(pack).toBeVisible();
      await expect(section(page, 'en').getByTestId('voice-pack')).toHaveCount(0);

      // AS3: the sample "Ticket A045, guichet 3" from the pack's own recordings.
      await pack.getByTestId('voice-play').click();
      const sample = pack.getByTestId('voice-sample');
      await expect(sample).toHaveAttribute('data-result', 'done');
      await expect(sample).toContainText('A045');
      await expect(sample.getByTestId('voice-clip')).toHaveText(['ticket.wav', 'A.wav', '45.wav', 'guichet.wav', '3.wav']);
      const played = await page.evaluate(() => (window as unknown as { __played: string[] }).__played);
      expect(played).toHaveLength(5);
      expect(played.every((src) => src.startsWith('blob:'))).toBe(true);
      expect(new Set(played).size).toBe(5);

      // Use it: the TV is told, and the page says it is in use.
      expect(await global_voice(page, 'fr')).toBeNull();
      await pack.getByTestId('voice-use').click();
      await tv.until((l) => typeof l.settings['announcement.voice_pack.fr'] === 'string', 2000);
      await expect(fr.getByTestId('voice-active')).toContainText('voix-banque.zip');
      await expect(pack.getByTestId('voice-in-use')).toBeVisible();
      await expect(pack.getByTestId('voice-use')).toHaveCount(0);
      const id = await global_voice(page, 'fr');
      expect(id).toEqual(expect.any(String));

      // A pack in use cannot be deleted from the library: it says where it is used.
      await page.goto('branding/library?branch=br_central');
      await expect(page.locator('[data-testid=asset]', { hasText: 'voix-banque.zip' }).getByTestId('asset-refs')).toContainText('Voix (français)');

      // AS4: remove → the setting is null again, the TV is told, the built-in voice applies.
      await page.goto('voice?branch=br_central');
      await section(page, 'fr').getByTestId('voice-remove').click();
      await tv.until((l) => l.settings['announcement.voice_pack.fr'] === null, 2000);
      await expect(section(page, 'fr').getByTestId('voice-active')).toContainText('Voix livrée avec la TV');
      expect(await global_voice(page, 'fr')).toBeNull();
      await expect(section(page, 'fr').locator('[data-testid=voice-pack]', { hasText: 'voix-banque.zip' }).getByTestId('voice-use')).toBeVisible();
    } finally {
      tv.close();
    }
  });

  test('stop ends the sample', async ({ page }) => {
    // Clips that never end, so the sample is still playing when it is stopped.
    await page.addInitScript(() => {
      HTMLMediaElement.prototype.play = () => Promise.resolve();
    });
    await login_as(page, 'admin', 'voice?branch=br_central');
    await upload(page, 'fr', 'voix-banque.zip', VOICE_PACKS.valid_fr());
    const pack = section(page, 'fr').locator('[data-testid=voice-pack]', { hasText: 'voix-banque.zip' });
    await pack.getByTestId('voice-play').click();
    await expect(pack.getByTestId('voice-sample')).toHaveAttribute('data-result', 'playing');
    await pack.getByTestId('voice-stop').click();
    await expect(pack.getByTestId('voice-sample')).toHaveAttribute('data-result', 'stopped');
    await expect(pack.getByTestId('voice-play')).toBeVisible();
  });
});
