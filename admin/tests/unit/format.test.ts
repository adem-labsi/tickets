import { describe, expect, it } from 'vitest';
import { formatDate, formatDateTime, formatDayMonth, formatDuration, formatTime, isoDate } from '../../src/lib/time/format';

const ARABIC_INDIC = /[٠-٩۰-۹]/;
const instant = '2026-12-08T08:05:09Z'; // 09:05 in Algiers (UTC+1)

describe('format', () => {
  it('shows times in the branch timezone, not the browser one', () => {
    expect(formatTime(instant, 'Africa/Algiers', 'fr')).toBe('09:05');
    expect(formatTime(instant, 'UTC', 'fr')).toBe('08:05');
    expect(formatTime(instant, 'Africa/Algiers', 'en', true)).toBe('09:05:09');
  });

  it('keeps Latin digits in Arabic', () => {
    for (const s of [formatTime(instant, 'Africa/Algiers', 'ar'), formatDate(instant, 'Africa/Algiers', 'ar'), formatDuration(3900, 'ar')]) {
      expect(s).not.toMatch(ARABIC_INDIC);
      expect(s).toMatch(/[0-9]/);
    }
    expect(formatTime(instant, 'Africa/Algiers', 'ar')).toContain('09:05');
  });

  it('formats dates', () => {
    expect(formatDate(instant, 'Africa/Algiers', 'fr')).toBe('08/12/2026');
    expect(formatDateTime(instant, 'Africa/Algiers', 'fr')).toBe('08/12/2026 09:05');
    expect(formatDayMonth('2026-12-08T23:30:00Z', 'Africa/Algiers', 'fr')).toBe('09/12');
    expect(formatDayMonth(instant, 'Africa/Algiers', 'ar')).not.toMatch(ARABIC_INDIC);
  });

  it('gives the server date in a timezone', () => {
    expect(isoDate('2026-12-08T23:30:00Z', 'Africa/Algiers')).toBe('2026-12-09');
    expect(isoDate('2026-12-08T23:30:00Z', 'UTC')).toBe('2026-12-08');
  });

  it('formats durations', () => {
    expect(formatDuration(45, 'en')).toMatch(/^45\s?s/);
    expect(formatDuration(12 * 60 + 10, 'fr')).toMatch(/^12\s?min/);
    expect(formatDuration(3900, 'fr')).toMatch(/^1\s?h 05\s?min/);
    expect(formatDuration(-3, 'en')).toMatch(/^0\s?s/);
  });
});
