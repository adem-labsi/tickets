// Message → text in the interface language, for the setup pages.
import { api_error } from '$lib/api/errors';
import { error_message, type message } from '$lib/i18n/errors';
import { t } from '$lib/i18n/index.svelte';
import { error_at, type field_errors_t } from './validate';

export const say = (m: message | null | undefined): string => (m ? t(m.key, m.params) : '');

/** Text of the error at `path` (or under it), for a `Field`'s `error`. */
export const field_text = (errors: field_errors_t, path: string): string | undefined => {
  const m = error_at(errors, path);
  return m ? say(m) : undefined;
};

/** Text of any error, for toasts and confirmation dialogs. */
export const describe_error = (e: unknown): string => say(error_message(e instanceof api_error ? e : { status: 0, code: 'unreachable' }));
