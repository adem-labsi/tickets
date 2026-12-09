// Voice pack fixtures (US9), built from specs/001-tv-display/contracts/voice-pack.md: a zip
// with pack.json at the root and one short silent WAV per clip. Also used by the unit tests
// of the zip reader, so it has no Playwright import.
import { crc32, deflateRawSync } from 'node:zlib';

export type ZipMethod = 'stored' | 'deflate';

/** A zip archive of `files` (name → content), every entry stored or deflated. */
export function zip(files: [string, string | Uint8Array][], method: ZipMethod = 'deflate'): Buffer {
  const parts: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of files) {
    const data = typeof content === 'string' ? Buffer.from(content, 'utf8') : Buffer.from(content);
    const packed = method === 'deflate' ? deflateRawSync(data) : data;
    const code = method === 'deflate' ? 8 : 0;
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(code, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(code, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    parts.push(local, nameBuf, packed);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + packed.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

/** A silent WAV: PCM 16-bit mono, 22.05 kHz (the contract's lowest rate), `ms` long. */
export function silentWav(ms = 20): Buffer {
  const rate = 22050;
  const bytes = Math.round((rate * ms) / 1000) * 2;
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'ascii');
  h.writeUInt32LE(36 + bytes, 4);
  h.write('WAVE', 8, 'ascii');
  h.write('fmt ', 12, 'ascii');
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // mono
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36, 'ascii');
  h.writeUInt32LE(bytes, 40);
  return Buffer.concat([h, Buffer.alloc(bytes)]);
}

export interface PackJson {
  lang: string;
  clips: {
    ticket: string;
    counter: string;
    letter: Record<string, string>;
    number: Record<string, string>;
    joiner?: string;
  };
  numbers: { useJoiner: 'always' | 'never'; hundredsFirst: boolean };
}

/** Letters of the seeded services (contracts/mock-server/src/seed.mjs) and a few more. */
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
/** 0–99, then 100, 200 … 900 (the contract's number clips). */
export const NUMBERS = [...Array.from({ length: 100 }, (_, i) => i), ...Array.from({ length: 9 }, (_, i) => (i + 1) * 100)];

/** pack.json of a full pack, with the contract's sample file names (`guichet.wav` for French). */
export function packJson(lang: 'fr' | 'en' | 'ar'): PackJson {
  return {
    lang,
    clips: {
      ticket: 'ticket.wav',
      counter: lang === 'fr' ? 'guichet.wav' : 'counter.wav',
      letter: Object.fromEntries(LETTERS.map((l) => [l, `${l}.wav`])),
      number: Object.fromEntries(NUMBERS.map((n) => [String(n), `${n}.wav`])),
      ...(lang === 'ar' && { joiner: 'joiner.wav' }),
    },
    numbers: { useJoiner: lang === 'ar' ? 'always' : 'never', hundredsFirst: true },
  };
}

function clipNames(pack: PackJson): string[] {
  const c = pack.clips;
  return [c.ticket, c.counter, ...(c.joiner ? [c.joiner] : []), ...Object.values(c.letter), ...Object.values(c.number)];
}

/** The zip of a pack; `without` names the clips left out of the archive (still in pack.json). */
export function voicePack(pack: PackJson, { without = [] as string[], method = 'deflate' as ZipMethod } = {}): Buffer {
  const wav = silentWav();
  const clips = clipNames(pack).filter((f) => !without.includes(f));
  return zip([['pack.json', JSON.stringify(pack, null, 2)], ...clips.map((f): [string, Buffer] => [f, wav])], method);
}

/** The three packs of the US9 test. */
export const VOICE_PACKS = {
  /** A full French pack. */
  validFr: () => voicePack(packJson('fr')),
  /** French, two recordings missing from the zip. */
  frMissingClips: () => voicePack(packJson('fr'), { without: ['guichet.wav', '45.wav'] }),
  /** A full French pack, meant to be uploaded as Arabic (refused). */
  frAsAr: () => voicePack(packJson('fr')),
};
