import { describe, expect, it } from 'vitest';
import { api_error, error_from_body, error_from_response, unreachable_error } from '../../src/lib/api/errors';
import { call } from '../../src/lib/api/client';

describe('api_error parsing', () => {
  it('reads code, message and details', () => {
    const e = error_from_body(409, { error: { code: 'counter_open', message: 'close it first' } });
    expect(e).toBeInstanceOf(api_error);
    expect(e.status).toBe(409);
    expect(e.code).toBe('counter_open');
    expect(e.message).toBe('close it first');
  });

  it('gives validation issues (CR-1) and ignores malformed ones', () => {
    const e = error_from_body(400, {
      error: {
        code: 'validation_failed',
        message: 'bad',
        details: [{ path: 'code', code: 'invalid_format', params: { format: '^[A-Z]{1,2}$' }, message: 'x' }, 'old text detail'],
      },
    });
    expect(e.issues).toEqual([{ path: 'code', code: 'invalid_format', params: { format: '^[A-Z]{1,2}$' }, message: 'x' }]);
  });

  it('gives "in use" details (CR-2)', () => {
    const refs = [{ kind: 'setting', key: 'brand.logo', scope: 'global', scope_id: null }];
    expect(error_from_body(409, { error: { code: 'asset_in_use', message: '', details: refs } }).asset_references).toEqual(refs);
    expect(error_from_body(409, { error: { code: 'ad_in_use', message: '', details: { playlist_ids: ['pl_1'] } } }).playlist_ids).toEqual(['pl_1']);
    expect(error_from_body(409, { error: { code: 'playlist_in_use', message: '', details: { display_ids: ['d1'] } } }).display_ids).toEqual(['d1']);
    expect(error_from_body(409, { error: { code: 'counter_open', message: '' } }).issues).toEqual([]);
  });

  it('falls back to the HTTP status when the body is not a contract error', () => {
    expect(error_from_body(500, 'oops').code).toBe('http_500');
    expect(error_from_body(502, undefined).code).toBe('http_502');
  });

  it('reads a Response', async () => {
    const res = new Response(JSON.stringify({ error: { code: 'not_found', message: 'nope' } }), { status: 404 });
    expect((await error_from_response(res)).code).toBe('not_found');
    expect((await error_from_response(new Response('<html>', { status: 500 }))).code).toBe('http_500');
  });

  it('marks unreachable servers', () => {
    const e = unreachable_error(new TypeError('fetch failed'));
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
