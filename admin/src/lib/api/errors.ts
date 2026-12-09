// API errors (contract README §2.7): { error: { code, message, details? } }.
import type { asset_reference, validation_issue } from './types';

/** `status` 0 with `code: 'unreachable'` means the request never got an answer. */
export class api_error extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(status: number, code: string, message = code, details: unknown = undefined) {
    super(message);
    this.name = 'api_error';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  /** CR-1: every invalid field of a `validation_failed` answer. */
  get issues(): validation_issue[] {
    return this.code === 'validation_failed' && Array.isArray(this.details) ? this.details.filter(is_issue) : [];
  }

  /** CR-2: what still uses an asset (`asset_in_use`). */
  get asset_references(): asset_reference[] {
    return this.code === 'asset_in_use' && Array.isArray(this.details) ? (this.details as asset_reference[]) : [];
  }

  /** CR-2: playlists that use an ad (`ad_in_use`). */
  get playlist_ids(): number[] {
    return this.code === 'ad_in_use' ? id_list(this.details, 'playlist_ids') : [];
  }

  /** CR-2: displays that use a playlist (`playlist_in_use`). */
  get display_ids(): number[] {
    return this.code === 'playlist_in_use' ? id_list(this.details, 'display_ids') : [];
  }
}

function is_issue(x: unknown): x is validation_issue {
  return typeof x === 'object' && x !== null && typeof (x as validation_issue).path === 'string' && typeof (x as validation_issue).code === 'string';
}

function id_list(details: unknown, field: string): number[] {
  const list = typeof details === 'object' && details !== null ? (details as Record<string, unknown>)[field] : undefined;
  return Array.isArray(list) ? list.filter((x): x is number => typeof x === 'number' && Number.isInteger(x)) : [];
}

/** Error from an HTTP status and a parsed body (which may be anything, or nothing). */
export function error_from_body(status: number, body: unknown): api_error {
  const e = typeof body === 'object' && body !== null ? (body as { error?: unknown }).error : undefined;
  if (typeof e === 'object' && e !== null && typeof (e as { code?: unknown }).code === 'string') {
    const { code, message, details } = e as { code: string; message?: unknown; details?: unknown };
    return new api_error(status, code, typeof message === 'string' ? message : code, details);
  }
  return new api_error(status, `http_${status}`, `HTTP ${status}`);
}

/** Error from a `Response` whose body has not been read yet. */
export async function error_from_response(res: Response): Promise<api_error> {
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    body = undefined;
  }
  return error_from_body(res.status, body);
}

/** The server could not be reached (network down, server restarting). */
export function unreachable_error(cause?: unknown): api_error {
  const e = new api_error(0, 'unreachable', 'server unreachable');
  if (cause !== undefined) (e as { cause?: unknown }).cause = cause;
  return e;
}

export function is_abort(e: unknown): boolean {
  return e instanceof DOMException && e.name === 'AbortError';
}
