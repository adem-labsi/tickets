// The clips of one call in one language (research R14), a port of the TV's rules
// (specs/001-tv-display/contracts/voice-pack.md, tv-display/src/voicepack.cpp) so the sample in
// the dashboard says what a TV would say. The chime belongs to the TV install, not to the pack,
// so it is not part of the sample.

/** `pack.json` as the contract describes it. */
export interface VoicePackJson {
  lang: string;
  clips: {
    ticket?: string;
    counter?: string;
    joiner?: string;
    letter?: Record<string, string>;
    number?: Record<string, string>;
  };
  numbers?: { useJoiner?: 'always' | 'never'; hundredsFirst?: boolean };
}

/** A pack read for speaking: clip file names and the number rules. */
export interface VoicePack {
  lang: string;
  clips: Record<string, string>;
  letter: Record<string, string>;
  number: Record<string, string>;
  useJoiner: boolean;
  hundredsFirst: boolean;
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

function strings(x: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (isObject(x)) for (const [k, v] of Object.entries(x)) if (typeof v === 'string') out[k] = v;
  return out;
}

/** The pack described by a parsed `pack.json`, or null when it is not one. */
export function parsePack(json: unknown): VoicePack | null {
  if (!isObject(json) || typeof json.lang !== 'string' || !isObject(json.clips)) return null;
  const rules = isObject(json.numbers) ? json.numbers : {};
  return {
    lang: json.lang,
    clips: strings(json.clips),
    letter: strings(json.clips.letter),
    number: strings(json.clips.number),
    useJoiner: rules.useJoiner === 'always',
    hundredsFirst: rules.hundredsFirst !== false,
  };
}

/**
 * Number clip keys for `n` (`'@joiner'` marks the joiner): 0–999 as hundreds then the rest,
 * above 999 digit by digit, nothing for a negative number.
 */
export function numberParts(pack: Pick<VoicePack, 'useJoiner' | 'hundredsFirst'>, n: number): string[] {
  if (!Number.isInteger(n) || n < 0) return [];
  if (n > 999) return [...String(n)];
  const h = n - (n % 100);
  const r = n % 100;
  if (h === 0) return [String(r)];
  if (r === 0) return [String(h)];
  const parts = pack.hundredsFirst ? [String(h), String(r)] : [String(r), String(h)];
  if (pack.useJoiner) parts.splice(1, 0, '@joiner');
  return parts;
}

export interface CallClips {
  /** File names in the pack, in the order they are played. */
  clips: string[];
  /** What the pack has no recording for, e.g. "letter Z", "number 12" (skipped, as the TV does). */
  missing: string[];
}

/**
 * The clips of a call: ticket, each letter, the number (leading zeros not spoken), then the
 * counter and its number when `speakCounter` and the counter number is above 0.
 * `has(file)` says whether the zip holds a file.
 */
export function callClips(
  pack: VoicePack,
  ticketNumber: string,
  counterNumber: number,
  has: (file: string) => boolean,
  { speakCounter = true }: { speakCounter?: boolean } = {},
): CallClips {
  const clips: string[] = [];
  const missing: string[] = [];
  const add = (file: string | undefined, what: string) => {
    if (file && has(file)) clips.push(file);
    else missing.push(what);
  };
  const addNumber = (n: number) => {
    for (const part of numberParts(pack, n))
      if (part === '@joiner') add(pack.clips.joiner, 'joiner');
      else add(pack.number[part], `number ${part}`);
  };

  const m = /^([A-Za-z]*)\s*-?\s*(\d*)$/.exec(ticketNumber.trim());
  const letters = m ? m[1]!.toUpperCase() : '';
  const number = m && m[2] ? parseInt(m[2], 10) : -1;

  add(pack.clips.ticket, 'ticket');
  for (const ch of letters) add(pack.letter[ch], `letter ${ch}`);
  if (number >= 0) addNumber(number);
  if (speakCounter && counterNumber > 0) {
    add(pack.clips.counter, 'counter');
    addNumber(counterNumber);
  }
  return { clips, missing };
}

/** The sample call (data-model §10): the first active service's letter, number 45, counter 3. */
export function sampleCall(services: readonly { code: string; sortOrder: number; active: boolean }[]): { ticket: string; counter: number } {
  const first = services.filter((s) => s.active).sort((a, b) => a.sortOrder - b.sortOrder)[0];
  return { ticket: `${first?.code ?? 'A'}045`, counter: 3 };
}
