// FR-020, CR-1: server errors land on the field they are about.
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../src/lib/api/errors';
import { fieldErrors } from '../../src/lib/api/fieldErrors';

describe('fieldErrors', () => {
  it('maps validation issues to their paths, with translated issue codes', () => {
    const e = new ApiError(400, 'validation_failed', 'bad', [
      { path: 'code', code: 'invalid_format', params: { format: '^[A-Z]{1,2}$' }, message: 'x' },
      { path: 'name.fr', code: 'required', message: 'x' },
      { path: 'serviceIds.1', code: 'unknown_reference', params: { entity: 'service' }, message: 'x' },
    ]);
    const r = fieldErrors(e);
    expect(r.form).toBeNull();
    expect(r.fields).toEqual({
      code: { key: 'issue.invalid_format', params: { format: '^[A-Z]{1,2}$' } },
      'name.fr': { key: 'issue.required', params: {} },
      'serviceIds.1': { key: 'issue.unknown_reference', params: { entity: 'service' } },
    });
  });

  it('keeps the first issue of a path and puts path-less issues on the form', () => {
    const e = new ApiError(400, 'validation_failed', 'bad', [
      { path: 'weight', code: 'out_of_range', params: { min: 1, max: 10 }, message: 'x' },
      { path: 'weight', code: 'invalid_type', message: 'x' },
      { path: '', code: 'invalid_body', message: 'x' },
    ]);
    const r = fieldErrors(e);
    expect(r.fields).toEqual({ weight: { key: 'issue.out_of_range', params: { min: 1, max: 10 } } });
    expect(r.form).toEqual({ key: 'issue.invalid_body', params: {} });
  });

  it('puts duplicates on their field', () => {
    expect(fieldErrors(new ApiError(409, 'duplicate_code')).fields).toEqual({ code: { key: 'error.duplicate_code' } });
    expect(fieldErrors(new ApiError(409, 'duplicate_number')).fields).toEqual({ number: { key: 'error.duplicate_number' } });
    expect(fieldErrors(new ApiError(409, 'duplicate_username')).fields).toEqual({ username: { key: 'error.duplicate_username' } });
  });

  it('a page can name other fields', () => {
    expect(fieldErrors(new ApiError(409, 'duplicate_code'), { duplicate_code: 'branchCode' }).fields).toEqual({ branchCode: { key: 'error.duplicate_code' } });
  });

  it('other errors are about the whole form', () => {
    expect(fieldErrors(new ApiError(403, 'forbidden'))).toEqual({ fields: {}, form: { key: 'error.forbidden' } });
    expect(fieldErrors(new ApiError(409, 'counter_open')).form).toEqual({ key: 'error.counter_open' });
    expect(fieldErrors(new TypeError('fetch failed')).form).toEqual({ key: 'error.unreachable' });
  });
});
