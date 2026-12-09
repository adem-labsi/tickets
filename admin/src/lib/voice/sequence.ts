// The clips of one call in one language (research R14), a port of the TV's rules
// (specs/001-tv-display/contracts/voice-pack.md, tv-display/src/voicepack.cpp) so the sample in
// the dashboard says what a TV would say. The chime belongs to the TV install, not to the pack,
// so it is not part of the sample.

/** `pack.json` as the contract describes it. */
export interface voice_pack_json {
  lang: string;
  clips: {
    ticket?: string;
    counter?: string;
    joiner?: string;
    letter?: Record<string, string>;
    number?: Record<string, string>;
  };
  numbers?: { use_joiner?: 'always' | 'never'; hundreds_first?: boolean };
}

/** A pack read for speaking: clip file names and the number rules. */
export interface voice_pack {
  lang: string;
  clips: Record<string, string>;
  letter: Record<string, string>;
  number: Record<string, string>;
  use_joiner: boolean;
  hundreds_first: boolean;
}

const is_object = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

function strings(x: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (is_object(x)) for (const [k, v] of Object.entries(x)) if (typeof v === 'string') out[k] = v;
  return out;
}

/** The pack described by a parsed `pack.json`, or null when it is not one. */
export function parse_pack(json: unknown): voice_pack | null {
  if (!is_object(json) || typeof json.lang !== 'string' || !is_object(json.clips)) return null;
  const rules = is_object(json.numbers) ? json.numbers : {};
  return {
    lang: json.lang,
    clips: strings(json.clips),
    letter: strings(json.clips.letter),
    number: strings(json.clips.number),
    use_joiner: rules.use_joiner === 'always',
    hundreds_first: rules.hundreds_first !== false,
  };
}

/**
 * Number clip keys for `n` (`'@joiner'` marks the joiner): 0–999 as hundreds then the rest,
 * above 999 digit by digit, nothing for a negative number.
 */
export function number_parts(pack: Pick<voice_pack, 'use_joiner' | 'hundreds_first'>, n: number): string[] {
  if (!Number.isInteger(n) || n < 0) return [];
  if (n > 999) return [...String(n)];
  const h = n - (n % 100);
  const r = n % 100;
  if (h === 0) return [String(r)];
  if (r === 0) return [String(h)];
  const parts = pack.hundreds_first ? [String(h), String(r)] : [String(r), String(h)];
  if (pack.use_joiner) parts.splice(1, 0, '@joiner');
  return parts;
}

export interface call_clips {
  /** File names in the pack, in the order they are played. */
  clips: string[];
  /** What the pack has no recording for, e.g. "letter Z", "number 12" (skipped, as the TV does). */
  missing: string[];
}

/**
 * The clips of a call: ticket, each letter, the number (leading zeros not spoken), then the
 * counter and its number when `speak_counter` and the counter number is above 0.
 * `has(file)` says whether the zip holds a file.
 */
export function call_clips(
  pack: voice_pack,
  ticket_number: string,
  counter_number: number,
  has: (file: string) => boolean,
  { speak_counter = true }: { speak_counter?: boolean } = {},
): call_clips {
  const clips: string[] = [];
  const missing: string[] = [];
  const add = (file: string | undefined, what: string) => {
    if (file && has(file)) clips.push(file);
    else missing.push(what);
  };
  const add_number = (n: number) => {
    for (const part of number_parts(pack, n))
      if (part === '@joiner') add(pack.clips.joiner, 'joiner');
      else add(pack.number[part], `number ${part}`);
  };

  const m = /^([A-Za-z]*)\s*-?\s*(\d*)$/.exec(ticket_number.trim());
  const letters = m ? m[1]!.toUpperCase() : '';
  const number = m && m[2] ? parseInt(m[2], 10) : -1;

  add(pack.clips.ticket, 'ticket');
  for (const ch of letters) add(pack.letter[ch], `letter ${ch}`);
  if (number >= 0) add_number(number);
  if (speak_counter && counter_number > 0) {
    add(pack.clips.counter, 'counter');
    add_number(counter_number);
  }
  return { clips, missing };
}

/** The sample call (data-model §10): the first active service's letter, number 45, counter 3. */
export function sample_call(services: readonly { code: string; sort_order: number; active: boolean }[]): { ticket: string; counter: number } {
  const first = services.filter((s) => s.active).sort((a, b) => a.sort_order - b.sort_order)[0];
  return { ticket: `${first?.code ?? 'A'}045`, counter: 3 };
}
