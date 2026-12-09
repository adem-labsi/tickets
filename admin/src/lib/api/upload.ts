// File uploads (research R13): XMLHttpRequest with FormData, because fetch cannot report upload
// progress; `abort()` cancels. Size and file type are checked before sending for an early
// message; the server stays the authority (413, 415, 400). A failed or cancelled upload changes
// nothing on the server.
import type { Ad, Asset, AssetKind, Lang } from './types';
import { authHeader } from '$lib/auth/token';
import { reportAuthError } from './client';
import { ApiError, errorFromBody, unreachableError } from './errors';
import { errorMessage, issueMessage, type Message } from '$lib/i18n/errors';

/** Contract limit for `POST /assets`. */
export const MAX_ASSET_BYTES = 20 * 1024 * 1024;
/** Contract limit for `POST /ads` (US8). */
export const MAX_AD_BYTES = 500 * 1024 * 1024;
/** File types of ads (contract `Ad.mimeType`). */
export const AD_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'video/mp4'];

/** File types per asset kind (contract `AssetKind`). */
export const ASSET_TYPES: Record<AssetKind, readonly string[]> = {
  logo: ['image/png', 'image/svg+xml'],
  logoMono: ['image/png', 'image/svg+xml'],
  icon: ['image/png', 'image/svg+xml'],
  ticketLogo: ['image/png'],
  background: ['image/png', 'image/jpeg'],
  font: ['font/ttf', 'font/otf'],
  voicePack: ['application/zip'],
};

export const ASSET_KINDS = Object.keys(ASSET_TYPES) as AssetKind[];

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
export const typeName = (mime: string): string => (EXTENSIONS[mime] ?? mime).split(',')[0]!.slice(1).toUpperCase();

/** `accept` attribute of a file input for a kind. */
export const acceptFor = (kind: AssetKind): string => acceptOf(ASSET_TYPES[kind]);
export const acceptOf = (types: readonly string[]): string => types.flatMap((m) => [EXTENSIONS[m] ?? '', m]).filter(Boolean).join(',');

/** File type from the first bytes, as the server does (never from the name or the browser's guess). */
export function sniffType(head: Uint8Array): string | null {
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
export async function precheckAsset(file: Blob, kind: AssetKind, language: Lang | null = null): Promise<Message | null> {
  if (file.size > MAX_ASSET_BYTES) return { key: 'upload.tooLarge', params: { max: '20 MB' } };
  if (file.size === 0) return { key: 'upload.empty' };
  if (kind === 'voicePack' && !language) return { key: 'upload.languageRequired' };
  const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  const type = sniffType(head);
  if (!type || !ASSET_TYPES[kind].includes(type)) return { key: 'upload.wrongType', params: { allowed: ASSET_TYPES[kind].map(typeName).join(', ') } };
  return null;
}

/** Why this file cannot be sent as an ad, or null when it looks fine. */
export async function precheckAd(file: Blob): Promise<Message | null> {
  if (file.size > MAX_AD_BYTES) return { key: 'upload.tooLarge', params: { max: '500 MB' } };
  if (file.size === 0) return { key: 'upload.empty' };
  const type = sniffType(new Uint8Array(await file.slice(0, 1024).arrayBuffer()));
  if (!type || !AD_TYPES.includes(type)) return { key: 'upload.wrongType', params: { allowed: AD_TYPES.map(typeName).join(', ') } };
  return null;
}

// ------------------------------------------------------------------ sending

export interface SendRequest {
  url: string;
  body: FormData;
  onProgress: (loaded: number, total: number) => void;
}
export interface SendResult {
  status: number;
  body: unknown;
}
export interface Sending {
  promise: Promise<SendResult>;
  abort(): void;
}
/** Sends one multipart request; injectable for tests. Rejects with an AbortError when aborted. */
export type Sender = (req: SendRequest) => Sending;

export const xhrSender: Sender = ({ url, body, onProgress }) => {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<SendResult>((resolve, reject) => {
    xhr.open('POST', url);
    for (const [name, value] of Object.entries(authHeader())) xhr.setRequestHeader(name, value);
    xhr.responseType = 'text';
    xhr.upload.onprogress = (e) => onProgress(e.loaded, e.lengthComputable ? e.total : 0);
    xhr.onload = () => {
      let parsed: unknown;
      try {
        parsed = xhr.responseText ? JSON.parse(xhr.responseText) : undefined;
      } catch {
        parsed = undefined;
      }
      resolve({ status: xhr.status, body: parsed });
    };
    xhr.onerror = () => reject(unreachableError());
    xhr.onabort = () => reject(new DOMException('upload cancelled', 'AbortError'));
    xhr.send(body);
  });
  return { promise, abort: () => xhr.abort() };
};

export type UploadState = 'checking' | 'sending' | 'done' | 'failed' | 'cancelled';

/** What every upload shows (data-model §6 `Upload`): the page keeps it in `$state`; this module updates it. */
export interface UploadProgressState {
  file: File;
  /** 0..1 */
  progress: number;
  state: UploadState;
  error: Message | null;
  /** Every invalid field of a refused file (a voice pack lists each missing clip); `error` is the first. */
  issues: Message[];
}

/** An asset upload. */
export interface Upload extends UploadProgressState {
  kind: AssetKind;
  language: Lang | null;
  asset: Asset | null;
}

/** An ad upload (US8): `durationSec` is the video length when the browser could read it. */
export interface AdUpload extends UploadProgressState {
  branchId: string;
  durationSec: number | null;
  ad: Ad | null;
}

export function newUpload(file: File, kind: AssetKind, language: Lang | null = null): Upload {
  return { file, kind, language: kind === 'voicePack' ? language : null, progress: 0, state: 'checking', error: null, issues: [], asset: null };
}

export function newAdUpload(file: File, branchId: string, durationSec: number | null = null): AdUpload {
  return { file, branchId, durationSec, progress: 0, state: 'checking', error: null, issues: [], ad: null };
}

/** Message for a failed upload: the first invalid field of a 400, else the error code. */
export function uploadError(e: ApiError): Message {
  const issue = e.issues[0];
  return issue ? issueMessage(issue) : errorMessage(e);
}

interface Running<T> {
  done: Promise<T | null>;
  cancel(): void;
}

/**
 * Check then send one upload, updating it as it goes. Resolves with the server's answer, or null
 * when the file was refused, the upload failed or was cancelled (see `state`).
 */
function run<T>(upload: UploadProgressState, precheck: () => Promise<Message | null>, url: string, form: () => FormData, sender: Sender): Running<T> {
  let sending: Sending | null = null;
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
      onProgress: (loaded, total) => {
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
      const error = [502, 503, 504].includes(status) && !(answer && typeof answer === 'object' && 'error' in answer) ? unreachableError() : errorFromBody(status, answer);
      reportAuthError(error);
      upload.state = 'failed';
      upload.error = uploadError(error);
      upload.issues = error.issues.map(issueMessage);
      return null;
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') {
        upload.state = 'cancelled';
        return null;
      }
      upload.state = 'failed';
      upload.error = errorMessage(e instanceof ApiError ? e : unreachableError(e));
      return null;
    }
  })();
  return { done, cancel };
}

/** Check then send `upload` to `POST /assets`. Resolves with the new asset, or null (see `state`). */
export function uploadAsset(upload: Upload, sender: Sender = xhrSender): Running<Asset> {
  const r = run<Asset>(
    upload,
    () => precheckAsset(upload.file, upload.kind, upload.language),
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
export function uploadAd(upload: AdUpload, sender: Sender = xhrSender): Running<Ad> {
  const r = run<Ad>(
    upload,
    () => precheckAd(upload.file),
    '/ads',
    () => {
      const body = new FormData();
      body.append('branchId', upload.branchId);
      body.append('title', upload.file.name.replace(/\.[^.]+$/, '') || upload.file.name);
      if (upload.durationSec) body.append('durationSec', String(upload.durationSec));
      body.append('file', upload.file, upload.file.name);
      return body;
    },
    sender,
  );
  return { done: r.done.then((a) => (upload.ad = a)), cancel: r.cancel };
}
