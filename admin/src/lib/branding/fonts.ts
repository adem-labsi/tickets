// The bank's fonts in the previews (research R11): each font asset is loaded once with the
// FontFace API under a family name of its own (`bq-preview-<asset id>`), which only the
// preview styles use, so the dashboard's own text never changes font.
import type { asset } from '$lib/api/types';

const loaded = new Map<number, Promise<string | null>>();

/** CSS family name of a font asset in the previews. */
export const preview_family = (asset_id: number): string => `bq-preview-${String(asset_id).replace(/[^A-Za-z0-9_-]/g, '_')}`;

/**
 * Load a font asset; resolves with its family name, or null when it is not a font or cannot be
 * read (the preview then uses the dashboard's font).
 */
export function load_preview_font(asset: Pick<asset, 'id' | 'kind' | 'url'> | null | undefined): Promise<string | null> {
  if (!asset || asset.kind !== 'font' || typeof FontFace === 'undefined' || typeof document === 'undefined') return Promise.resolve(null);
  let p = loaded.get(asset.id);
  if (!p) {
    const family = preview_family(asset.id);
    const face = new FontFace(family, `url(${JSON.stringify(asset.url)})`);
    p = face.load().then(
      (f) => {
        document.fonts.add(f);
        return family;
      },
      () => {
        loaded.delete(asset.id); // a later preview tries again
        return null;
      },
    );
    loaded.set(asset.id, p);
  }
  return p;
}

/** `font-family` value for preview text: the bank's font first when loaded, then the dashboard's. */
export function font_stack(...families: (string | null | undefined)[]): string {
  return [...families.filter((f): f is string => !!f).map((f) => `"${f}"`), 'var(--font)'].join(', ');
}
