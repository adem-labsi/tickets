// Announcement sequence and sample (research R14): the rules of specs/001-tv-display/contracts/voice-pack.md,
// checked against the cases of the TV's own test (tv-display/tests/tst_voicepack.cpp).
import { describe, expect, it } from 'vitest';
import { callClips, numberParts, parsePack, sampleCall, type VoicePackJson } from '../../src/lib/voice/sequence';
import { sampleFrom, SampleError } from '../../src/lib/voice/sample';
import { unzip } from '../../src/lib/voice/unzip';
import { packJson, voicePack } from '../e2e/fixtures/voice-packs';

const fr = parsePack(packJson('fr'))!;
const ar = parsePack(packJson('ar'))!;
const all = () => true;

describe('numberParts', () => {
  it.each([
    [fr, 0, ['0']],
    [fr, 7, ['7']],
    [fr, 45, ['45']],
    [fr, 100, ['100']],
    [fr, 345, ['300', '45']],
    [ar, 345, ['300', '@joiner', '45']],
    [ar, 900, ['900']],
    [fr, 1200, ['1', '2', '0', '0']],
  ])('%#: %i', (pack, n, parts) => {
    expect(numberParts(pack, n)).toEqual(parts);
  });

  it('puts the tens first when hundredsFirst is false', () => {
    const p = parsePack({ ...packJson('ar'), numbers: { useJoiner: 'always', hundredsFirst: false } })!;
    expect(numberParts(p, 345)).toEqual(['45', '@joiner', '300']);
  });

  it('speaks nothing for a negative number', () => {
    expect(numberParts(fr, -1)).toEqual([]);
  });
});

describe('callClips', () => {
  it('A045 at counter 3: ticket, letter, number without leading zeros, counter, counter number', () => {
    expect(callClips(fr, 'A045', 3, all).clips).toEqual(['ticket.wav', 'A.wav', '45.wav', 'guichet.wav', '3.wav']);
  });

  it('Arabic joiner in a call', () => {
    expect(callClips(ar, 'C345', 0, all).clips).toEqual(['ticket.wav', 'C.wav', '300.wav', 'joiner.wav', '45.wav']);
  });

  it('no counter when the counter number is 0 or speakCounter is off', () => {
    expect(callClips(fr, 'B7', 3, all, { speakCounter: false }).clips).toEqual(['ticket.wav', 'B.wav', '7.wav']);
    expect(callClips(fr, 'B7', 0, all).clips).toEqual(['ticket.wav', 'B.wav', '7.wav']);
  });

  it('two letters, a dash and lower case are read as the TV reads them', () => {
    expect(callClips(fr, 'ab-12', 0, all).clips).toEqual(['ticket.wav', 'A.wav', 'B.wav', '12.wav']);
  });

  it('skips missing clips and says which', () => {
    // Letter Z has no clip; 12.wav is listed in pack.json but not in the zip.
    const r = callClips(fr, 'Z12', 2, (f) => f !== '12.wav');
    expect(r.clips).toEqual(['ticket.wav', 'guichet.wav', '2.wav']);
    expect(r.missing).toEqual(['letter Z', 'number 12']);
  });

  it('missing joiner is skipped', () => {
    const p = parsePack({ ...packJson('ar'), clips: { ...packJson('ar').clips, joiner: undefined } })!;
    const r = callClips(p, 'A345', 0, all);
    expect(r.clips).toEqual(['ticket.wav', 'A.wav', '300.wav', '45.wav']);
    expect(r.missing).toEqual(['joiner']);
  });
});

describe('sampleCall', () => {
  it('first active service letter by sortOrder, number 45, counter 3', () => {
    const services = [
      { code: 'C', sortOrder: 2, active: true },
      { code: 'A', sortOrder: 1, active: false },
      { code: 'B', sortOrder: 1, active: true },
    ];
    expect(sampleCall(services)).toEqual({ ticket: 'B045', counter: 3 });
    expect(sampleCall([])).toEqual({ ticket: 'A045', counter: 3 });
  });
});

describe('parsePack', () => {
  it('reads the contract example', () => {
    const p = parsePack(JSON.parse(JSON.stringify(packJson('fr'))))!;
    expect(p.lang).toBe('fr');
    expect(p.useJoiner).toBe(false);
    expect(p.hundredsFirst).toBe(true);
    expect(p.letter.A).toBe('A.wav');
  });

  it('defaults: no joiner, hundreds first', () => {
    const p = parsePack({ lang: 'en', clips: { ticket: 't.wav' } } as unknown as VoicePackJson)!;
    expect(p.useJoiner).toBe(false);
    expect(p.hundredsFirst).toBe(true);
    expect(p.number).toEqual({});
  });

  it('refuses what is not a pack', () => {
    expect(parsePack(null)).toBeNull();
    expect(parsePack({ lang: 'fr' })).toBeNull();
    expect(parsePack('fr')).toBeNull();
  });
});

describe('sampleFrom', () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  it('lists the clips of the sample call that the zip holds', async () => {
    const files = await unzip(voicePack(packJson('fr'), { without: ['3.wav'] }));
    const s = sampleFrom(files, { ticket: 'A045', counter: 3 });
    expect(s.pack.lang).toBe('fr');
    expect(s.clips).toEqual(['ticket.wav', 'A.wav', '45.wav', 'guichet.wav']);
    expect(s.missing).toEqual(['number 3']);
  });

  it('refuses a zip without a usable pack.json', () => {
    const call = { ticket: 'A045', counter: 3 };
    expect(() => sampleFrom(new Map(), call)).toThrow(SampleError);
    expect(() => sampleFrom(new Map([['pack.json', enc('{oops')]]), call)).toThrow(SampleError);
    expect(() => sampleFrom(new Map([['pack.json', enc('{"lang":"fr"}')]]), call)).toThrow(SampleError);
  });
});
