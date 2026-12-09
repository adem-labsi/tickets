// API errors (contract README §2.7): { error: { code, message, details? } }.
import type { AssetReference, ValidationIssue } from './types';

/** `status` 0 with `code: 'unreachable'` means the request never got an answer. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(status: number, code: string, message = code, details: unknown = undefined) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  /** CR-1: every invalid field of a `validation_failed` answer. */
  get issues(): ValidationIssue[] {
    return this.code === 'validation_failed' && Array.isArray(this.details) ? this.details.filter(isIssue) : [];
  }

  /** CR-2: what still uses an asset (`asset_in_use`). */
  get assetReferences(): AssetReference[] {
    return this.code === 'asset_in_use' && Array.isArray(this.details) ? (this.details as AssetReference[]) : [];
  }

  /** CR-2: playlists that use an ad (`ad_in_use`). */
  get playlistIds(): string[] {
    return this.code === 'ad_in_use' ? idList(this.details, 'playlistIds') : [];
  }

  /** CR-2: displays that use a playlist (`playlist_in_use`). */
  get displayIds(): string[] {
    return this.code === 'playlist_in_use' ? idList(this.details, 'displayIds') : [];
  }
}

function isIssue(x: unknown): x is ValidationIssue {
  return typeof x === 'object' && x !== null && typeof (x as ValidationIssue).path === 'string' && typeof (x as ValidationIssue).code === 'string';
}

function idList(details: unknown, field: string): string[] {
  const list = typeof details === 'object' && details !== null ? (details as Record<string, unknown>)[field] : undefined;
  return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
}

/** Error from an HTTP status and a parsed body (which may be anything, or nothing). */
export function errorFromBody(status: number, body: unknown): ApiError {
  const e = typeof body === 'object' && body !== null ? (body as { error?: unknown }).error : undefined;
  if (typeof e === 'object' && e !== null && typeof (e as { code?: unknown }).code === 'string') {
    const { code, message, details } = e as { code: string; message?: unknown; details?: unknown };
    return new ApiError(status, code, typeof message === 'string' ? message : code, details);
  }
  return new ApiError(status, `http_${status}`, `HTTP ${status}`);
}

/** Error from a `Response` whose body has not been read yet. */
export async function errorFromResponse(res: Response): Promise<ApiError> {
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    body = undefined;
  }
  return errorFromBody(res.status, body);
}

/** The server could not be reached (network down, server restarting). */
export function unreachableError(cause?: unknown): ApiError {
  const e = new ApiError(0, 'unreachable', 'server unreachable');
  if (cause !== undefined) (e as { cause?: unknown }).cause = cause;
  return e;
}

export function isAbort(e: unknown): boolean {
  return e instanceof DOMException && e.name === 'AbortError';
}
