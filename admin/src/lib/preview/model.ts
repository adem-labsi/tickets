// What the three previews draw from (research R11): settings as the user sees them now
// (saved values with unsaved edits on top: data-model §6 `ThemeDraft`), the effective texts,
// and the branch's real services, counters and assets.
import type { asset, counter, effective_texts, i18n_text, lang, service } from '$lib/api/types';

export interface preview_fonts {
  latin: string | null;
  arabic: string | null;
}

export interface preview_data {
  /** Setting value, unsaved edits first. */
  value: (key: string) => unknown;
  texts: effective_texts;
  services: readonly service[];
  counters: readonly counter[];
  assets: readonly asset[];
  branch_name: i18n_text | null;
  /** Code of the selected branch (QR content `{branchCode}`). */
  branch_code?: string | null;
  fonts: preview_fonts;
}

/** `theme.*` and `brand.*` keys with the values the user sees now (ThemeDraft). */
export function theme_draft(keys: readonly string[], value: (key: string) => unknown): Record<string, unknown> {
  return Object.fromEntries(keys.filter((k) => k.startsWith('theme.') || k.startsWith('brand.')).map((k) => [k, value(k)]));
}

export const color = (v: unknown, fallback: string): string => (typeof v === 'string' && /^#[0-9A-Fa-f]{6}$/.test(v) ? v : fallback);

/** URL of an asset given its id, when it is in the library. */
export function asset_url(assets: readonly asset[], id: unknown): string | null {
  return typeof id === 'number' ? (assets.find((a) => a.id === id)?.url ?? null) : null;
}

/** Text of an i18n value in one language ('' when missing). */
export function in_lang(text: unknown, lang: lang): string {
  if (!text || typeof text !== 'object') return '';
  const v = (text as Record<string, unknown>)[lang];
  return typeof v === 'string' ? v : '';
}

/** A catalog text in one language, with `{placeholders}` filled. */
export function catalog_text(texts: effective_texts, key: string, lang: lang, params: Record<string, string | number> = {}): string {
  const raw = in_lang(texts[key], lang);
  return raw.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m));
}

export const is_lang = (x: unknown): x is lang => x === 'ar' || x === 'fr' || x === 'en';

/** Languages of a setting (`display.languages`…), in order, or the fallback. */
export function lang_list(v: unknown, fallback: lang[]): lang[] {
  const list = Array.isArray(v) ? v.filter(is_lang) : [];
  return list.length ? list : fallback;
}

/** Printed tickets are never Arabic (contract): only `fr`/`en` of `ticket.languages`. */
export function ticket_langs(v: unknown): lang[] {
  const langs = lang_list(v, ['fr']).filter((l) => l !== 'ar');
  return langs.length ? langs : ['fr'];
}

export interface sample_call {
  number: string;
  service: service | null;
  counter_number: number;
}

/** The sample call: ticket 45 of the first active service, at the first active counter serving it (else counter 3). */
export function sample_call(services: readonly service[], counters: readonly counter[]): sample_call {
  const service = [...services].filter((s) => s.active).sort((a, b) => a.sort_order - b.sort_order)[0] ?? null;
  const counter = [...counters].filter((c) => c.active && (!service || c.service_ids.includes(service.id))).sort((a, b) => a.number - b.number)[0];
  return { number: `${service?.code ?? 'A'}045`, service, counter_number: counter?.number ?? 3 };
}

/** Width of the paper on screen: CSS px are 1/96 inch. */
export const paper_px = (mm: number): number => (mm * 96) / 25.4;

/** `ticket.paper_width_mm` as a number (58 or 80; 80 when unknown). */
export function paper_mm(v: unknown): number {
  const n = Number(v);
  return n === 58 || n === 80 ? n : 80;
}
