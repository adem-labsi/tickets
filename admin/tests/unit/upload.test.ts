import { describe, expect, it } from 'vitest';
import {
  acceptFor, acceptOf, AD_TYPES, MAX_AD_BYTES, MAX_ASSET_BYTES, newAdUpload, newUpload, precheckAd, precheckAsset, sniffType, uploadAd, uploadAsset, type Sender, type SendRequest,
} from '../../src/lib/api/upload';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
const TTF = new Uint8Array([0x00, 0x01, 0x00, 0x00, 0, 0]);
const OTF = new TextEncoder().encode('OTTO\0\0');
const ZIP = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0]);
// MP4: box size, then `ftyp`.
const MP4 = new Uint8Array([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
const SVG = new TextEncoder().encode('\n<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>');

const file = (bytes: Uint8Array, name = 'f.bin') => new File([bytes as BlobPart], name);

describe('sniffType', () => {
  it('reads the type from the content', () => {
    expect(sniffType(PNG)).toBe('image/png');
    expect(sniffType(JPEG)).toBe('image/jpeg');
    expect(sniffType(TTF)).toBe('font/ttf');
    expect(sniffType(new TextEncoder().encode('true'))).toBe('font/ttf');
    expect(sniffType(OTF)).toBe('font/otf');
    expect(sniffType(ZIP)).toBe('application/zip');
    expect(sniffType(SVG)).toBe('image/svg+xml');
    expect(sniffType(MP4)).toBe('video/mp4');
    expect(sniffType(new TextEncoder().encode('<html></html>'))).toBeNull();
    expect(sniffType(new Uint8Array())).toBeNull();
  });
});

describe('precheckAsset', () => {
  it('accepts the types of each kind', async () => {
    expect(await precheckAsset(file(PNG), 'logo')).toBeNull();
    expect(await precheckAsset(file(SVG), 'icon')).toBeNull();
    expect(await precheckAsset(file(JPEG), 'background')).toBeNull();
    expect(await precheckAsset(file(OTF), 'font')).toBeNull();
    expect(await precheckAsset(file(ZIP), 'voicePack', 'ar')).toBeNull();
  });

  it('refuses a font as a logo and says what is allowed, whatever the file name', async () => {
    expect(await precheckAsset(file(TTF, 'logo.png'), 'logo')).toEqual({ key: 'upload.wrongType', params: { allowed: 'PNG, SVG' } });
    expect(await precheckAsset(file(SVG), 'ticketLogo')).toEqual({ key: 'upload.wrongType', params: { allowed: 'PNG' } });
  });

  it('refuses files over 20 MB and empty files before reading them', async () => {
    const big = { size: MAX_ASSET_BYTES + 1 } as Blob;
    expect(await precheckAsset(big, 'logo')).toEqual({ key: 'upload.tooLarge', params: { max: '20 MB' } });
    expect(await precheckAsset(file(new Uint8Array()), 'logo')).toEqual({ key: 'upload.empty' });
  });

  it('needs a language for a voice pack', async () => {
    expect(await precheckAsset(file(ZIP), 'voicePack')).toEqual({ key: 'upload.languageRequired' });
  });

  it('gives the file input an accept list', () => {
    expect(acceptFor('font')).toBe('.ttf,font/ttf,.otf,font/otf');
  });
});

/** A sender the test drives by hand. */
function fakeSender() {
  const calls: { req: SendRequest; resolve: (r: { status: number; body: unknown }) => void; reject: (e: unknown) => void; aborted: boolean }[] = [];
  const sender: Sender = (req) => {
    let resolve!: (r: { status: number; body: unknown }) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<{ status: number; body: unknown }>((a, b) => ((resolve = a), (reject = b)));
    const call = { req, resolve, reject, aborted: false };
    calls.push(call);
    return {
      promise,
      abort: () => {
        call.aborted = true;
        reject(new DOMException('cancelled', 'AbortError'));
      },
    };
  };
  return { sender, calls };
}

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 50 && !cond(); i++) await new Promise((r) => setTimeout(r, 1));
};

describe('uploadAsset', () => {
  it('sends kind, name, language and file, reports progress, and gives the asset', async () => {
    const { sender, calls } = fakeSender();
    const u = newUpload(new File([ZIP as BlobPart], 'pack-ar.zip'), 'voicePack', 'ar');
    const { done } = uploadAsset(u, sender);
    await until(() => calls.length > 0);
    expect(u.state).toBe('sending');
    const body = calls[0]!.req.body;
    expect(calls[0]!.req.url).toBe('/api/v1/assets');
    expect(body.get('kind')).toBe('voicePack');
    expect(body.get('language')).toBe('ar');
    expect(body.get('name')).toBe('pack-ar.zip');
    expect((body.get('file') as File).name).toBe('pack-ar.zip');
    calls[0]!.req.onProgress(25, 100);
    expect(u.progress).toBe(0.25);
    calls[0]!.req.onProgress(10, 0); // unknown total: progress unchanged
    expect(u.progress).toBe(0.25);
    const asset = { id: 'ast_1', kind: 'voicePack' };
    calls[0]!.resolve({ status: 201, body: asset });
    expect(await done).toEqual(asset);
    expect(u).toMatchObject({ state: 'done', progress: 1, asset });
  });

  it('never sends a refused file', async () => {
    const { sender, calls } = fakeSender();
    const u = newUpload(file(TTF), 'logo');
    expect(await uploadAsset(u, sender).done).toBeNull();
    expect(calls).toHaveLength(0);
    expect(u).toMatchObject({ state: 'failed', error: { key: 'upload.wrongType' } });
  });

  it('drops the language of kinds that have none', () => {
    expect(newUpload(file(PNG), 'logo', 'fr').language).toBeNull();
  });

  it('cancels: the request is aborted and nothing is kept', async () => {
    const { sender, calls } = fakeSender();
    const u = newUpload(file(PNG), 'logo');
    const up = uploadAsset(u, sender);
    await until(() => calls.length > 0);
    up.cancel();
    expect(await up.done).toBeNull();
    expect(calls[0]!.aborted).toBe(true);
    expect(u.state).toBe('cancelled');
  });

  it('cancels before sending while the file is checked', async () => {
    const { sender, calls } = fakeSender();
    const u = newUpload(file(PNG), 'logo');
    const up = uploadAsset(u, sender);
    up.cancel();
    expect(await up.done).toBeNull();
    expect(calls).toHaveLength(0);
    expect(u.state).toBe('cancelled');
  });

  it('turns server refusals into messages', async () => {
    for (const [status, body, key] of [
      [415, { error: { code: 'unsupported_media', message: 'x' } }, 'error.unsupported_media'],
      [413, { error: { code: 'too_large', message: 'x' } }, 'error.too_large'],
      [403, { error: { code: 'forbidden', message: 'x' } }, 'error.forbidden'],
      [400, { error: { code: 'validation_failed', message: 'x', details: [{ path: 'file', code: 'voice_clip_missing', message: 'x', params: { clip: 'a.wav' } }] } }, 'issue.voice_clip_missing'],
      [502, undefined, 'error.unreachable'],
    ] as const) {
      const { sender, calls } = fakeSender();
      const u = newUpload(file(PNG), 'logo');
      const { done } = uploadAsset(u, sender);
      await until(() => calls.length > 0);
      calls[0]!.resolve({ status, body });
      expect(await done).toBeNull();
      expect(u.state).toBe('failed');
      expect(u.error?.key).toBe(key);
    }
  });

  it('keeps every invalid field of a refused voice pack (US9 AS1)', async () => {
    const { sender, calls } = fakeSender();
    const u = newUpload(new File([ZIP as BlobPart], 'pack.zip'), 'voicePack', 'fr');
    expect(u.issues).toEqual([]);
    const { done } = uploadAsset(u, sender);
    await until(() => calls.length > 0);
    const details = ['guichet.wav', '45.wav'].map((clip) => ({ path: clip, code: 'voice_clip_missing', message: 'x', params: { clip } }));
    calls[0]!.resolve({ status: 400, body: { error: { code: 'validation_failed', message: 'x', details } } });
    expect(await done).toBeNull();
    const isolated = (clip: string) => ({ key: 'issue.voice_clip_missing', params: { clip: `\u2068${clip}\u2069` } });
    expect(u.error).toEqual(isolated('guichet.wav'));
    expect(u.issues).toEqual([isolated('guichet.wav'), isolated('45.wav')]);
  });

  it('says the server is unreachable on a network error', async () => {
    const { sender, calls } = fakeSender();
    const u = newUpload(file(PNG), 'logo');
    const { done } = uploadAsset(u, sender);
    await until(() => calls.length > 0);
    calls[0]!.reject(new TypeError('network'));
    expect(await done).toBeNull();
    expect(u.error).toEqual({ key: 'error.unreachable' });
  });
});

describe('ads (US8)', () => {
  it('accepts PNG, JPEG and MP4 up to 500 MB', async () => {
    for (const bytes of [PNG, JPEG, MP4]) expect(await precheckAd(file(bytes))).toBeNull();
    expect(await precheckAd(file(SVG, 'ad.png'))).toEqual({ key: 'upload.wrongType', params: { allowed: 'PNG, JPG, MP4' } });
    const big = { size: MAX_AD_BYTES + 1, slice: () => { throw new Error('read'); } } as unknown as Blob;
    expect(await precheckAd(big)).toEqual({ key: 'upload.tooLarge', params: { max: '500 MB' } });
    expect(await precheckAd(file(new Uint8Array()))).toEqual({ key: 'upload.empty' });
    expect(acceptOf(AD_TYPES)).toBe('.png,image/png,.jpg,.jpeg,image/jpeg,.mp4,video/mp4');
  });

  it('sends branch, title, duration and file, and gives the ad', async () => {
    const { sender, calls } = fakeSender();
    const u = newAdUpload(new File([MP4 as BlobPart], 'promo été.mp4'), 'br_central', 15);
    const { done } = uploadAd(u, sender);
    await until(() => calls.length > 0);
    const body = calls[0]!.req.body;
    expect(calls[0]!.req.url).toBe('/api/v1/ads');
    expect(body.get('branchId')).toBe('br_central');
    expect(body.get('title')).toBe('promo été');
    expect(body.get('durationSec')).toBe('15');
    expect((body.get('file') as File).name).toBe('promo été.mp4');
    const ad = { id: 'ad_1', kind: 'video' };
    calls[0]!.resolve({ status: 201, body: ad });
    expect(await done).toEqual(ad);
    expect(u).toMatchObject({ state: 'done', progress: 1, ad });
  });

  it('an image has no duration; cancel aborts', async () => {
    const { sender, calls } = fakeSender();
    const u = newAdUpload(new File([PNG as BlobPart], 'a.png'), 'br_central');
    const { done, cancel } = uploadAd(u, sender);
    await until(() => calls.length > 0);
    expect(calls[0]!.req.body.has('durationSec')).toBe(false);
    cancel();
    expect(await done).toBeNull();
    expect(calls[0]!.aborted).toBe(true);
    expect(u.state).toBe('cancelled');
  });
});
