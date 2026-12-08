// Message → text in the interface language, for the setup pages.
import { ApiError } from '$lib/api/errors';
import { errorMessage, type Message } from '$lib/i18n/errors';
import { t } from '$lib/i18n/index.svelte';
import { errorAt, type FieldErrors } from './validate';

export const say = (m: Message | null | undefined): string => (m ? t(m.key, m.params) : '');

/** Text of the error at `path` (or under it), for a `Field`'s `error`. */
export const fieldText = (errors: FieldErrors, path: string): string | undefined => {
  const m = errorAt(errors, path);
  return m ? say(m) : undefined;
};

/** Text of any error, for toasts and confirmation dialogs. */
export const describeError = (e: unknown): string => say(errorMessage(e instanceof ApiError ? e : { status: 0, code: 'unreachable' }));
