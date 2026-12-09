import { describe, expect, it } from 'vitest';
import { assetUrl, catalogText, color, paperMm, paperPx, sampleCall, themeDraft, ticketLangs } from '../../src/lib/preview/model';

const svc = (id: string, code: string, sortOrder: number, active = true) => ({ id, code, sortOrder, active, name: { fr: id } }) as never;
const ctr = (id: string, number: number, serviceIds: string[], active = true) => ({ id, number, serviceIds, active }) as never;

describe('preview model', () => {
  it('takes the sample call from the first active service and its first counter', () => {
    const services = [svc('svc_b', 'B', 1), svc('svc_x', 'X', 0, false), svc('svc_a', 'A', 2)];
    const counters = [ctr('c4', 4, ['svc_b']), ctr('c2', 2, ['svc_b']), ctr('c1', 1, ['svc_a'])];
    expect(sampleCall(services, counters)).toMatchObject({ number: 'B045', counterNumber: 2 });
    expect(sampleCall(services, counters).service).toMatchObject({ id: 'svc_b' });
    expect(sampleCall([], [])).toEqual({ number: 'A045', service: null, counterNumber: 3 });
  });

  it('draws paper at its real width', () => {
    expect(paperPx(25.4)).toBeCloseTo(96, 10);
    expect(Math.round(paperPx(80))).toBe(302);
    expect(paperMm('58')).toBe(58);
    expect(paperMm('xx')).toBe(80);
  });

  it('never prints Arabic', () => {
    expect(ticketLangs(['ar', 'en'])).toEqual(['en']);
    expect(ticketLangs(['ar'])).toEqual(['fr']);
    expect(ticketLangs(undefined)).toEqual(['fr']);
    expect(ticketLangs(['fr', 'en'])).toEqual(['fr', 'en']);
  });

  it('fills catalog placeholders and finds asset URLs', () => {
    expect(catalogText({ 'kiosk.peopleWaiting': { fr: '{count} en attente', en: '', ar: '' } } as never, 'kiosk.peopleWaiting', 'fr', { count: 4 })).toBe('4 en attente');
    expect(catalogText({} as never, 'missing', 'fr')).toBe('');
    expect(assetUrl([{ id: 'a', url: '/f/a' }] as never, 'a')).toBe('/f/a');
    expect(assetUrl([], null)).toBeNull();
  });

  it('keeps the look keys of the draft, and falls back on colours being typed', () => {
    const v = (k: string) => ({ 'theme.primary': '#FF0000', 'brand.name': { fr: 'B' }, 'kiosk.template': 'grid' })[k];
    expect(themeDraft(['theme.primary', 'brand.name', 'kiosk.template'], v)).toEqual({ 'theme.primary': '#FF0000', 'brand.name': { fr: 'B' } });
    expect(color('#12', '#000000')).toBe('#000000');
  });
});
