// Zip reader for voice packs (research R14): the central directory, stored entries and deflate
// through the browser's `DecompressionStream('deflate-raw')`, each entry checked by CRC-32.
// No zip64, no encryption: a voice pack is a few hundred short WAV files.

export class zip_error extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'zip_error';
  }
}

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

let table: Uint32Array | null = null;
function crc32(data: Uint8Array): number {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = table[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

async function inflate_raw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Every file of a zip archive, name → content (directories skipped). Throws `zip_error`. */
export async function unzip(input: ArrayBuffer | Uint8Array): Promise<Map<string, Uint8Array>> {
  const buf = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const u16 = (p: number) => view.getUint16(p, true);
  const u32 = (p: number) => view.getUint32(p, true);
  const inside = (p: number, n: number) => p >= 0 && p + n <= buf.length;

  // End of central directory: 22 bytes, then a comment of up to 64 KiB.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (u32(i) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new zip_error('not a zip file');

  const count = u16(eocd + 10);
  let p = u32(eocd + 16);
  const names = new TextDecoder('utf-8');
  const out = new Map<string, Uint8Array>();
  for (let n = 0; n < count; n++) {
    if (!inside(p, 46) || u32(p) !== CENTRAL) throw new zip_error('bad central directory');
    const method = u16(p + 10);
    const crc = u32(p + 16);
    const csize = u32(p + 20);
    const name_len = u16(p + 28);
    const local = u32(p + 42);
    if (!inside(p + 46, name_len)) throw new zip_error('bad central directory');
    const name = names.decode(buf.subarray(p + 46, p + 46 + name_len));
    p += 46 + name_len + u16(p + 30) + u16(p + 32);
    if (name.endsWith('/')) continue;

    if (!inside(local, 30) || u32(local) !== LOCAL) throw new zip_error(`bad local header for ${name}`);
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    if (!inside(start, csize)) throw new zip_error(`truncated entry ${name}`);
    const raw = buf.subarray(start, start + csize);
    let data: Uint8Array;
    if (method === 0) data = raw.slice();
    else if (method === 8) {
      try {
        data = await inflate_raw(raw);
      } catch {
        throw new zip_error(`unreadable entry ${name}`);
      }
    } else throw new zip_error(`unsupported compression in ${name}`);
    if (crc32(data) !== crc) throw new zip_error(`damaged entry ${name}`);
    out.set(name, data);
  }
  return out;
}
