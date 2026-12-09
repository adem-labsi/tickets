import { describe, expect, it } from 'vitest';
import { ApiError, errorFromBody, errorFromResponse, unreachableError } from '../../src/lib/api/errors';
import { call } from '../../src/lib/api/client';

describe('ApiError parsing', () => {
  it('reads code, message and details', () => {
    const e = errorFromBody(409, { error: { code: 'counter_open', message: 'close it first' } });
    expect(e).toBeInstanceOf(ApiError);
    expect(e.status).toBe(409);
    expect(e.code).toBe('counter_open');
    expect(e.message).toBe('close it first');
  });

  it('gives validation issues (CR-1) and ignores malformed ones', () => {
    const e = errorFromBody(400, {
      error: {
        code: 'validation_failed',
        message: 'bad',
        details: [{ path: 'code', code: 'invalid_format', params: { format: '^[A-Z]{1,2}$' }, message: 'x' }, 'old text detail'],
      },
    });
    expect(e.issues).toEqual([{ path: 'code', code: 'invalid_format', params: { format: '^[A-Z]{1,2}$' }, message: 'x' }]);
  });

  it('gives "in use" details (CR-2)', () => {
    const refs = [{ kind: 'setting', key: 'brand.logo', scope: 'global', scopeId: null }];
    expect(errorFromBody(409, { error: { code: 'asset_in_use', message: '', details: refs } }).assetReferences).toEqual(refs);
    expect(errorFromBody(409, { error: { code: 'ad_in_use', message: '', details: { playlistIds: ['pl_1'] } } }).playlistIds).toEqual(['pl_1']);
    expect(errorFromBody(409, { error: { code: 'playlist_in_use', message: '', details: { displayIds: ['d1'] } } }).displayIds).toEqual(['d1']);
    expect(errorFromBody(409, { error: { code: 'counter_open', message: '' } }).issues).toEqual([]);
  });

  it('falls back to the HTTP status when the body is not a contract error', () => {
    expect(errorFromBody(500, 'oops').code).toBe('http_500');
    expect(errorFromBody(502, undefined).code).toBe('http_502');
  });

  it('reads a Response', async () => {
    const res = new Response(JSON.stringify({ error: { code: 'not_found', message: 'nope' } }), { status: 404 });
    expect((await errorFromResponse(res)).code).toBe('not_found');
    expect((await errorFromResponse(new Response('<html>', { status: 500 }))).code).toBe('http_500');
  });

  it('marks unreachable servers', () => {
    const e = unreachableError(new TypeError('fetch failed'));
    expect(e.status).toBe(0);
    expect(e.code).toBe('unreachable');
  });
});

describe('call()', () => {
  const ok = (data: unknown) => Promise.resolve({ data, response: new Response(null, { status: 200 }) });
  const fail = (status: number, error: unknown) => Promise.resolve({ error, response: new Response(null, { status }) });

  it('returns the data', async () => {
    await expect(call(ok({ a: 1 }))).resolves.toEqual({ a: 1 });
  });

  it('turns a network failure into unreachable', async () => {
    await expect(call(Promise.reject(new TypeError('Failed to fetch')))).rejects.toMatchObject({ code: 'unreachable', status: 0 });
  });

  it('turns a bare 502 from the proxy into unreachable', async () => {
    await expect(call(fail(502, undefined))).rejects.toMatchObject({ code: 'unreachable' });
  });

  it('throws the contract error', async () => {
    await expect(call(fail(409, { error: { code: 'duplicate_code', message: '' } }))).rejects.toMatchObject({ code: 'duplicate_code', status: 409 });
  });
});
