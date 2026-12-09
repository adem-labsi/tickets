// What the three previews draw from (research R11): settings as the user sees them now
// (saved values with unsaved edits on top: data-model §6 `ThemeDraft`), the effective texts,
// and the branch's real services, counters and assets.
import type { Asset, Counter, EffectiveTexts, I18nText, Lang, Service } from '$lib/api/types';

export interface PreviewFonts {
  latin: string | null;
  arabic: string | null;
}

export interface PreviewData {
  /** Setting value, unsaved edits first. */
  value: (key: string) => unknown;
  texts: EffectiveTexts;
  services: readonly Service[];
  counters: readonly Counter[];
  assets: readonly Asset[];
  branchName: I18nText | null;
  /** Code of the selected branch (QR content `{branchCode}`). */
  branchCode?: string | null;
  fonts: PreviewFonts;
}

/** `theme.*` and `brand.*` keys with the values the user sees now (ThemeDraft). */
export function themeDraft(keys: readonly string[], value: (key: string) => unknown): Record<string, unknown> {
  return Object.fromEntries(keys.filter((k) => k.startsWith('theme.') || k.startsWith('brand.')).map((k) => [k, value(k)]));
}

export const color = (v: unknown, fallback: string): string => (typeof v === 'string' && /^#[0-9A-Fa-f]{6}$/.test(v) ? v : fallback);

/** URL of an asset given its id, when it is in the library. */
export function assetUrl(assets: readonly Asset[], id: unknown): string | null {
  return typeof id === 'string' ? (assets.find((a) => a.id === id)?.url ?? null) : null;
}

/** Text of an i18n value in one language ('' when missing). */
export function inLang(text: unknown, lang: Lang): string {
  if (!text || typeof text !== 'object') return '';
  const v = (text as Record<string, unknown>)[lang];
  return typeof v === 'string' ? v : '';
}

/** A catalog text in one language, with `{placeholders}` filled. */
export function catalogText(texts: EffectiveTexts, key: string, lang: Lang, params: Record<string, string | number> = {}): string {
  const raw = inLang(texts[key], lang);
  return raw.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m));
}

export const isLang = (x: unknown): x is Lang => x === 'ar' || x === 'fr' || x === 'en';

/** Languages of a setting (`display.languages`…), in order, or the fallback. */
export function langList(v: unknown, fallback: Lang[]): Lang[] {
  const list = Array.isArray(v) ? v.filter(isLang) : [];
  return list.length ? list : fallback;
}

/** Printed tickets are never Arabic (contract): only `fr`/`en` of `ticket.languages`. */
export function ticketLangs(v: unknown): Lang[] {
  const langs = langList(v, ['fr']).filter((l) => l !== 'ar');
  return langs.length ? langs : ['fr'];
}

export interface SampleCall {
  number: string;
  service: Service | null;
  counterNumber: number;
}

/** The sample call: ticket 45 of the first active service, at the first active counter serving it (else counter 3). */
export function sampleCall(services: readonly Service[], counters: readonly Counter[]): SampleCall {
  const service = [...services].filter((s) => s.active).sort((a, b) => a.sortOrder - b.sortOrder)[0] ?? null;
  const counter = [...counters].filter((c) => c.active && (!service || c.serviceIds.includes(service.id))).sort((a, b) => a.number - b.number)[0];
  return { number: `${service?.code ?? 'A'}045`, service, counterNumber: counter?.number ?? 3 };
}

/** Width of the paper on screen: CSS px are 1/96 inch. */
export const paperPx = (mm: number): number => (mm * 96) / 25.4;

/** `ticket.paperWidthMm` as a number (58 or 80; 80 when unknown). */
export function paperMm(v: unknown): number {
  const n = Number(v);
  return n === 58 || n === 80 ? n : 80;
}
