// Printed ticket helpers (US7, data-model §8): the languages a ticket preview uses, the ticket
// blocks as a sortable on/off list (`TicketBlocks`), and the `{variable}` tokens of the QR code
// content checked against the definition's `variables` (`QrContent`, CR-5).
import type { SettingDefinition } from '$lib/api/types';

/** Preview languages = `ticket.languages ∩ {fr, en}` (tickets are never Arabic). */
export { ticketLangs as previewLanguages } from './model';

export interface TicketBlock {
  value: string;
  on: boolean;
}

/**
 * Every block of `ticket.fields`: the printed ones in their order, then the others (off), in
 * the order of the definition's options. Values the definition does not offer are dropped.
 */
export function ticketBlocks(value: unknown, options: SettingDefinition['options'] = []): TicketBlock[] {
  const offered = (options ?? []).map((o) => o.value);
  const chosen = (Array.isArray(value) ? value : []).filter((v): v is string => typeof v === 'string' && offered.includes(v));
  const unique = [...new Set(chosen)];
  return [...unique.map((v) => ({ value: v, on: true })), ...offered.filter((v) => !unique.includes(v)).map((v) => ({ value: v, on: false }))];
}

/** The `ticket.fields` value of a block list: the blocks that are on, in order. */
export function blocksValue(blocks: readonly TicketBlock[]): string[] {
  return blocks.filter((b) => b.on).map((b) => b.value);
}

/** Turn one block on or off, keeping its place. */
export function toggleBlock(blocks: readonly TicketBlock[], value: string, on: boolean): TicketBlock[] {
  return blocks.map((b) => (b.value === value ? { ...b, on } : b));
}

/** `{name}` tokens of a text, in order, each once. */
export function tokensOf(text: string): string[] {
  return [...new Set([...text.matchAll(/\{([a-zA-Z]+)\}/g)].map((m) => m[1] ?? ''))];
}

/** Tokens of a text that are not in `allowed` (none when the setting declares no variables). */
export function unknownTokens(text: string, allowed: readonly string[] | undefined): string[] {
  return allowed ? tokensOf(text).filter((v) => !allowed.includes(v)) : [];
}

/** Example values of the QR variables, for the preview. */
export const QR_SAMPLE: Readonly<Record<string, string>> = {
  ticketId: 'tk_8f3a21',
  number: 'A045',
  branchCode: 'CTR',
  serviceCode: 'A',
  issuedAt: '2026-01-15T09:30:00Z',
};

/** The QR content with its known tokens filled from `sample`; unknown tokens stay as typed. */
export function fillTokens(text: string, sample: Readonly<Record<string, string>> = QR_SAMPLE): string {
  return text.replace(/\{([a-zA-Z]+)\}/g, (m, name: string) => sample[name] ?? m);
}
