import { describe, expect, it } from 'vitest';
import { create_server_clock } from '../../src/lib/time/server_clock';

describe('server_clock', () => {
  it('uses local time until the server is heard', () => {
    let local = 1_000_000;
    const c = create_server_clock(() => local);
    expect(c.known()).toBe(false);
    expect(c.now()).toBe(1_000_000);
  });

  it('follows a server one hour ahead (snapshot / pong)', () => {
    let local = Date.parse('2026-12-08T09:00:00Z');
    const c = create_server_clock(() => local);
    c.update('2026-12-08T10:00:00Z');
    expect(c.offset_ms()).toBe(3_600_000);
    local += 5_000;
    expect(new Date(c.now()).toISOString()).toBe('2026-12-08T10:00:05.000Z');
    expect(c.known()).toBe(true);
  });

  it('splits the round trip of GET /health', () => {
    const c = create_server_clock(() => 0);
    // request left at local 1000, answer at local 1400; server said 5200 → server = local + 4000
    c.update(5_200, 1_400, 1_000);
    expect(c.offset_ms()).toBe(4_000);
  });

  it('ignores an unreadable time', () => {
    const c = create_server_clock(() => 0);
    c.update('not a date');
    expect(c.known()).toBe(false);
  });
});
