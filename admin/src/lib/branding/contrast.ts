// Contrast warnings (research R12, FR-024): WCAG 2.1 relative luminance and contrast ratio for
// a fixed list of text/background pairs of the theme. A pair below 4.5:1 is a warning that
// names both colours and the screens they are used on; it never blocks saving.
import type { setting_definition } from '$lib/api/types';

/** WCAG AA for normal text. */
export const MIN_RATIO = 4.5;

/** Text colour → the background it is drawn on (contract template keys). */
export const CONTRAST_PAIRS = [
  ['theme.text', 'theme.background'],
  ['theme.text', 'theme.surface'],
  ['theme.text_on_primary', 'theme.primary'],
  ['theme.text_on_accent', 'theme.accent'],
] as const;

/** Audiences that are screens customers see (the dashboard and server are not). */
export const SCREENS = ['display', 'kiosk', 'counter'] as const;
export type screen_t = (typeof SCREENS)[number];

export interface contrast_warning {
  fg: string;
  bg: string;
  ratio: number;
  screens: screen_t[];
}

const HEX = /^#([0-9A-Fa-f]{6})$/;

/** Relative luminance of a `#RRGGBB` colour, or null when it is not one. */
export function luminance(color: unknown): number | null {
  if (typeof color !== 'string') return null;
  const m = HEX.exec(color);
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Contrast ratio of two colours (1 to 21), or null when one is not a colour. */
export function contrast_ratio(a: unknown, b: unknown): number | null {
  const la = luminance(a);
  const lb = luminance(b);
  if (la === null || lb === null) return null;
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/** The ratio as shown: rounded down to one decimal, so 4.47 never reads as 4.5. */
export function format_ratio(ratio: number): string {
  return (Math.floor(ratio * 10) / 10).toFixed(1);
}

/** Screens both colours are used on, from the definitions' `audience`. */
function screens_of(fg: Pick<setting_definition, 'audience'> | undefined, bg: Pick<setting_definition, 'audience'> | undefined): screen_t[] {
  return SCREENS.filter((s) => (fg?.audience ?? SCREENS).includes(s) && (bg?.audience ?? SCREENS).includes(s));
}

/**
 * Every checked pair whose colours are too close. `value` gives the colour the user sees now
 * (unsaved edits first); pairs with a colour that is not valid yet are skipped.
 */
export function contrast_warnings(
  value: (key: string) => unknown,
  definitions: ReadonlyMap<string, Pick<setting_definition, 'audience'>>,
): contrast_warning[] {
  const out: contrast_warning[] = [];
  for (const [fg, bg] of CONTRAST_PAIRS) {
    const ratio = contrast_ratio(value(fg), value(bg));
    if (ratio !== null && ratio < MIN_RATIO) out.push({ fg, bg, ratio, screens: screens_of(definitions.get(fg), definitions.get(bg)) });
  }
  return out;
}
