// Client profile (US12, FR-037, data-model §13): the export's file name, and the import as a
// small state machine. An import is always previewed first (`POST ?dryRun=true`): the changes
// are grouped by kind and action, and nothing is applied until the admin confirms. A refused
// file lists every problem; a 403 means the file would change the bank's look (CR-6).
import type { Schemas, ValidationIssue } from '$lib/api/types';
import { API_BASE, reportAuthError } from '$lib/api/client';
import { errorFromBody, unreachableError } from '$lib/api/errors';
import { sniffType, xhrSender, type Sender, type Sending } from '$lib/api/upload';
import { errorMessage, type Message } from '$lib/i18n/errors';

export type ProfileChange = Schemas['ClientProfileChange'];
export type ProfileImportResult = Schemas['ClientProfileImportResult'];
export type ChangeType = ProfileChange['type'];
export type ChangeAction = ProfileChange['action'];

/** Kinds in the order the preview shows them. */
export const CHANGE_TYPES: readonly ChangeType[] = ['setting', 'text', 'service', 'asset'];
/** Actions in the order the preview lists them within a kind. */
export const CHANGE_ACTIONS: readonly ChangeAction[] = ['add', 'change', 'remove', 'reuse'];

/** Contract limit for `POST /client-profile/import`. */
export const MAX_PROFILE_BYTES = 200 * 1024 * 1024;

// ------------------------------------------------------------------ export

/** File name from a `Content-Disposition` header; `fallback` when it has none. */
export function fileNameFrom(header: string | null | undefined, fallback: string): string {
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
export const defaultExportName = (now: Date): string => `client-profile-${now.toISOString().slice(0, 10)}.zip`;

// ------------------------------------------------------------------ preview

export interface ChangeGroup {
  type: ChangeType;
  /** Sorted by action (add, change, remove, reuse), then by key. */
  changes: ProfileChange[];
  counts: Record<ChangeAction, number>;
}

const zero = (): Record<ChangeAction, number> => ({ add: 0, change: 0, remove: 0, reuse: 0 });

/** Changes grouped by kind (settings, texts, services, files); kinds without changes are left out. */
export function groupChanges(changes: readonly ProfileChange[], compare: (a: string, b: string) => number = (a, b) => a.localeCompare(b)): ChangeGroup[] {
  const order = (a: ChangeAction) => CHANGE_ACTIONS.indexOf(a);
  return CHANGE_TYPES.map((type) => {
    const of = changes.filter((c) => c.type === type).sort((a, b) => order(a.action) - order(b.action) || compare(a.key, b.key));
    const counts = zero();
    for (const c of of) counts[c.action]++;
    return { type, changes: of, counts };
  }).filter((g) => g.changes.length > 0);
}

/** Totals per action over every kind. */
export function countActions(changes: readonly ProfileChange[]): Record<ChangeAction, number> {
  const counts = zero();
  for (const c of changes) counts[c.action]++;
  return counts;
}

/** True when importing would change nothing: no change at all, or only files already present. */
export const nothingToChange = (changes: readonly ProfileChange[]): boolean => changes.every((c) => c.action === 'reuse');

// ------------------------------------------------------------------ problems

/** Part of the profile a problem is in, from its path (`settings.<key>`, `assets.<id>`…). */
export type ProblemPart = 'file' | 'settings' | 'texts' | 'services' | 'assets';
export const PROBLEM_PARTS: readonly ProblemPart[] = ['file', 'settings', 'texts', 'services', 'assets'];

export interface Problem {
  part: ProblemPart;
  /** Path inside the part (the setting key, service code, asset id…); empty for the file itself. */
  where: string;
  issue: ValidationIssue;
}

export function problemOf(issue: ValidationIssue): Problem {
  const [head, ...rest] = issue.path.split('.');
  if (head === 'settings' || head === 'texts' || head === 'services' || head === 'assets') return { part: head, where: rest.join('.'), issue };
  // `file`, `profile.json` or anything else is about the file as a whole.
  return { part: 'file', where: issue.path === 'file' ? '' : issue.path, issue };
}

/** Every problem, by part (file first), in the server's order within a part. */
export function groupProblems(issues: readonly ValidationIssue[]): { part: ProblemPart; problems: Problem[] }[] {
  const all = issues.map(problemOf);
  return PROBLEM_PARTS.map((part) => ({ part, problems: all.filter((p) => p.part === part) })).filter((g) => g.problems.length > 0);
}

// ------------------------------------------------------------------ state machine

export type ImportState = 'idle' | 'previewing' | 'ready' | 'applying' | 'done' | 'failed';

/** data-model §13 `ProfileImport`. */
export interface ProfileImport {
  file: File | null;
  state: ImportState;
  /** Changes of the dry run (`ready`), then the applied ones (`done`). */
  preview: ProfileChange[] | null;
  /** Every problem of a refused file (400). */
  problems: ValidationIssue[] | null;
  /** Why it failed when that is not a list of problems (403, too large, unreachable…). */
  error: Message | null;
  /** 0..1 while the file is being sent. */
  progress: number;
}

export type ImportEvent =
  | { type: 'choose'; file: File }
  | { type: 'progress'; progress: number }
  | { type: 'previewed'; result: ProfileImportResult }
  | { type: 'confirm' }
  | { type: 'applied'; result: ProfileImportResult }
  | { type: 'failed'; error: Message | null; problems?: ValidationIssue[] }
  | { type: 'reset' };

export const idle = (): ProfileImport => ({ file: null, state: 'idle', preview: null, problems: null, error: null, progress: 0 });

/** The next import state; an event that makes no sense in the current state changes nothing. */
export function next(s: ProfileImport, e: ImportEvent): ProfileImport {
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
      return s.state === 'ready' && s.preview && !nothingToChange(s.preview) ? { ...s, state: 'applying', progress: 0 } : s;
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
export const canConfirm = (s: ProfileImport): boolean => s.state === 'ready' && !!s.preview && !nothingToChange(s.preview);

// ------------------------------------------------------------------ sending

/** Why this file cannot be a client profile, or null when it looks like one (a zip). */
export async function precheckProfile(file: Blob): Promise<Message | null> {
  if (file.size > MAX_PROFILE_BYTES) return { key: 'upload.tooLarge', params: { max: '200 MB' } };
  if (file.size === 0) return { key: 'upload.empty' };
  const type = sniffType(new Uint8Array(await file.slice(0, 1024).arrayBuffer()));
  return type === 'application/zip' ? null : { key: 'upload.wrongType', params: { allowed: 'ZIP' } };
}

export type SendOutcome =
  | { ok: true; result: ProfileImportResult }
  | { ok: false; error: Message | null; problems: ValidationIssue[] };

/**
 * Send the profile to `POST /client-profile/import` (`dryRun` for the preview). A 403 is the
 * expected "only the vendor can change the look" answer, so it does not run the session's 403
 * hook (that would say "your role does not allow this" and reload the session); a 401 does.
 */
export function sendProfile(file: File, dryRun: boolean, onProgress: (p: number) => void, sender: Sender = xhrSender): { done: Promise<SendOutcome>; abort(): void } {
  const body = new FormData();
  body.append('file', file, file.name);
  let sending: Sending;
  try {
    sending = sender({
      url: `${API_BASE}/client-profile/import${dryRun ? '?dryRun=true' : ''}`,
      body,
      onProgress: (loaded, total) => {
        if (total > 0) onProgress(Math.min(1, loaded / total));
      },
    });
  } catch {
    return { done: Promise.resolve({ ok: false, error: errorMessage(unreachableError()), problems: [] }), abort: () => {} };
  }
  const done = sending.promise.then(
    ({ status, body: answer }): SendOutcome => {
      if (status >= 200 && status < 300) return { ok: true, result: answer as ProfileImportResult };
      const hasBody = !!answer && typeof answer === 'object' && 'error' in answer;
      const error = [502, 503, 504].includes(status) && !hasBody ? unreachableError() : errorFromBody(status, answer);
      if (error.status === 403) return { ok: false, error: { key: 'profile.lookLocked' }, problems: [] };
      reportAuthError(error);
      const problems = error.issues;
      return { ok: false, error: problems.length ? null : errorMessage(error), problems };
    },
    (e: unknown): SendOutcome => {
      if (e instanceof DOMException && e.name === 'AbortError') return { ok: false, error: { key: 'profile.cancelled' }, problems: [] };
      return { ok: false, error: errorMessage(unreachableError(e)), problems: [] };
    },
  );
  return { done, abort: () => sending.abort() };
}
