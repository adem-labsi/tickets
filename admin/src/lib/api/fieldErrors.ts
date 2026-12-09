// Server answers → form fields (FR-020, CR-1). `validation_failed` issues land on their
// `path`; conflicts that are about one field (a code or username already taken) land on that
// field; anything else is a message for the whole form.
import { ApiError, unreachableError } from './errors';
import { errorMessage, issueMessage, type Message } from '$lib/i18n/errors';

export interface FormErrors {
  fields: Record<string, Message>;
  /** Message for the form as a whole, when the error is not about one field. */
  form: Message | null;
}

/** Error code → the field it is about. Pages add their own (`duplicate_number` → `number`). */
export const FIELD_OF_CODE: Record<string, string> = {
  duplicate_code: 'code',
  duplicate_number: 'number',
  duplicate_username: 'username',
};

export function fieldErrors(e: unknown, fieldOf: Record<string, string> = FIELD_OF_CODE): FormErrors {
  const error = e instanceof ApiError ? e : unreachableError(e);
  const issues = error.issues;
  if (issues.length) {
    const fields: Record<string, Message> = {};
    for (const i of issues) fields[i.path || '_'] ??= issueMessage(i);
    const form = fields._ ? fields._ : null;
    delete fields._;
    return { fields, form: form ?? (Object.keys(fields).length ? null : errorMessage(error)) };
  }
  const field = fieldOf[error.code];
  if (field) return { fields: { [field]: errorMessage(error) }, form: null };
  return { fields: {}, form: errorMessage(error) };
}
