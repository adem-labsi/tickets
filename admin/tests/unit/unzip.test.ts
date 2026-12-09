// Zip reader (research R14): stored and deflated entries, directories skipped, damage refused.
import { describe, expect, it } from 'vitest';
import { unzip, zip_error } from '../../src/lib/voice/unzip';
import { pack_json, silent_wav, voice_pack, zip } from '../e2e/fixtures/voice-packs';

const text = (b: Uint8Array | undefined) => new TextDecoder().decode(b);

describe('unzip', () => {
  for (const method of ['stored', 'deflate'] as const) {
    it(`reads ${method} entries`, async () => {
      const wav = silent_wav(10);
      const files = await unzip(zip([['pack.json', '{"lang":"fr"}'], ['fr/été.wav', wav]], method));
      expect([...files.keys()]).toEqual(['pack.json', 'fr/été.wav']);
      expect(text(files.get('pack.json'))).toBe('{"lang":"fr"}');
      expect(Buffer.from(files.get('fr/été.wav')!)).toEqual(wav);
    });
  }

  it('reads a full fixture pack', async () => {
    const files = await unzip(voice_pack(pack_json('fr')));
    expect(JSON.parse(text(files.get('pack.json'))).lang).toBe('fr');
    expect(files.has('guichet.wav')).toBe(true);
    expect(files.has('900.wav')).toBe(true);
  });

  it('skips directory entries', async () => {
    const files = await unzip(zip([['fr/', ''], ['fr/a.wav', 'x']], 'stored'));
    expect([...files.keys()]).toEqual(['fr/a.wav']);
  });

  it('accepts an ArrayBuffer and a trailing comment', async () => {
    const z = zip([['a.txt', 'hello']], 'stored');
    const comment = Buffer.from('a comment');
    z.writeUInt16LE(comment.length, z.length - 2);
    const with_comment = Buffer.concat([z, comment]);
    const files = await unzip(with_comment.buffer.slice(with_comment.byteOffset, with_comment.byteOffset + with_comment.length));
    expect(text(files.get('a.txt'))).toBe('hello');
  });

  it('refuses what is not a zip', async () => {
    await expect(unzip(new TextEncoder().encode('not a zip at all, sorry'))).rejects.toBeInstanceOf(zip_error);
    await expect(unzip(new Uint8Array(0))).rejects.toBeInstanceOf(zip_error);
  });

  it('refuses a damaged entry (checksum)', async () => {
    const z = zip([['a.txt', 'hello world']], 'stored');
    const at = 30 + 'a.txt'.length; // first byte of the data
    z.writeUInt8(z.readUInt8(at) ^ 0xff, at);
    await expect(unzip(z)).rejects.toThrow(/a\.txt/);
  });

  it('refuses an unknown compression method', async () => {
    const z = zip([['a.txt', 'hello']], 'stored');
    const cd = z.readUInt32LE(z.length - 22 + 16);
    z.writeUInt16LE(12, cd + 10); // bzip2
    await expect(unzip(z)).rejects.toThrow(zip_error);
  });
});
