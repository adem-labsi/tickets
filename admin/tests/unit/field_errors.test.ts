// FR-020, CR-1: server errors land on the field they are about.
import { describe, expect, it } from 'vitest';
import { api_error } from '../../src/lib/api/errors';
import { field_errors } from '../../src/lib/api/field_errors';

describe('field_errors', () => {
  it('maps validation issues to their paths, with translated issue codes', () => {
    const e = new api_error(400, 'validation_failed', 'bad', [
      { path: 'code', code: 'invalid_format', params: { format: '^[A-Z]{1,2}$' }, message: 'x' },
      { path: 'name.fr', code: 'required', message: 'x' },
      { path: 'service_ids.1', code: 'unknown_reference', params: { entity: 'service' }, message: 'x' },
    ]);
    const r = field_errors(e);
    expect(r.form).toBeNull();
    expect(r.fields).toEqual({
      code: { key: 'issue.invalid_format', params: { format: '^[A-Z]{1,2}$' } },
      'name.fr': { key: 'issue.required', params: {} },
      'service_ids.1': { key: 'issue.unknown_reference', params: { entity: 'service' } },
    });
  });

  it('keeps the first issue of a path and puts path-less issues on the form', () => {
    const e = new api_error(400, 'validation_failed', 'bad', [
      { path: 'weight', code: 'out_of_range', params: { min: 1, max: 10 }, message: 'x' },
      { path: 'weight', code: 'invalid_type', message: 'x' },
      { path: '', code: 'invalid_body', message: 'x' },
    ]);
    const r = field_errors(e);
    expect(r.fields).toEqual({ weight: { key: 'issue.out_of_range', params: { min: 1, max: 10 } } });
    expect(r.form).toEqual({ key: 'issue.invalid_body', params: {} });
  });

  it('puts duplicates on their field', () => {
    expect(field_errors(new api_error(409, 'duplicate_code')).fields).toEqual({ code: { key: 'error.duplicate_code' } });
    expect(field_errors(new api_error(409, 'duplicate_number')).fields).toEqual({ number: { key: 'error.duplicate_number' } });
    expect(field_errors(new api_error(409, 'duplicate_username')).fields).toEqual({ username: { key: 'error.duplicate_username' } });
  });

  it('a page can name other fields', () => {
    expect(field_errors(new api_error(409, 'duplicate_code'), { duplicate_code: 'branch_code' }).fields).toEqual({ branch_code: { key: 'error.duplicate_code' } });
  });

  it('other errors are about the whole form', () => {
    expect(field_errors(new api_error(403, 'forbidden'))).toEqual({ fields: {}, form: { key: 'error.forbidden' } });
    expect(field_errors(new api_error(409, 'counter_open')).form).toEqual({ key: 'error.counter_open' });
    expect(field_errors(new TypeError('fetch failed')).form).toEqual({ key: 'error.unreachable' });
  });
});
