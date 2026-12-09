// Typed REST client on the contract (FR-039, research R3). Every call goes through `call()`,
// which turns error answers into api_error and lets the session react to 401 and 403. The
// Bearer token of the session is added to every request.
import createClient from 'openapi-fetch';
import type { paths } from './generated/openapi';
import { get_token } from '$lib/auth/token';
import { api_error, error_from_body, is_abort, unreachable_error } from './errors';

/** The API is served at the root of the server, next to the dashboard at /admin/ (contracts/README.md §2). */
export const api = createClient<paths>({ baseUrl: '' });

api.use({
  onRequest({ request }) {
    const token = get_token();
    if (token) request.headers.set('authorization', `Bearer ${token}`);
    return request;
  },
});

export interface auth_hooks {
  /** The session is gone (401 `unauthorized`): go to sign-in, then come back. */
  on_unauthorized?: () => void;
  /** The role no longer allows this (403): tell the user, refresh the session. */
  on_forbidden?: (error: api_error) => void;
}

let hooks: auth_hooks = {};

export function set_auth_hooks(h: auth_hooks): void {
  hooks = h;
}

export interface call_options {
  /** Do not run the 401/403 hooks (boot, sign-in, live-update checks handle the answer themselves). */
  quiet?: boolean;
}

type fetch_result<D> = { data?: D; error?: unknown; response: Response };

/** Await an `api.GET/POST/…` call: the data on success, an api_error otherwise. */
export async function call<D>(request: Promise<fetch_result<D>>, opts: call_options = {}): Promise<D> {
  let result: fetch_result<D>;
  try {
    result = await request;
  } catch (e) {
    if (is_abort(e)) throw e;
    throw unreachable_error(e);
  }
  const { response } = result;
  if (response.ok) return result.data as D;
  // A proxy without the server behind it answers 502/503/504 with no contract body.
  if ([502, 503, 504].includes(response.status) && !has_error_body(result.error)) throw unreachable_error();
  const error = error_from_body(response.status, result.error);
  if (!opts.quiet) report_auth_error(error);
  throw error;
}

/** Let the session react to a 401 or 403 answer (also used by uploads, which do not go through `call`). */
export function report_auth_error(error: api_error): void {
  if (error.status === 401 && error.code === 'unauthorized') hooks.on_unauthorized?.();
  else if (error.status === 403) hooks.on_forbidden?.(error);
}

function has_error_body(body: unknown): boolean {
  return typeof body === 'object' && body !== null && 'error' in body;
}
