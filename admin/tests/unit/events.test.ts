// GET /events (contracts/README.md §2): table names in, reconnect with backoff, a lost session stops.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { EVENT_NAMES, open_events, type auth_check, type event_source_like } from '../../src/lib/live/events';

class fake_source implements event_source_like {
  static all: fake_source[] = [];
  closed = false;
  onopen: event_source_like['onopen'] = null;
  onerror: event_source_like['onerror'] = null;
  listeners = new Map<string, (ev: unknown) => void>();
  constructor(readonly url: string) {
    fake_source.all.push(this);
  }
  addEventListener(type: string, fn: (ev: unknown) => void) {
    this.listeners.set(type, fn);
  }
  close() {
    this.closed = true;
  }
  // server side
  open() {
    this.onopen?.({});
  }
  emit(name: string) {
    this.listeners.get(name)?.({ data: '' });
  }
  drop() {
    this.onerror?.({});
  }
}

const last = () => fake_source.all[fake_source.all.length - 1]!;

function setup(auth: Awaited<ReturnType<auth_check>> = 'ok') {
  const log: string[] = [];
  const check_auth = vi.fn(async () => auth);
  const e = open_events({
    url: '/events',
    create_source: (u) => new fake_source(u),
    on_open: () => log.push('open'),
    on_event: (n) => log.push(n),
    on_down: () => log.push('down'),
    on_unauthorized: () => log.push('unauthorized'),
    check_auth,
  });
  return { e, log, check_auth };
}

/** Seconds until the next stream is opened. */
async function delay_until_next_source(): Promise<number> {
  const before = fake_source.all.length;
  for (let ms = 0; ms <= 60_000; ms += 250) {
    await vi.advanceTimersByTimeAsync(ms === 0 ? 0 : 250);
    if (fake_source.all.length > before) return ms / 1000;
  }
  throw new Error('no reconnect');
}

beforeEach(() => {
  vi.useFakeTimers();
  fake_source.all = [];
});
afterEach(() => vi.useRealTimers());

describe('events', () => {
  it('knows every event name of the contract', () => {
    const schema = JSON.parse(readFileSync(new URL('../../../contracts/events.schema.json', import.meta.url), 'utf8'));
    expect([...EVENT_NAMES].sort()).toEqual([...schema.$defs.event_name.enum].sort());
  });

  it('opens /events and passes the open and the table names on', () => {
    const { log } = setup();
    expect(last().url).toBe('/events');
    last().open();
    last().emit('tickets');
    last().emit('settings');
    last().emit('not_a_table');
    expect(log).toEqual(['open', 'tickets', 'settings']);
  });

  it('backs off 1, 2, 4, 8, 16, 30, 30 s and back to 1 s once the state was read', async () => {
    const { e } = setup();
    const delays: number[] = [];
    for (let i = 0; i < 7; i++) {
      last().drop();
      delays.push(await delay_until_next_source());
    }
    expect(delays).toEqual([1, 2, 4, 8, 16, 30, 30]);
    e.healthy();
    last().drop();
    expect(await delay_until_next_source()).toBe(1);
  });

  it('an error closes the stream, says so once and checks the session', async () => {
    const { log, check_auth } = setup();
    const first = last();
    first.drop();
    first.drop();
    expect(first.closed).toBe(true);
    expect(log).toEqual(['down']);
    await vi.advanceTimersByTimeAsync(0);
    expect(check_auth).toHaveBeenCalledTimes(1);
  });

  it('a lost session stops reconnecting', async () => {
    const { log } = setup('unauthorized');
    last().drop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fake_source.all).toHaveLength(1);
    expect(log).toEqual(['down', 'unauthorized']);
  });

  it('an unreachable server keeps reconnecting', async () => {
    setup('unreachable');
    last().drop();
    expect(await delay_until_next_source()).toBe(1);
  });

  it('fail() reconnects as after an error', async () => {
    const { e, log } = setup();
    last().open();
    e.fail();
    expect(log).toEqual(['open', 'down']);
    expect(await delay_until_next_source()).toBe(1);
  });

  it('close() stops everything; a closed stream says nothing more', async () => {
    const { e, log } = setup();
    const s = last();
    e.close();
    s.emit('tickets');
    s.drop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.closed).toBe(true);
    expect(fake_source.all).toHaveLength(1);
    expect(log).toEqual([]);
  });
});
