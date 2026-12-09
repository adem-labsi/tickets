import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api_error } from '../../src/lib/api/errors';
import { forget_catalog, texts_form, type texts_api } from '../../src/lib/texts/form.svelte';

const CATALOG = [
  { key: 'tv.now_serving', audience: ['display'], max_length: 32, default: { fr: 'Appel en cours', en: 'Now calling', ar: 'النداء الحالي' } },
  { key: 'kiosk.people_waiting', audience: ['kiosk'], max_length: 32, default: { fr: '{count} en attente', en: '{count} waiting', ar: '{count} في الانتظار' } },
] as never[];

type level = Record<string, Record<string, string>>;

function fake_api(initial: Record<string, level> = {}) {
  const db: Record<string, level> = { 'global|': {}, ...initial };
  const at = (scope: string, id: string | null) => (db[`${scope}|${id ?? ''}`] ??= {});
  const read = (scope: string, id: string | null) =>
    Object.entries(at(scope, id)).map(([key, value]) => ({ key, scope, scope_id: id, value, updated_at: '', updated_by: null }));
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
  return { api: api as unknown as texts_api & typeof api, at };
}

const row = (f: texts_form, key: string) => f.rows.find((r) => r.key === key)!;

beforeEach(() => forget_catalog());

describe('texts_form', () => {
  it('reads the catalog once and the bank and branch overrides', async () => {
    const { api } = fake_api({ 'global|': { 'tv.now_serving': { fr: 'À vous' } }, 'branch|br_central': { 'tv.now_serving': { ar: 'دورك' } } });
    const f = new texts_form(api);
    await f.load('global', 'br_central');
    expect(api.read.mock.calls).toEqual([['global', null]]);
    await f.load('branch', 'br_central');
    expect(api.catalog).toHaveBeenCalledTimes(1);
    expect(row(f, 'tv.now_serving').stored).toEqual({ global: { fr: 'À vous' }, branch: { ar: 'دورك' } });
  });

  it('refuses to save while a value is wrong, then saves every edit in one PATCH', async () => {
    const { api, at } = fake_api();
    const f = new texts_form(api);
    await f.load('branch', 'br_central');
    f.set(row(f, 'kiosk.people_waiting'), 'fr', 'personnes');
    expect(f.errors['kiosk.people_waiting.fr']).toMatchObject({ key: 'issue.placeholders_mismatch' });
    expect(await f.save()).toBe('invalid');
    expect(api.patch).not.toHaveBeenCalled();
    f.set(row(f, 'kiosk.people_waiting'), 'fr', '{count} personnes');
    f.set(row(f, 'tv.now_serving'), 'ar', 'دورك');
    expect(f.invalid).toBe(false);
    expect(await f.save()).toBe('saved');
    expect(api.patch).toHaveBeenCalledWith('branch', 'br_central', { 'kiosk.people_waiting': { fr: '{count} personnes' }, 'tv.now_serving': { ar: 'دورك' } });
    expect(at('branch', 'br_central')['tv.now_serving']).toEqual({ ar: 'دورك' });
    expect(f.dirty).toBe(false);
    expect(row(f, 'tv.now_serving').stored.branch).toEqual({ ar: 'دورك' });
  });

  it('keeps edits and shows the server issues by path', async () => {
    const { api } = fake_api();
    api.patch.mockRejectedValueOnce(
      new api_error(400, 'validation_failed', 'bad', [{ path: 'tv.now_serving.fr', code: 'too_long', message: '', params: { max_length: 32 } }]),
    );
    const f = new texts_form(api);
    await f.load('global', null);
    f.set(row(f, 'tv.now_serving'), 'fr', 'À vous');
    expect(await f.save()).toBe('invalid');
    expect(f.errors['tv.now_serving.fr']).toMatchObject({ key: 'issue.too_long' });
    expect(f.edits).toEqual({ 'tv.now_serving': { fr: 'À vous' } });
    // Editing that text again drops the server's message.
    f.set(row(f, 'tv.now_serving'), 'fr', 'À vous !');
    expect(f.errors['tv.now_serving.fr']).toBeUndefined();
  });

  it('re-reads on `texts`; an edited text becomes a conflict', async () => {
    const { api, at } = fake_api();
    const f = new texts_form(api);
    await f.load('global', null);
    f.set(row(f, 'tv.now_serving'), 'fr', 'Mine');
    at('global', null)['tv.now_serving'] = { fr: 'Theirs' };
    at('global', null)['kiosk.people_waiting'] = { en: '{count} in line' };
    await f.changed();
    expect(f.conflicts).toEqual(['tv.now_serving']);
    expect(row(f, 'kiosk.people_waiting').stored.global).toEqual({ en: '{count} in line' });
    expect(f.edits['tv.now_serving']).toEqual({ fr: 'Mine' });
    f.take_theirs('tv.now_serving');
    expect(f.conflicts).toEqual([]);
    expect(f.dirty).toBe(false);
  });
});
