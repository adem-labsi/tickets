import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../src/lib/api/errors';
import { forgetCatalog, TextsForm, type TextsApi } from '../../src/lib/texts/form.svelte';

const CATALOG = [
  { key: 'tv.nowServing', audience: ['display'], maxLength: 32, default: { fr: 'Appel en cours', en: 'Now calling', ar: 'النداء الحالي' } },
  { key: 'kiosk.peopleWaiting', audience: ['kiosk'], maxLength: 32, default: { fr: '{count} en attente', en: '{count} waiting', ar: '{count} في الانتظار' } },
] as never[];

type Level = Record<string, Record<string, string>>;

function fakeApi(initial: Record<string, Level> = {}) {
  const db: Record<string, Level> = { 'global|': {}, ...initial };
  const at = (scope: string, id: string | null) => (db[`${scope}|${id ?? ''}`] ??= {});
  const read = (scope: string, id: string | null) =>
    Object.entries(at(scope, id)).map(([key, value]) => ({ key, scope, scopeId: id, value, updatedAt: '', updatedBy: null }));
  const api = {
    catalog: vi.fn(async () => CATALOG),
    read: vi.fn(async (scope: string, id: string | null) => read(scope, id)),
    patch: vi.fn(async (scope: string, id: string | null, values: Record<string, Record<string, string> | null>) => {
      for (const [k, v] of Object.entries(values)) {
        if (v === null) delete at(scope, id)[k];
        else at(scope, id)[k] = v;
      }
      return read(scope, id);
    }),
  };
  return { api: api as unknown as TextsApi & typeof api, at };
}

const row = (f: TextsForm, key: string) => f.rows.find((r) => r.key === key)!;

beforeEach(() => forgetCatalog());

describe('TextsForm', () => {
  it('reads the catalog once and the bank and branch overrides', async () => {
    const { api } = fakeApi({ 'global|': { 'tv.nowServing': { fr: 'À vous' } }, 'branch|br_central': { 'tv.nowServing': { ar: 'دورك' } } });
    const f = new TextsForm(api);
    await f.load('global', 'br_central');
    expect(api.read.mock.calls).toEqual([['global', null]]);
    await f.load('branch', 'br_central');
    expect(api.catalog).toHaveBeenCalledTimes(1);
    expect(row(f, 'tv.nowServing').stored).toEqual({ global: { fr: 'À vous' }, branch: { ar: 'دورك' } });
  });

  it('refuses to save while a value is wrong, then saves every edit in one PATCH', async () => {
    const { api, at } = fakeApi();
    const f = new TextsForm(api);
    await f.load('branch', 'br_central');
    f.set(row(f, 'kiosk.peopleWaiting'), 'fr', 'personnes');
    expect(f.errors['kiosk.peopleWaiting.fr']).toMatchObject({ key: 'issue.placeholders_mismatch' });
    expect(await f.save()).toBe('invalid');
    expect(api.patch).not.toHaveBeenCalled();
    f.set(row(f, 'kiosk.peopleWaiting'), 'fr', '{count} personnes');
    f.set(row(f, 'tv.nowServing'), 'ar', 'دورك');
    expect(f.invalid).toBe(false);
    expect(await f.save()).toBe('saved');
    expect(api.patch).toHaveBeenCalledWith('branch', 'br_central', { 'kiosk.peopleWaiting': { fr: '{count} personnes' }, 'tv.nowServing': { ar: 'دورك' } });
    expect(at('branch', 'br_central')['tv.nowServing']).toEqual({ ar: 'دورك' });
    expect(f.dirty).toBe(false);
    expect(row(f, 'tv.nowServing').stored.branch).toEqual({ ar: 'دورك' });
  });

  it('keeps edits and shows the server issues by path', async () => {
    const { api } = fakeApi();
    api.patch.mockRejectedValueOnce(
      new ApiError(400, 'validation_failed', 'bad', [{ path: 'tv.nowServing.fr', code: 'too_long', message: '', params: { maxLength: 32 } }]),
    );
    const f = new TextsForm(api);
    await f.load('global', null);
    f.set(row(f, 'tv.nowServing'), 'fr', 'À vous');
    expect(await f.save()).toBe('invalid');
    expect(f.errors['tv.nowServing.fr']).toMatchObject({ key: 'issue.too_long' });
    expect(f.edits).toEqual({ 'tv.nowServing': { fr: 'À vous' } });
    // Editing that text again drops the server's message.
    f.set(row(f, 'tv.nowServing'), 'fr', 'À vous !');
    expect(f.errors['tv.nowServing.fr']).toBeUndefined();
  });

  it('re-reads on texts.changed; an edited text becomes a conflict', async () => {
    const { api, at } = fakeApi();
    const f = new TextsForm(api);
    await f.load('global', null);
    f.set(row(f, 'tv.nowServing'), 'fr', 'Mine');
    at('global', null)['tv.nowServing'] = { fr: 'Theirs' };
    at('global', null)['kiosk.peopleWaiting'] = { en: '{count} in line' };
    await f.changed(['tv.nowServing', 'kiosk.peopleWaiting']);
    expect(f.conflicts).toEqual(['tv.nowServing']);
    expect(row(f, 'kiosk.peopleWaiting').stored.global).toEqual({ en: '{count} in line' });
    expect(f.edits['tv.nowServing']).toEqual({ fr: 'Mine' });
    f.takeTheirs('tv.nowServing');
    expect(f.conflicts).toEqual([]);
    expect(f.dirty).toBe(false);
  });
});
