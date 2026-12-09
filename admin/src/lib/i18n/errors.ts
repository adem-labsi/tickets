// Error code → message (research R17, FR-006). Server errors and validation issues are
// translated by `code`; `message` is English for logs only and is never shown.
import type { api_error } from '$lib/api/errors';
import type { validation_issue } from '$lib/api/types';
import type { params } from './index.svelte';

/** Every error `code` of the contract with its own message. */
export const ERROR_CODES = [
  'invalid_credentials', 'unauthorized', 'forbidden', 'not_found', 'invalid_json', 'validation_failed',
  'transfer_disabled', 'ad_in_use', 'asset_in_use', 'playlist_in_use', 'branch_closed', 'branch_inactive',
  'cannot_delete_self', 'counter_open', 'counter_not_open', 'current_ticket_active', 'daily_limit_reached',
  'display_key_taken', 'display_offline', 'duplicate_code', 'duplicate_number', 'duplicate_username', 'no_current_ticket',
  'queue_empty', 'service_has_waiting_tickets', 'service_inactive', 'ticket_not_callable',
  'ticket_not_cancellable', 'too_large', 'too_many_attempts', 'unsupported_media', 'unreachable',
] as const;

/** Every `validation_issue_code` of the contract (CR-1). */
export const ISSUE_CODES = [
  'required', 'invalid_type', 'invalid_value', 'invalid_format', 'invalid_body', 'out_of_range', 'too_short',
  'too_long', 'not_in_options', 'duplicate_item', 'unknown_key', 'unknown_reference', 'immutable',
  'deprecated_key', 'scope_not_allowed', 'not_overridable', 'range_order', 'range_overlap', 'range_too_large',
  'placeholders_mismatch', 'language_not_allowed', 'unknown_variable', 'asset_not_found', 'asset_kind',
  'asset_language', 'duration_required', 'voice_pack_invalid', 'voice_pack_language', 'voice_clip_missing',
  'profile_unreadable', 'profile_version', 'file_missing', 'checksum_mismatch',
] as const;

export interface message {
  key: string;
  params?: params;
}

const known = new Set<string>(ERROR_CODES);
const known_issues = new Set<string>(ISSUE_CODES);

/** Each content language in its own name (as `lang.*` in every dictionary). */
const ENDONYMS: Record<string, string> = { fr: 'Français', en: 'English', ar: 'العربية' };

/** Lists become "a, b, c". */
function flatten(params: unknown): params {
  const out: params = {};
  if (typeof params !== 'object' || params === null) return out;
  for (const [k, v] of Object.entries(params)) {
    if (Array.isArray(v)) out[k] = v.map(String).join(', ');
    else if (typeof v === 'string' || typeof v === 'number') out[k] = v;
    else if (typeof v === 'boolean') out[k] = String(v);
  }
  return out;
}

/** Message for an error answer. `extra` fills the parameters the page knows (names of playlists…). */
export function error_message(error: Pick<api_error, 'status' | 'code'>, extra?: params): message {
  if (error.status === 429) return { key: 'error.too_many_attempts' };
  if (known.has(error.code)) return { key: `error.${error.code}`, params: extra };
  if (error.status >= 500) return { key: 'error.status.server' };
  if (error.status === 401) return { key: 'error.unauthorized' };
  if (error.status === 403) return { key: 'error.forbidden' };
  if ([400, 404, 409].includes(error.status)) return { key: `error.status.${error.status}` };
  if (error.status === 413) return { key: 'error.too_large' };
  if (error.status === 415) return { key: 'error.unsupported_media' };
  return { key: 'error.generic' };
}

/** Message for one invalid field (CR-1). Unknown codes say "invalid value". */
export function issue_message(issue: Pick<validation_issue, 'code' | 'params'>): message {
  const p = flatten(issue.params);
  switch (issue.code) {
    case 'out_of_range':
      if (p.min !== undefined && p.max !== undefined) return { key: 'issue.out_of_range', params: p };
      if (p.min !== undefined) return { key: 'issue.out_of_range_min', params: p };
      if (p.max !== undefined) return { key: 'issue.out_of_range_max', params: p };
      return { key: 'issue.invalid_value' };
    case 'too_short':
      return { key: 'issue.too_short', params: { ...p, min: p.minLength ?? p.minItems ?? '' } };
    case 'placeholders_mismatch':
      return p.expected ? { key: 'issue.placeholders_mismatch', params: p } : { key: 'issue.placeholders_none' };
    case 'asset_language':
    case 'voice_pack_language':
      // A language code ("ar") reads as the language's own name, the same in every UI language.
      return { key: `issue.${issue.code}`, params: { ...p, expected: ENDONYMS[p.expected as string] ?? p.expected ?? '' } };
    case 'voice_clip_missing':
      // A file name keeps its own direction inside Arabic text ("45.wav", not "wav.45").
      return { key: 'issue.voice_clip_missing', params: { ...p, clip: `\u2068${p.clip ?? ''}\u2069` } };
    case 'too_long':
      return { key: 'issue.too_long', params: { ...p, max: p.max_length ?? p.maxItems ?? '' } };
    default:
      return known_issues.has(issue.code) ? { key: `issue.${issue.code}`, params: p } : { key: 'issue.invalid_value' };
  }
}
