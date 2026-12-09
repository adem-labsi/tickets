import { describe, expect, it } from 'vitest';
import { asset_url, catalog_text, color, paper_mm, paper_px, sample_call, theme_draft, ticket_langs } from '../../src/lib/preview/model';

const svc = (id: string, code: string, sort_order: number, active = true) => ({ id, code, sort_order, active, name: { fr: id } }) as never;
const ctr = (id: string, number: number, service_ids: string[], active = true) => ({ id, number, service_ids, active }) as never;

describe('preview model', () => {
  it('takes the sample call from the first active service and its first counter', () => {
    const services = [svc('svc_b', 'B', 1), svc('svc_x', 'X', 0, false), svc('svc_a', 'A', 2)];
    const counters = [ctr('c4', 4, ['svc_b']), ctr('c2', 2, ['svc_b']), ctr('c1', 1, ['svc_a'])];
    expect(sample_call(services, counters)).toMatchObject({ number: 'B045', counter_number: 2 });
    expect(sample_call(services, counters).service).toMatchObject({ id: 'svc_b' });
    expect(sample_call([], [])).toEqual({ number: 'A045', service: null, counter_number: 3 });
  });

  it('draws paper at its real width', () => {
    expect(paper_px(25.4)).toBeCloseTo(96, 10);
    expect(Math.round(paper_px(80))).toBe(302);
    expect(paper_mm('58')).toBe(58);
    expect(paper_mm('xx')).toBe(80);
  });

  it('never prints Arabic', () => {
    expect(ticket_langs(['ar', 'en'])).toEqual(['en']);
    expect(ticket_langs(['ar'])).toEqual(['fr']);
    expect(ticket_langs(undefined)).toEqual(['fr']);
    expect(ticket_langs(['fr', 'en'])).toEqual(['fr', 'en']);
  });

  it('fills catalog placeholders and finds asset URLs', () => {
    expect(catalog_text({ 'kiosk.people_waiting': { fr: '{count} en attente', en: '', ar: '' } } as never, 'kiosk.people_waiting', 'fr', { count: 4 })).toBe('4 en attente');
    expect(catalog_text({} as never, 'missing', 'fr')).toBe('');
    expect(asset_url([{ id: 'a', url: '/f/a' }] as never, 'a')).toBe('/f/a');
    expect(asset_url([], null)).toBeNull();
  });

  it('keeps the look keys of the draft, and falls back on colours being typed', () => {
    const v = (k: string) => ({ 'theme.primary': '#FF0000', 'brand.name': { fr: 'B' }, 'kiosk.template': 'grid' })[k];
    expect(theme_draft(['theme.primary', 'brand.name', 'kiosk.template'], v)).toEqual({ 'theme.primary': '#FF0000', 'brand.name': { fr: 'B' } });
    expect(color('#12', '#000000')).toBe('#000000');
  });
});
