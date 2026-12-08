import { describe, expect, it } from 'vitest';
import { blocksValue, fillTokens, previewLanguages, ticketBlocks, toggleBlock, tokensOf, unknownTokens } from '../../src/lib/preview/ticket';
import { validateSetting } from '../../src/lib/settings/validate';

const options = ['logo', 'bankName', 'number', 'footer', 'qr'].map((value) => ({ value, label: { fr: value } }));
const ALLOWED = ['ticketId', 'number', 'branchCode', 'serviceCode', 'issuedAt'];

describe('ticket preview languages', () => {
  it('keeps French and English only, in order', () => {
    expect(previewLanguages(['ar', 'en', 'fr'])).toEqual(['en', 'fr']);
    expect(previewLanguages(['ar'])).toEqual(['fr']);
    expect(previewLanguages([])).toEqual(['fr']);
  });
});

describe('ticket blocks', () => {
  it('lists the printed blocks in order, then the others off', () => {
    expect(ticketBlocks(['number', 'logo'], options)).toEqual([
      { value: 'number', on: true },
      { value: 'logo', on: true },
      { value: 'bankName', on: false },
      { value: 'footer', on: false },
      { value: 'qr', on: false },
    ]);
  });

  it('drops unknown and repeated values', () => {
    expect(blocksValue(ticketBlocks(['qr', 'nope', 'qr', 'footer'], options))).toEqual(['qr', 'footer']);
    expect(ticketBlocks(undefined, options).every((b) => !b.on)).toBe(true);
  });

  it('turns a block on or off in place; the value keeps the order', () => {
    const blocks = ticketBlocks(['number', 'logo'], options);
    expect(blocksValue(toggleBlock(blocks, 'logo', false))).toEqual(['number']);
    const withQr = toggleBlock(blocks, 'qr', true);
    expect(blocksValue(withQr)).toEqual(['number', 'logo', 'qr']);
    expect(blocksValue([withQr[4]!, ...withQr.slice(0, 4)])).toEqual(['qr', 'number', 'logo']);
  });
});

describe('QR content', () => {
  it('finds tokens once each', () => {
    expect(tokensOf('{number}-{branchCode}/{number}')).toEqual(['number', 'branchCode']);
    expect(tokensOf('plain')).toEqual([]);
  });

  it('reports the tokens the definition does not offer', () => {
    expect(unknownTokens('{ticketId}|{foo}|{bar}', ALLOWED)).toEqual(['foo', 'bar']);
    expect(unknownTokens('{foo}', undefined)).toEqual([]);
  });

  it('fills known tokens and leaves unknown ones', () => {
    expect(fillTokens('{number}@{branchCode}:{foo}', { number: 'A045', branchCode: 'CTR' })).toBe('A045@CTR:{foo}');
  });

  it('is refused on save with the allowed variables listed', () => {
    const def = { key: 'ticket.qrContent', type: 'string', variables: ALLOWED } as const;
    expect(validateSetting(def, '{ticketId}-{number}')).toEqual({});
    const e = validateSetting(def, '{foo}');
    expect(e['ticket.qrContent']).toMatchObject({ key: 'issue.unknown_variable', params: { unknown: '{foo}' } });
    expect(JSON.stringify(e['ticket.qrContent'])).toContain('{serviceCode}');
  });
});
