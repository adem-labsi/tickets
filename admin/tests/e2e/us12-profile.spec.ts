// US12 independent test: export a configured bank, reset the mock, import the file with the
// preview, confirm, and compare settings, texts, services and files with the originals (SC-004).
// Plus: a bank admin's import that changes the look is refused, the same file twice says
// "nothing would change", and a damaged file lists its problems and applies nothing.
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, loginAs, MOCK, openWs, PASSWORD, resetMock, test } from './fixtures';
import { zip } from './fixtures/voice-packs';

type Json = Record<string, unknown>;

/** Act through the API as a user, without touching the browser's session. */
async function as(username: string) {
  const res = await fetch(`${MOCK}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password: PASSWORD }),
  });
  expect(res.ok, `login ${username}`).toBeTruthy();
  const cookie = res.headers.get('set-cookie')!.split(';')[0]!;
  return async (path: string) => {
    const r = await fetch(`${MOCK}${path}`, { headers: { cookie } });
    expect(r.ok, `GET ${path}`).toBeTruthy();
    return r.json();
  };
}

/** What a profile carries, read through the API: bank-wide values, services by code, files by content. */
async function configuration() {
  const get = await as('super');
  const settings = Object.fromEntries((await get('/settings?scope=global')).values.map((v: Json) => [v.key, v.value]));
  const texts = Object.fromEntries((await get('/texts?scope=global')).values.map((v: Json) => [v.key, v.value]));
  const services = Object.fromEntries(
    (await get('/services')).items.map((s: Json) => [s.code, { name: s.name, active: s.active, sortOrder: s.sortOrder, color: s.color ?? null, icon: s.icon ?? null }]),
  );
  const assets = (await get('/assets')).items.map((a: Json) => `${a.kind}|${a.language ?? ''}|${a.name}|${a.sha256}`).sort();
  return { settings, texts, services, assets };
}

const brandName = async () => (await configuration()).settings['brand.name'];
const importBlock = (page: Page) => page.getByTestId('profile-import');

async function openProfile(page: Page, user: string): Promise<void> {
  await loginAs(page, user, 'profile');
  await expect(page.locator('h1')).toHaveText('Profil client');
}

async function choose(page: Page, file: { name: string; buffer: Buffer }): Promise<void> {
  await page.locator('input[name=profile-file]').setInputFiles({ name: file.name, mimeType: 'application/zip', buffer: file.buffer });
}

test.describe('US12 client profile', () => {
  test('export, reset, import with a preview, confirm: the bank is the same again', async ({ page }) => {
    // A bank prepared by the vendor.
    const loaded = await fetch(`${MOCK}/_mock/profile/bankA`, { method: 'POST' });
    expect(loaded.ok).toBeTruthy();
    const source = await configuration();
    expect(source.settings['brand.name']).toMatchObject({ fr: 'Banque Démo A' });

    // AS1: one file, named with the date.
    await openProfile(page, 'super');
    const downloading = page.waitForEvent('download');
    await page.getByTestId('profile-export').click();
    const download = await downloading;
    expect(download.suggestedFilename()).toMatch(/^client-profile-\d{4}-\d{2}-\d{2}\.zip$/);
    const file = { name: download.suggestedFilename(), buffer: await readFile((await download.path())!) };

    // A fresh installation.
    await resetMock();
    const fresh = await brandName();
    expect(fresh).not.toEqual(source.settings['brand.name']);

    // AS6: a bank admin may not change the look; nothing is applied.
    await openProfile(page, 'admin');
    await expect(page.getByTestId('profile-look-note')).toBeVisible();
    await choose(page, file);
    await expect(importBlock(page)).toHaveAttribute('data-state', 'failed');
    await expect(page.getByTestId('profile-error')).toContainText('seul le fournisseur peut l’importer');
    await expect(page.getByTestId('profile-error')).toContainText('Rien n’a été appliqué');
    await expect(page.getByTestId('profile-confirm')).toHaveCount(0);
    expect(await brandName()).toEqual(fresh);

    // AS2: the vendor sees the changes grouped by kind; nothing has changed yet.
    await openProfile(page, 'super');
    await expect(page.getByTestId('profile-look-note')).toHaveCount(0);
    await choose(page, file);
    await expect(importBlock(page)).toHaveAttribute('data-state', 'ready');
    const groups = page.getByTestId('profile-group');
    const kinds = await groups.evaluateAll((els) => els.map((e) => e.getAttribute('data-type')));
    expect(kinds).toEqual(['setting', 'text', 'service', 'asset'].filter((k) => kinds.includes(k)));
    expect(kinds).toEqual(expect.arrayContaining(['setting', 'asset']));
    await expect(page.locator('[data-testid=profile-group][data-type=setting] h3')).toContainText('Réglages');
    await expect(page.locator('[data-testid=profile-change][data-key="brand.name"]')).toHaveAttribute('data-action', /add|change/);
    await expect(page.locator('[data-testid=profile-change][data-key="theme.primary"]')).toContainText('theme.primary');
    await expect(page.locator('[data-testid=profile-group][data-type=asset] [data-action=add]')).toHaveCount(source.assets.length);
    await expect(page.getByTestId('profile-summary')).toBeVisible();
    expect(await brandName()).toEqual(fresh);

    // AS3: confirm applies it, and connected screens hear about it.
    const tv = await openWs('display', 'br_central', { displayKey: 'tv-us12-central' });
    try {
      await page.getByTestId('profile-confirm').click();
      await expect(importBlock(page)).toHaveAttribute('data-state', 'done');
      await expect(page.getByTestId('profile-done')).toBeVisible();
      await tv.waitFor('settings.changed', (m) => ((m.data as { keys?: string[] })?.keys ?? []).includes('brand.name'), 2000);
    } finally {
      tv.close();
    }

    // SC-004: field by field equal to the source.
    const after = await configuration();
    expect(after.settings).toEqual(source.settings);
    expect(after.texts).toEqual(source.texts);
    expect(after.services).toEqual(source.services);
    expect(after.assets).toEqual(source.assets);

    // AS5: the same file again changes nothing.
    await choose(page, file);
    await expect(importBlock(page)).toHaveAttribute('data-state', 'ready');
    await expect(page.getByTestId('profile-nothing')).toBeVisible();
    await expect(page.getByTestId('profile-confirm')).toHaveCount(0);
  });

  test('a damaged file lists its problems and applies nothing', async ({ page }) => {
    const before = await configuration();
    await openProfile(page, 'super');

    // AS4: not a readable archive.
    await choose(page, { name: 'damaged.zip', buffer: Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(64, 7)]) });
    await expect(importBlock(page)).toHaveAttribute('data-state', 'failed');
    await expect(page.locator('[data-testid=profile-problem][data-path=file]')).toContainText('Fichier de profil illisible');
    await expect(page.getByTestId('profile-error')).toContainText('Rien n’a été appliqué');

    // Not a zip at all: refused before it is sent.
    await choose(page, { name: 'profile.json', buffer: Buffer.from('{"format":1}') });
    await expect(importBlock(page)).toHaveAttribute('data-state', 'failed');
    await expect(page.getByTestId('profile-error')).toContainText('ZIP');

    expect(await configuration()).toEqual(before);
  });

  test('a file with wrong values lists every problem by place', async ({ page }) => {
    const before = await configuration();
    const profile = {
      format: 1,
      exportedAt: new Date().toISOString(),
      settings: { 'theme.primary': 'blue', 'no.such.setting': 1 },
      texts: { 'no.such.text': { fr: 'x' } },
      services: [],
      assets: [
        { id: 'ast_gone', kind: 'icon', name: 'gone.png', mimeType: 'image/png', sizeBytes: 3, sha256: '0'.repeat(64), language: null, url: '/api/v1/assets/ast_gone/file', createdAt: new Date().toISOString() },
      ],
    };
    await openProfile(page, 'super');
    await choose(page, { name: 'wrong.zip', buffer: zip([['profile.json', JSON.stringify(profile)]]) });
    await expect(importBlock(page)).toHaveAttribute('data-state', 'failed');
    const paths = await page.getByTestId('profile-problem').evaluateAll((els) => els.map((e) => e.getAttribute('data-path')));
    expect(paths).toEqual(expect.arrayContaining(['settings.theme.primary', 'settings.no.such.setting', 'texts.no.such.text', 'assets.ast_gone']));
    await expect(page.getByTestId('profile-error')).toContainText(`${paths.length} problèmes`);
    await expect(page.getByTestId('profile-error').locator('h3')).toHaveText(['Réglages', 'Textes', 'Fichiers']);
    expect(await configuration()).toEqual(before);
  });
});
