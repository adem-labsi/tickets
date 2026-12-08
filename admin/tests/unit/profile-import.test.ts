// US12: client profile import state machine, preview grouping, problems by path, sending.
import { describe, expect, it } from 'vitest';
import type { SendRequest, Sender } from '../../src/lib/api/upload';
import {
  canConfirm,
  countActions,
  defaultExportName,
  fileNameFrom,
  groupChanges,
  groupProblems,
  idle,
  next,
  nothingToChange,
  precheckProfile,
  sendProfile,
  type ProfileChange,
  type ProfileImport,
} from '../../src/lib/profile/import';

const ZIP = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]);
const file = (bytes: Uint8Array<ArrayBuffer> = ZIP, name = 'client-profile-2026-12-08.zip') => new File([bytes], name, { type: 'application/zip' });

const changes: ProfileChange[] = [
  { type: 'asset', key: 'BDA logo', action: 'reuse' },
  { type: 'setting', key: 'theme.primary', action: 'change' },
  { type: 'text', key: 'tv.nowServing', action: 'add' },
  { type: 'setting', key: 'brand.name', action: 'add' },
  { type: 'setting', key: 'kiosk.template', action: 'remove' },
  { type: 'setting', key: 'brand.logo', action: 'add' },
  { type: 'service', key: 'CASH', action: 'change' },
  { type: 'asset', key: 'BDA background', action: 'add' },
];

describe('export file name', () => {
  it('reads the server name', () => {
    expect(fileNameFrom('attachment; filename="client-profile-2026-12-08.zip"', 'x.zip')).toBe('client-profile-2026-12-08.zip');
    expect(fileNameFrom('attachment; filename=client-profile-2026-12-08.zip', 'x.zip')).toBe('client-profile-2026-12-08.zip');
    expect(fileNameFrom(`attachment; filename="a.zip"; filename*=UTF-8''banque%20d%C3%A9mo.zip`, 'x.zip')).toBe('banque démo.zip');
  });

  it('never takes a folder from the header, and falls back without a name', () => {
    expect(fileNameFrom('attachment; filename="../../etc/profile.zip"', 'x.zip')).toBe('profile.zip');
    expect(fileNameFrom('attachment', 'x.zip')).toBe('x.zip');
    expect(fileNameFrom(null, 'x.zip')).toBe('x.zip');
    expect(fileNameFrom('attachment; filename=""', 'x.zip')).toBe('x.zip');
  });

  it('names the fallback with the date, like the server', () => {
    expect(defaultExportName(new Date('2026-12-08T10:00:00Z'))).toBe('client-profile-2026-12-08.zip');
  });
});

describe('preview', () => {
  it('groups by kind in a fixed order, then by action, then by key', () => {
    const groups = groupChanges(changes);
    expect(groups.map((g) => g.type)).toEqual(['setting', 'text', 'service', 'asset']);
    expect(groups[0]!.changes.map((c) => `${c.action} ${c.key}`)).toEqual(['add brand.logo', 'add brand.name', 'change theme.primary', 'remove kiosk.template']);
    expect(groups[0]!.counts).toEqual({ add: 2, change: 1, remove: 1, reuse: 0 });
    expect(groups[3]!.changes.map((c) => c.action)).toEqual(['add', 'reuse']);
  });

  it('leaves out kinds without changes', () => {
    expect(groupChanges([{ type: 'text', key: 'a', action: 'add' }]).map((g) => g.type)).toEqual(['text']);
    expect(groupChanges([])).toEqual([]);
  });

  it('counts every action', () => {
    expect(countActions(changes)).toEqual({ add: 4, change: 2, remove: 1, reuse: 1 });
  });

  it('nothing would change when there is no change or only files already there', () => {
    expect(nothingToChange([])).toBe(true);
    expect(nothingToChange([{ type: 'asset', key: 'logo', action: 'reuse' }])).toBe(true);
    expect(nothingToChange(changes)).toBe(false);
  });
});

describe('problems', () => {
  it('are grouped by part, the file first, the path kept', () => {
    const groups = groupProblems([
      { path: 'services.CASH.icon', code: 'asset_not_found', message: '' },
      { path: 'settings.theme.primary', code: 'invalid_format', message: '' },
      { path: 'assets.ast_1', code: 'checksum_mismatch', message: '' },
      { path: 'profile.json', code: 'profile_version', message: '' },
      { path: 'settings.kiosk.languages', code: 'too_short', message: '' },
    ]);
    expect(groups.map((g) => g.part)).toEqual(['file', 'settings', 'services', 'assets']);
    expect(groups[0]!.problems[0]!.where).toBe('profile.json');
    expect(groups[1]!.problems.map((p) => p.where)).toEqual(['theme.primary', 'kiosk.languages']);
    expect(groups[2]!.problems[0]!.where).toBe('CASH.icon');
  });

  it('a problem with the file itself has no path inside it', () => {
    expect(groupProblems([{ path: 'file', code: 'profile_unreadable', message: '' }])[0]).toMatchObject({ part: 'file', problems: [{ where: '' }] });
  });
});

describe('state machine', () => {
  const chosen = () => next(idle(), { type: 'choose', file: file() });
  const ready = (c = changes) => next(chosen(), { type: 'previewed', result: { dryRun: true, changes: c } });

  it('previews, waits for confirmation, then applies', () => {
    let s: ProfileImport = chosen();
    expect(s.state).toBe('previewing');
    s = next(s, { type: 'progress', progress: 0.5 });
    expect(s.progress).toBe(0.5);
    s = next(s, { type: 'previewed', result: { dryRun: true, changes } });
    expect(s).toMatchObject({ state: 'ready', preview: changes });
    expect(canConfirm(s)).toBe(true);
    s = next(s, { type: 'confirm' });
    expect(s.state).toBe('applying');
    s = next(s, { type: 'applied', result: { dryRun: false, changes } });
    expect(s).toMatchObject({ state: 'done', preview: changes });
  });

  it('cannot confirm a preview where nothing would change', () => {
    const s = ready([{ type: 'asset', key: 'logo', action: 'reuse' }]);
    expect(canConfirm(s)).toBe(false);
    expect(next(s, { type: 'confirm' })).toBe(s);
  });

  it('a refused file lists its problems and applies nothing', () => {
    const problems = [{ path: 'file', code: 'profile_unreadable' as const, message: '' }];
    const s = next(chosen(), { type: 'failed', error: null, problems });
    expect(s).toMatchObject({ state: 'failed', problems, preview: null, error: null });
    expect(canConfirm(s)).toBe(false);
  });

  it('a refusal while applying drops the preview', () => {
    const s = next(next(ready(), { type: 'confirm' }), { type: 'failed', error: { key: 'profile.lookLocked' } });
    expect(s).toMatchObject({ state: 'failed', preview: null, problems: null, error: { key: 'profile.lookLocked' } });
  });

  it('ignores events out of place', () => {
    const start = idle();
    expect(next(start, { type: 'confirm' })).toBe(start);
    expect(next(start, { type: 'previewed', result: { dryRun: true, changes } })).toBe(start);
    expect(next(start, { type: 'applied', result: { dryRun: false, changes } })).toBe(start);
    expect(next(start, { type: 'progress', progress: 1 })).toBe(start);
    const r = ready();
    expect(next(r, { type: 'applied', result: { dryRun: false, changes } })).toBe(r);
  });

  it('a new file starts over, but not while one is applied', () => {
    const other = file(ZIP, 'other.zip');
    expect(next(ready(), { type: 'choose', file: other })).toMatchObject({ state: 'previewing', file: other, preview: null });
    const applying = next(ready(), { type: 'confirm' });
    expect(next(applying, { type: 'choose', file: other })).toBe(applying);
    expect(next(applying, { type: 'reset' })).toBe(applying);
    expect(next(ready(), { type: 'reset' })).toEqual(idle());
  });
});

describe('sending', () => {
  it('prechecks a zip', async () => {
    expect(await precheckProfile(file())).toBeNull();
    expect(await precheckProfile(file(new Uint8Array()))).toEqual({ key: 'upload.empty' });
    expect(await precheckProfile(file(new TextEncoder().encode('{"format":1}'), 'profile.json'))).toMatchObject({ key: 'upload.wrongType' });
  });

  const answering = (status: number, body: unknown, seen: SendRequest[] = []): Sender => (req) => {
    seen.push(req);
    req.onProgress(5, 10);
    return { promise: Promise.resolve({ status, body }), abort: () => {} };
  };

  it('asks for a dry run for the preview only', async () => {
    const seen: SendRequest[] = [];
    const progress: number[] = [];
    const r = await sendProfile(file(), true, (p) => progress.push(p), answering(200, { dryRun: true, changes }, seen)).done;
    expect(r).toEqual({ ok: true, result: { dryRun: true, changes } });
    expect(seen[0]!.url).toBe('/api/v1/client-profile/import?dryRun=true');
    expect(seen[0]!.body.get('file')).toBeInstanceOf(File);
    expect(progress).toEqual([0.5]);
    await sendProfile(file(), false, () => {}, answering(200, { dryRun: false, changes }, seen)).done;
    expect(seen[1]!.url).toBe('/api/v1/client-profile/import');
  });

  it('returns every problem of a 400', async () => {
    const details = [
      { path: 'assets.ast_1', code: 'checksum_mismatch', message: '' },
      { path: 'settings.theme.primary', code: 'invalid_format', message: '' },
    ];
    const r = await sendProfile(file(), true, () => {}, answering(400, { error: { code: 'validation_failed', message: 'x', details } })).done;
    expect(r).toEqual({ ok: false, error: null, problems: details });
  });

  it('a 403 says only the vendor can change the look', async () => {
    const r = await sendProfile(file(), true, () => {}, answering(403, { error: { code: 'forbidden', message: 'x' } })).done;
    expect(r).toEqual({ ok: false, error: { key: 'profile.lookLocked' }, problems: [] });
  });

  it('other errors get their message', async () => {
    expect(await sendProfile(file(), true, () => {}, answering(413, { error: { code: 'too_large', message: 'x' } })).done).toEqual({ ok: false, error: { key: 'error.too_large' }, problems: [] });
    expect(await sendProfile(file(), true, () => {}, answering(502, undefined)).done).toEqual({ ok: false, error: { key: 'error.unreachable' }, problems: [] });
  });

  it('a cancelled send says so', async () => {
    const aborting: Sender = () => ({ promise: Promise.reject(new DOMException('x', 'AbortError')), abort: () => {} });
    expect(await sendProfile(file(), true, () => {}, aborting).done).toEqual({ ok: false, error: { key: 'profile.cancelled' }, problems: [] });
  });
});
