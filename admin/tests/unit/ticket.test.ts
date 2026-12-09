import { describe, expect, it } from 'vitest';
import { blocks_value, fill_tokens, preview_languages, ticket_blocks, toggle_block, tokens_of, unknown_tokens } from '../../src/lib/preview/ticket';
import { validate_setting } from '../../src/lib/settings/validate';

const options = ['logo', 'bankName', 'number', 'footer', 'qr'].map((value) => ({ value, label: { fr: value } }));
const ALLOWED = ['ticketId', 'number', 'branchCode', 'serviceCode', 'issuedAt'];

describe('ticket preview languages', () => {
  it('keeps French and English only, in order', () => {
    expect(preview_languages(['ar', 'en', 'fr'])).toEqual(['en', 'fr']);
    expect(preview_languages(['ar'])).toEqual(['fr']);
    expect(preview_languages([])).toEqual(['fr']);
  });
});

describe('ticket blocks', () => {
  it('lists the printed blocks in order, then the others off', () => {
    expect(ticket_blocks(['number', 'logo'], options)).toEqual([
      { value: 'number', on: true },
      { value: 'logo', on: true },
      { value: 'bankName', on: false },
      { value: 'footer', on: false },
      { value: 'qr', on: false },
    ]);
  });

  it('drops unknown and repeated values', () => {
    expect(blocks_value(ticket_blocks(['qr', 'nope', 'qr', 'footer'], options))).toEqual(['qr', 'footer']);
    expect(ticket_blocks(undefined, options).every((b) => !b.on)).toBe(true);
  });

  it('turns a block on or off in place; the value keeps the order', () => {
    const blocks = ticket_blocks(['number', 'logo'], options);
    expect(blocks_value(toggle_block(blocks, 'logo', false))).toEqual(['number']);
    const with_qr = toggle_block(blocks, 'qr', true);
    expect(blocks_value(with_qr)).toEqual(['number', 'logo', 'qr']);
    expect(blocks_value([with_qr[4]!, ...with_qr.slice(0, 4)])).toEqual(['qr', 'number', 'logo']);
  });
});

describe('QR content', () => {
  it('finds tokens once each', () => {
    expect(tokens_of('{number}-{branchCode}/{number}')).toEqual(['number', 'branchCode']);
    expect(tokens_of('plain')).toEqual([]);
  });

  it('reports the tokens the definition does not offer', () => {
    expect(unknown_tokens('{ticketId}|{foo}|{bar}', ALLOWED)).toEqual(['foo', 'bar']);
    expect(unknown_tokens('{foo}', undefined)).toEqual([]);
  });

  it('fills known tokens and leaves unknown ones', () => {
    expect(fill_tokens('{number}@{branchCode}:{foo}', { number: 'A045', branchCode: 'CTR' })).toBe('A045@CTR:{foo}');
  });

  it('is refused on save with the allowed variables listed', () => {
    const def = { key: 'ticket.qr_content', type: 'string', variables: ALLOWED } as const;
    expect(validate_setting(def, '{ticketId}-{number}')).toEqual({});
    const e = validate_setting(def, '{foo}');
    expect(e['ticket.qr_content']).toMatchObject({ key: 'issue.unknown_variable', params: { unknown: '{foo}' } });
    expect(JSON.stringify(e['ticket.qr_content'])).toContain('{serviceCode}');
  });
});
