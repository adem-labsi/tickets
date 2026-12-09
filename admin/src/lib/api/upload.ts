// File uploads (research R13): XMLHttpRequest with FormData, because fetch cannot report upload
// progress; `abort()` cancels. Size and file type are checked before sending for an early
// message; the server stays the authority (413, 415, 400). A failed or cancelled upload changes
// nothing on the server.
import type { ad, asset, asset_kind, lang } from './types';
import { auth_header } from '$lib/auth/token';
import { report_auth_error } from './client';
import { api_error, error_from_body, unreachable_error } from './errors';
import { error_message, issue_message, type message } from '$lib/i18n/errors';

/** Contract limit for `POST /assets`. */
export const MAX_ASSET_BYTES = 20 * 1024 * 1024;
/** Contract limit for `POST /ads` (US8). */
export const MAX_AD_BYTES = 500 * 1024 * 1024;
/** File types of ads (contract `Ad.mime_type`). */
export const AD_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'video/mp4'];

/** File types per asset kind (contract `asset_kind`). */
export const ASSET_TYPES: Record<asset_kind, readonly string[]> = {
  logo: ['image/png', 'image/svg+xml'],
  logoMono: ['image/png', 'image/svg+xml'],
  icon: ['image/png', 'image/svg+xml'],
  ticketLogo: ['image/png'],
  background: ['image/png', 'image/jpeg'],
  font: ['font/ttf', 'font/otf'],
  voicePack: ['application/zip'],
};

export const ASSET_KINDS = Object.keys(ASSET_TYPES) as asset_kind[];

const EXTENSIONS: Record<string, string> = {
  'image/png': '.png',
  'image/svg+xml': '.svg',
  'image/jpeg': '.jpg,.jpeg',
  'font/ttf': '.ttf',
  'font/otf': '.otf',
  'application/zip': '.zip',
  'video/mp4': '.mp4',
};

/** Short name of a file type for messages ("PNG, SVG"). */
export const type_name = (mime: string): string => (EXTENSIONS[mime] ?? mime).split(',')[0]!.slice(1).toUpperCase();

/** `accept` attribute of a file input for a kind. */
export const accept_for = (kind: asset_kind): string => accept_of(ASSET_TYPES[kind]);
export const accept_of = (types: readonly string[]): string => types.flatMap((m) => [EXTENSIONS[m] ?? '', m]).filter(Boolean).join(',');

/** File type from the first bytes, as the server does (never from the name or the browser's guess). */
export function sniff_type(head: Uint8Array): string | null {
  const hex = [...head.subarray(0, 4)].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (hex === '89504e47') return 'image/png';
  if (hex.startsWith('ffd8ff')) return 'image/jpeg';
  if (hex === '504b0304') return 'application/zip';
  // ISO base media (MP4): a box size, then `ftyp`.
  if (head.length >= 8 && new TextDecoder().decode(head.subarray(4, 8)) === 'ftyp') return 'video/mp4';
  if (hex === '00010000' || hex === '74727565') return 'font/ttf';
  if (hex === '4f54544f') return 'font/otf';
  const text = new TextDecoder().decode(head.subarray(0, 1024)).trimStart();
  if (text.startsWith('<') && /<svg[\s>]/.test(text)) return 'image/svg+xml';
  return null;
}

/** Why this file cannot be sent as this kind, or null when it looks fine. */
export async function precheck_asset(file: Blob, kind: asset_kind, language: lang | null = null): Promise<message | null> {
  if (file.size > MAX_ASSET_BYTES) return { key: 'upload.too_large', params: { max: '20 MB' } };
  if (file.size === 0) return { key: 'upload.empty' };
  if (kind === 'voicePack' && !language) return { key: 'upload.language_required' };
  const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  const type = sniff_type(head);
  if (!type || !ASSET_TYPES[kind].includes(type)) return { key: 'upload.wrong_type', params: { allowed: ASSET_TYPES[kind].map(type_name).join(', ') } };
  return null;
}

/** Why this file cannot be sent as an ad, or null when it looks fine. */
export async function precheck_ad(file: Blob): Promise<message | null> {
  if (file.size > MAX_AD_BYTES) return { key: 'upload.too_large', params: { max: '500 MB' } };
  if (file.size === 0) return { key: 'upload.empty' };
  const type = sniff_type(new Uint8Array(await file.slice(0, 1024).arrayBuffer()));
  if (!type || !AD_TYPES.includes(type)) return { key: 'upload.wrong_type', params: { allowed: AD_TYPES.map(type_name).join(', ') } };
  return null;
}

// ------------------------------------------------------------------ sending

export interface send_request {
  url: string;
  body: FormData;
  on_progress: (loaded: number, total: number) => void;
}
export interface send_result {
  status: number;
  body: unknown;
}
export interface sending {
  promise: Promise<send_result>;
  abort(): void;
}
/** Sends one multipart request; injectable for tests. Rejects with an AbortError when aborted. */
export type sender = (req: send_request) => sending;

export const xhr_sender: sender = ({ url, body, on_progress }) => {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<send_result>((resolve, reject) => {
    xhr.open('POST', url);
    for (const [name, value] of Object.entries(auth_header())) xhr.setRequestHeader(name, value);
    xhr.responseType = 'text';
    xhr.upload.onprogress = (e) => on_progress(e.loaded, e.lengthComputable ? e.total : 0);
    xhr.onload = () => {
      let parsed: unknown;
      try {
        parsed = xhr.responseText ? JSON.parse(xhr.responseText) : undefined;
      } catch {
        parsed = undefined;
      }
      resolve({ status: xhr.status, body: parsed });
    };
    xhr.onerror = () => reject(unreachable_error());
    xhr.onabort = () => reject(new DOMException('upload cancelled', 'AbortError'));
    xhr.send(body);
  });
  return { promise, abort: () => xhr.abort() };
};

export type upload_state = 'checking' | 'sending' | 'done' | 'failed' | 'cancelled';

/** What every upload shows (data-model §6 `Upload`): the page keeps it in `$state`; this module updates it. */
export interface upload_progress_state {
  file: File;
  /** 0..1 */
  progress: number;
  state: upload_state;
  error: message | null;
  /** Every invalid field of a refused file (a voice pack lists each missing clip); `error` is the first. */
  issues: message[];
}

/** An asset upload. */
export interface upload extends upload_progress_state {
  kind: asset_kind;
  language: lang | null;
  asset: asset | null;
}

/** An ad upload (US8): `duration_sec` is the video length when the browser could read it. */
export interface ad_upload extends upload_progress_state {
  branch_id: number;
  duration_sec: number | null;
  ad: ad | null;
}

export function new_upload(file: File, kind: asset_kind, language: lang | null = null): upload {
  return { file, kind, language: kind === 'voicePack' ? language : null, progress: 0, state: 'checking', error: null, issues: [], asset: null };
}

export function new_ad_upload(file: File, branch_id: number, duration_sec: number | null = null): ad_upload {
  return { file, branch_id, duration_sec, progress: 0, state: 'checking', error: null, issues: [], ad: null };
}

/** Message for a failed upload: the first invalid field of a 400, else the error code. */
export function upload_error(e: api_error): message {
  const issue = e.issues[0];
  return issue ? issue_message(issue) : error_message(e);
}

interface running<T> {
  done: Promise<T | null>;
  cancel(): void;
}

/**
 * Check then send one upload, updating it as it goes. Resolves with the server's answer, or null
 * when the file was refused, the upload failed or was cancelled (see `state`).
 */
function run<T>(upload: upload_progress_state, precheck: () => Promise<message | null>, url: string, form: () => FormData, sender: sender): running<T> {
  let sending: sending | null = null;
  let cancelled = false;
  const cancel = () => {
    cancelled = true;
    if (sending) sending.abort();
    else if (upload.state === 'checking') upload.state = 'cancelled';
  };
  const done = (async (): Promise<T | null> => {
    const refused = await precheck();
    if (cancelled) return null;
    if (refused) {
      upload.state = 'failed';
      upload.error = refused;
      return null;
    }
    upload.state = 'sending';
    sending = sender({
      url,
      body: form(),
      on_progress: (loaded, total) => {
        if (total > 0) upload.progress = Math.min(1, loaded / total);
      },
    });
    try {
      const { status, body: answer } = await sending.promise;
      if (status >= 200 && status < 300) {
        upload.progress = 1;
        upload.state = 'done';
        return answer as T;
      }
      const error = [502, 503, 504].includes(status) && !(answer && typeof answer === 'object' && 'error' in answer) ? unreachable_error() : error_from_body(status, answer);
      report_auth_error(error);
      upload.state = 'failed';
      upload.error = upload_error(error);
      upload.issues = error.issues.map(issue_message);
      return null;
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') {
        upload.state = 'cancelled';
        return null;
      }
      upload.state = 'failed';
      upload.error = error_message(e instanceof api_error ? e : unreachable_error(e));
      return null;
    }
  })();
  return { done, cancel };
}

/** Check then send `upload` to `POST /assets`. Resolves with the new asset, or null (see `state`). */
export function upload_asset(upload: upload, sender: sender = xhr_sender): running<asset> {
  const r = run<asset>(
    upload,
    () => precheck_asset(upload.file, upload.kind, upload.language),
    '/assets',
    () => {
      const body = new FormData();
      body.append('kind', upload.kind);
      if (upload.language) body.append('language', upload.language);
      body.append('name', upload.file.name);
      body.append('file', upload.file, upload.file.name);
      return body;
    },
    sender,
  );
  return { done: r.done.then((a) => (upload.asset = a)), cancel: r.cancel };
}

/** Check then send `upload` to `POST /ads` (US8, 500 MB). Resolves with the new ad, or null (see `state`). */
export function upload_ad(upload: ad_upload, sender: sender = xhr_sender): running<ad> {
  const r = run<ad>(
    upload,
    () => precheck_ad(upload.file),
    '/ads',
    () => {
      const body = new FormData();
      body.append('branch_id', String(upload.branch_id));
      body.append('title', upload.file.name.replace(/\.[^.]+$/, '') || upload.file.name);
      if (upload.duration_sec) body.append('duration_sec', String(upload.duration_sec));
      body.append('file', upload.file, upload.file.name);
      return body;
    },
    sender,
  );
  return { done: r.done.then((a) => (upload.ad = a)), cancel: r.cancel };
}
