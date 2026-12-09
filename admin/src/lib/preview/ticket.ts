// Printed ticket helpers (US7, data-model §8): the languages a ticket preview uses, the ticket
// blocks as a sortable on/off list (`TicketBlocks`), and the `{variable}` tokens of the QR code
// content checked against the definition's `variables` (`QrContent`, CR-5).
import type { setting_definition } from '$lib/api/types';

/** Preview languages = `ticket.languages ∩ {fr, en}` (tickets are never Arabic). */
export { ticket_langs as preview_languages } from './model';

export interface ticket_block {
  value: string;
  on: boolean;
}

/**
 * Every block of `ticket.fields`: the printed ones in their order, then the others (off), in
 * the order of the definition's options. Values the definition does not offer are dropped.
 */
export function ticket_blocks(value: unknown, options: setting_definition['options'] = []): ticket_block[] {
  const offered = (options ?? []).map((o) => o.value);
  const chosen = (Array.isArray(value) ? value : []).filter((v): v is string => typeof v === 'string' && offered.includes(v));
  const unique = [...new Set(chosen)];
  return [...unique.map((v) => ({ value: v, on: true })), ...offered.filter((v) => !unique.includes(v)).map((v) => ({ value: v, on: false }))];
}

/** The `ticket.fields` value of a block list: the blocks that are on, in order. */
export function blocks_value(blocks: readonly ticket_block[]): string[] {
  return blocks.filter((b) => b.on).map((b) => b.value);
}

/** Turn one block on or off, keeping its place. */
export function toggle_block(blocks: readonly ticket_block[], value: string, on: boolean): ticket_block[] {
  return blocks.map((b) => (b.value === value ? { ...b, on } : b));
}

/** `{name}` tokens of a text, in order, each once. */
export function tokens_of(text: string): string[] {
  return [...new Set([...text.matchAll(/\{([a-zA-Z]+)\}/g)].map((m) => m[1] ?? ''))];
}

/** Tokens of a text that are not in `allowed` (none when the setting declares no variables). */
export function unknown_tokens(text: string, allowed: readonly string[] | undefined): string[] {
  return allowed ? tokens_of(text).filter((v) => !allowed.includes(v)) : [];
}

/** Example values of the QR variables, for the preview. The variable names are data of the
 * contract (`ticket.qr_content` variables) and stay as written. */
export const QR_SAMPLE: Readonly<Record<string, string>> = {
  ticketId: 'tk_8f3a21',
  number: 'A045',
  branchCode: 'CTR',
  serviceCode: 'A',
  issuedAt: '2026-01-15T09:30:00Z',
};

/** The QR content with its known tokens filled from `sample`; unknown tokens stay as typed. */
export function fill_tokens(text: string, sample: Readonly<Record<string, string>> = QR_SAMPLE): string {
  return text.replace(/\{([a-zA-Z]+)\}/g, (m, name: string) => sample[name] ?? m);
}
