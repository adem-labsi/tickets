// Announcement sequence and sample (research R14): the rules of specs/001-tv-display/contracts/voice-pack.md,
// checked against the cases of the TV's own test (tv-display/tests/tst_voicepack.cpp).
import { describe, expect, it } from 'vitest';
import { call_clips, number_parts, parse_pack, sample_call, type voice_pack_json } from '../../src/lib/voice/sequence';
import { sample_from, sample_error } from '../../src/lib/voice/sample';
import { unzip } from '../../src/lib/voice/unzip';
import { pack_json, voice_pack } from '../e2e/fixtures/voice-packs';

const fr = parse_pack(pack_json('fr'))!;
const ar = parse_pack(pack_json('ar'))!;
const all = () => true;

describe('number_parts', () => {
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
    expect(number_parts(pack, n)).toEqual(parts);
  });

  it('puts the tens first when hundreds_first is false', () => {
    const p = parse_pack({ ...pack_json('ar'), numbers: { use_joiner: 'always', hundreds_first: false } })!;
    expect(number_parts(p, 345)).toEqual(['45', '@joiner', '300']);
  });

  it('speaks nothing for a negative number', () => {
    expect(number_parts(fr, -1)).toEqual([]);
  });
});

describe('call_clips', () => {
  it('A045 at counter 3: ticket, letter, number without leading zeros, counter, counter number', () => {
    expect(call_clips(fr, 'A045', 3, all).clips).toEqual(['ticket.wav', 'A.wav', '45.wav', 'guichet.wav', '3.wav']);
  });

  it('Arabic joiner in a call', () => {
    expect(call_clips(ar, 'C345', 0, all).clips).toEqual(['ticket.wav', 'C.wav', '300.wav', 'joiner.wav', '45.wav']);
  });

  it('no counter when the counter number is 0 or speak_counter is off', () => {
    expect(call_clips(fr, 'B7', 3, all, { speak_counter: false }).clips).toEqual(['ticket.wav', 'B.wav', '7.wav']);
    expect(call_clips(fr, 'B7', 0, all).clips).toEqual(['ticket.wav', 'B.wav', '7.wav']);
  });

  it('two letters, a dash and lower case are read as the TV reads them', () => {
    expect(call_clips(fr, 'ab-12', 0, all).clips).toEqual(['ticket.wav', 'A.wav', 'B.wav', '12.wav']);
  });

  it('skips missing clips and says which', () => {
    // Letter Z has no clip; 12.wav is listed in pack.json but not in the zip.
    const r = call_clips(fr, 'Z12', 2, (f) => f !== '12.wav');
    expect(r.clips).toEqual(['ticket.wav', 'guichet.wav', '2.wav']);
    expect(r.missing).toEqual(['letter Z', 'number 12']);
  });

  it('missing joiner is skipped', () => {
    const p = parse_pack({ ...pack_json('ar'), clips: { ...pack_json('ar').clips, joiner: undefined } })!;
    const r = call_clips(p, 'A345', 0, all);
    expect(r.clips).toEqual(['ticket.wav', 'A.wav', '300.wav', '45.wav']);
    expect(r.missing).toEqual(['joiner']);
  });
});

describe('sample_call', () => {
  it('first active service letter by sort_order, number 45, counter 3', () => {
    const services = [
      { code: 'C', sort_order: 2, active: true },
      { code: 'A', sort_order: 1, active: false },
      { code: 'B', sort_order: 1, active: true },
    ];
    expect(sample_call(services)).toEqual({ ticket: 'B045', counter: 3 });
    expect(sample_call([])).toEqual({ ticket: 'A045', counter: 3 });
  });
});

describe('parse_pack', () => {
  it('reads the contract example', () => {
    const p = parse_pack(JSON.parse(JSON.stringify(pack_json('fr'))))!;
    expect(p.lang).toBe('fr');
    expect(p.use_joiner).toBe(false);
    expect(p.hundreds_first).toBe(true);
    expect(p.letter.A).toBe('A.wav');
  });

  it('defaults: no joiner, hundreds first', () => {
    const p = parse_pack({ lang: 'en', clips: { ticket: 't.wav' } } as unknown as voice_pack_json)!;
    expect(p.use_joiner).toBe(false);
    expect(p.hundreds_first).toBe(true);
    expect(p.number).toEqual({});
  });

  it('refuses what is not a pack', () => {
    expect(parse_pack(null)).toBeNull();
    expect(parse_pack({ lang: 'fr' })).toBeNull();
    expect(parse_pack('fr')).toBeNull();
  });
});

describe('sample_from', () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  it('lists the clips of the sample call that the zip holds', async () => {
    const files = await unzip(voice_pack(pack_json('fr'), { without: ['3.wav'] }));
    const s = sample_from(files, { ticket: 'A045', counter: 3 });
    expect(s.pack.lang).toBe('fr');
    expect(s.clips).toEqual(['ticket.wav', 'A.wav', '45.wav', 'guichet.wav']);
    expect(s.missing).toEqual(['number 3']);
  });

  it('refuses a zip without a usable pack.json', () => {
    const call = { ticket: 'A045', counter: 3 };
    expect(() => sample_from(new Map(), call)).toThrow(sample_error);
    expect(() => sample_from(new Map([['pack.json', enc('{oops')]]), call)).toThrow(sample_error);
    expect(() => sample_from(new Map([['pack.json', enc('{"lang":"fr"}')]]), call)).toThrow(sample_error);
  });
});
