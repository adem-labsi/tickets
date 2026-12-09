// Client profile (US12, FR-037, data-model §13): the export's file name, and the import as a
// small state machine. An import is always previewed first (`POST ?dry_run=true`): the changes
// are grouped by kind and action, and nothing is applied until the admin confirms. A refused
// file lists every problem; a 403 means the file would change the bank's look (CR-6).
import type { schemas, validation_issue } from '$lib/api/types';
import { report_auth_error } from '$lib/api/client';
import { error_from_body, unreachable_error } from '$lib/api/errors';
import { sniff_type, xhr_sender, type sender, type sending } from '$lib/api/upload';
import { error_message, type message } from '$lib/i18n/errors';

export type profile_change = schemas['client_profile_change'];
export type profile_import_result = schemas['client_profile_import_result'];
export type change_type = profile_change['type'];
export type change_action = profile_change['action'];

/** Kinds in the order the preview shows them. */
export const CHANGE_TYPES: readonly change_type[] = ['setting', 'text', 'service', 'asset'];
/** Actions in the order the preview lists them within a kind. */
export const CHANGE_ACTIONS: readonly change_action[] = ['add', 'change', 'remove', 'reuse'];

/** Contract limit for `POST /client-profile/import`. */
export const MAX_PROFILE_BYTES = 200 * 1024 * 1024;

// ------------------------------------------------------------------ export

/** File name from a `Content-Disposition` header; `fallback` when it has none. */
export function file_name_from(header: string | null | undefined, fallback: string): string {
  if (!header) return fallback;
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(header);
  if (star) {
    try {
      return clean(decodeURIComponent(star[1]!.trim())) || fallback;
    } catch {
      /* fall through to the plain name */
    }
  }
  const plain = /filename\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]+))/.exec(header);
  const name = plain ? (plain[1]?.replace(/\\(.)/g, '$1') ?? plain[2]!.trim()) : '';
  return clean(name) || fallback;
}

/** Only the last path segment: a header never chooses a folder. */
const clean = (name: string): string => name.split(/[\\/]/).pop()!.trim();

/** Name used if the server sends none: `client-profile-YYYY-MM-DD.zip`, the server's pattern. */
export const default_export_name = (now: Date): string => `client-profile-${now.toISOString().slice(0, 10)}.zip`;

// ------------------------------------------------------------------ preview

export interface change_group {
  type: change_type;
  /** Sorted by action (add, change, remove, reuse), then by key. */
  changes: profile_change[];
  counts: Record<change_action, number>;
}

const zero = (): Record<change_action, number> => ({ add: 0, change: 0, remove: 0, reuse: 0 });

/** Changes grouped by kind (settings, texts, services, files); kinds without changes are left out. */
export function group_changes(changes: readonly profile_change[], compare: (a: string, b: string) => number = (a, b) => a.localeCompare(b)): change_group[] {
  const order = (a: change_action) => CHANGE_ACTIONS.indexOf(a);
  return CHANGE_TYPES.map((type) => {
    const of = changes.filter((c) => c.type === type).sort((a, b) => order(a.action) - order(b.action) || compare(a.key, b.key));
    const counts = zero();
    for (const c of of) counts[c.action]++;
    return { type, changes: of, counts };
  }).filter((g) => g.changes.length > 0);
}

/** Totals per action over every kind. */
export function count_actions(changes: readonly profile_change[]): Record<change_action, number> {
  const counts = zero();
  for (const c of changes) counts[c.action]++;
  return counts;
}

/** True when importing would change nothing: no change at all, or only files already present. */
export const nothing_to_change = (changes: readonly profile_change[]): boolean => changes.every((c) => c.action === 'reuse');

// ------------------------------------------------------------------ problems

/** Part of the profile a problem is in, from its path (`settings.<key>`, `assets.<id>`…). */
export type problem_part = 'file' | 'settings' | 'texts' | 'services' | 'assets';
export const PROBLEM_PARTS: readonly problem_part[] = ['file', 'settings', 'texts', 'services', 'assets'];

export interface problem {
  part: problem_part;
  /** Path inside the part (the setting key, service code, asset id…); empty for the file itself. */
  where: string;
  issue: validation_issue;
}

export function problem_of(issue: validation_issue): problem {
  const [head, ...rest] = issue.path.split('.');
  if (head === 'settings' || head === 'texts' || head === 'services' || head === 'assets') return { part: head, where: rest.join('.'), issue };
  // `file`, `profile.json` or anything else is about the file as a whole.
  return { part: 'file', where: issue.path === 'file' ? '' : issue.path, issue };
}

/** Every problem, by part (file first), in the server's order within a part. */
export function group_problems(issues: readonly validation_issue[]): { part: problem_part; problems: problem[] }[] {
  const all = issues.map(problem_of);
  return PROBLEM_PARTS.map((part) => ({ part, problems: all.filter((p) => p.part === part) })).filter((g) => g.problems.length > 0);
}

// ------------------------------------------------------------------ state machine

export type import_state = 'idle' | 'previewing' | 'ready' | 'applying' | 'done' | 'failed';

/** data-model §13 `profile_import`. */
export interface profile_import {
  file: File | null;
  state: import_state;
  /** Changes of the dry run (`ready`), then the applied ones (`done`). */
  preview: profile_change[] | null;
  /** Every problem of a refused file (400). */
  problems: validation_issue[] | null;
  /** Why it failed when that is not a list of problems (403, too large, unreachable…). */
  error: message | null;
  /** 0..1 while the file is being sent. */
  progress: number;
}

export type import_event =
  | { type: 'choose'; file: File }
  | { type: 'progress'; progress: number }
  | { type: 'previewed'; result: profile_import_result }
  | { type: 'confirm' }
  | { type: 'applied'; result: profile_import_result }
  | { type: 'failed'; error: message | null; problems?: validation_issue[] }
  | { type: 'reset' };

export const idle = (): profile_import => ({ file: null, state: 'idle', preview: null, problems: null, error: null, progress: 0 });

/** The next import state; an event that makes no sense in the current state changes nothing. */
export function next(s: profile_import, e: import_event): profile_import {
  switch (e.type) {
    case 'choose':
      // A new file starts over, unless the confirmed one is being applied.
      return s.state === 'applying' ? s : { ...idle(), file: e.file, state: 'previewing' };
    case 'progress':
      return s.state === 'previewing' || s.state === 'applying' ? { ...s, progress: Math.max(0, Math.min(1, e.progress)) } : s;
    case 'previewed':
      return s.state === 'previewing' ? { ...s, state: 'ready', preview: e.result.changes, progress: 1 } : s;
    case 'confirm':
      // Confirming a file that would change nothing has nothing to do.
      return s.state === 'ready' && s.preview && !nothing_to_change(s.preview) ? { ...s, state: 'applying', progress: 0 } : s;
    case 'applied':
      return s.state === 'applying' ? { ...s, state: 'done', preview: e.result.changes, progress: 1 } : s;
    case 'failed':
      return s.state === 'previewing' || s.state === 'applying'
        ? { ...s, state: 'failed', preview: null, problems: e.problems?.length ? e.problems : null, error: e.error, progress: 0 }
        : s;
    case 'reset':
      return s.state === 'applying' ? s : idle();
  }
}

/** The preview can be confirmed (some change, not sent yet). */
export const can_confirm = (s: profile_import): boolean => s.state === 'ready' && !!s.preview && !nothing_to_change(s.preview);

// ------------------------------------------------------------------ sending

/** Why this file cannot be a client profile, or null when it looks like one (a zip). */
export async function precheck_profile(file: Blob): Promise<message | null> {
  if (file.size > MAX_PROFILE_BYTES) return { key: 'upload.too_large', params: { max: '200 MB' } };
  if (file.size === 0) return { key: 'upload.empty' };
  const type = sniff_type(new Uint8Array(await file.slice(0, 1024).arrayBuffer()));
  return type === 'application/zip' ? null : { key: 'upload.wrong_type', params: { allowed: 'ZIP' } };
}

export type send_outcome =
  | { ok: true; result: profile_import_result }
  | { ok: false; error: message | null; problems: validation_issue[] };

/**
 * Send the profile to `POST /client-profile/import` (`dry_run` for the preview). A 403 is the
 * expected "only the vendor can change the look" answer, so it does not run the session's 403
 * hook (that would say "your role does not allow this" and reload the session); a 401 does.
 */
export function send_profile(file: File, dry_run: boolean, on_progress: (p: number) => void, sender: sender = xhr_sender): { done: Promise<send_outcome>; abort(): void } {
  const body = new FormData();
  body.append('file', file, file.name);
  let sending: sending;
  try {
    sending = sender({
      url: `/client-profile/import${dry_run ? '?dry_run=true' : ''}`,
      body,
      on_progress: (loaded, total) => {
        if (total > 0) on_progress(Math.min(1, loaded / total));
      },
    });
  } catch {
    return { done: Promise.resolve({ ok: false, error: error_message(unreachable_error()), problems: [] }), abort: () => {} };
  }
  const done = sending.promise.then(
    ({ status, body: answer }): send_outcome => {
      if (status >= 200 && status < 300) return { ok: true, result: answer as profile_import_result };
      const has_body = !!answer && typeof answer === 'object' && 'error' in answer;
      const error = [502, 503, 504].includes(status) && !has_body ? unreachable_error() : error_from_body(status, answer);
      if (error.status === 403) return { ok: false, error: { key: 'profile.look_locked' }, problems: [] };
      report_auth_error(error);
      const problems = error.issues;
      return { ok: false, error: problems.length ? null : error_message(error), problems };
    },
    (e: unknown): send_outcome => {
      if (e instanceof DOMException && e.name === 'AbortError') return { ok: false, error: { key: 'profile.cancelled' }, problems: [] };
      return { ok: false, error: error_message(unreachable_error(e)), problems: [] };
    },
  );
  return { done, abort: () => sending.abort() };
}
