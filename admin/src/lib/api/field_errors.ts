// Server answers → form fields (FR-020, CR-1). `validation_failed` issues land on their
// `path`; conflicts that are about one field (a code or username already taken) land on that
// field; anything else is a message for the whole form.
import { api_error, unreachable_error } from './errors';
import { error_message, issue_message, type message } from '$lib/i18n/errors';

export interface form_errors {
  fields: Record<string, message>;
  /** Message for the form as a whole, when the error is not about one field. */
  form: message | null;
}

/** Error code → the field it is about. Pages add their own (`duplicate_number` → `number`). */
export const FIELD_OF_CODE: Record<string, string> = {
  duplicate_code: 'code',
  duplicate_number: 'number',
  duplicate_username: 'username',
};

export function field_errors(e: unknown, field_of: Record<string, string> = FIELD_OF_CODE): form_errors {
  const error = e instanceof api_error ? e : unreachable_error(e);
  const issues = error.issues;
  if (issues.length) {
    const fields: Record<string, message> = {};
    for (const i of issues) fields[i.path || '_'] ??= issue_message(i);
    const form = fields._ ? fields._ : null;
    delete fields._;
    return { fields, form: form ?? (Object.keys(fields).length ? null : error_message(error)) };
  }
  const field = field_of[error.code];
  if (field) return { fields: { [field]: error_message(error) }, form: null };
  return { fields: {}, form: error_message(error) };
}
