// Typed REST client on the contract (FR-039, research R3). Every call goes through `call()`,
// which turns error answers into ApiError and lets the session react to 401 and 403. The
// Bearer token of the session is added to every request.
import createClient from 'openapi-fetch';
import type { paths } from './generated/openapi';
import { getToken } from '$lib/auth/token';
import { ApiError, errorFromBody, isAbort, unreachableError } from './errors';

/** The API is served at the root of the server, next to the dashboard at /admin/ (contracts/README.md §2). */
export const api = createClient<paths>({ baseUrl: '' });

api.use({
  onRequest({ request }) {
    const token = getToken();
    if (token) request.headers.set('authorization', `Bearer ${token}`);
    return request;
  },
});

export interface AuthHooks {
  /** The session is gone (401 `unauthorized`): go to sign-in, then come back. */
  onUnauthorized?: () => void;
  /** The role no longer allows this (403): tell the user, refresh the session. */
  onForbidden?: (error: ApiError) => void;
}

let hooks: AuthHooks = {};

export function setAuthHooks(h: AuthHooks): void {
  hooks = h;
}

export interface CallOptions {
  /** Do not run the 401/403 hooks (boot, sign-in, live-update checks handle the answer themselves). */
  quiet?: boolean;
}

type FetchResult<D> = { data?: D; error?: unknown; response: Response };

/** Await an `api.GET/POST/…` call: the data on success, an ApiError otherwise. */
export async function call<D>(request: Promise<FetchResult<D>>, opts: CallOptions = {}): Promise<D> {
  let result: FetchResult<D>;
  try {
    result = await request;
  } catch (e) {
    if (isAbort(e)) throw e;
    throw unreachableError(e);
  }
  const { response } = result;
  if (response.ok) return result.data as D;
  // A proxy without the server behind it answers 502/503/504 with no contract body.
  if ([502, 503, 504].includes(response.status) && !hasErrorBody(result.error)) throw unreachableError();
  const error = errorFromBody(response.status, result.error);
  if (!opts.quiet) reportAuthError(error);
  throw error;
}

/** Let the session react to a 401 or 403 answer (also used by uploads, which do not go through `call`). */
export function reportAuthError(error: ApiError): void {
  if (error.status === 401 && error.code === 'unauthorized') hooks.onUnauthorized?.();
  else if (error.status === 403) hooks.onForbidden?.(error);
}

function hasErrorBody(body: unknown): boolean {
  return typeof body === 'object' && body !== null && 'error' in body;
}
