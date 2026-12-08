// GET /events (contracts/README.md §2): table names in, reconnect with backoff, a lost session stops.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { EVENT_NAMES, openEvents, type AuthCheck, type EventSourceLike } from '../../src/lib/live/events';

class FakeSource implements EventSourceLike {
  static all: FakeSource[] = [];
  closed = false;
  onopen: EventSourceLike['onopen'] = null;
  onerror: EventSourceLike['onerror'] = null;
  listeners = new Map<string, (ev: unknown) => void>();
  constructor(readonly url: string) {
    FakeSource.all.push(this);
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

const last = () => FakeSource.all[FakeSource.all.length - 1]!;

function setup(auth: Awaited<ReturnType<AuthCheck>> = 'ok') {
  const log: string[] = [];
  const checkAuth = vi.fn(async () => auth);
  const e = openEvents({
    url: '/events',
    createSource: (u) => new FakeSource(u),
    onOpen: () => log.push('open'),
    onEvent: (n) => log.push(n),
    onDown: () => log.push('down'),
    onUnauthorized: () => log.push('unauthorized'),
    checkAuth,
  });
  return { e, log, checkAuth };
}

/** Seconds until the next stream is opened. */
async function delayUntilNextSource(): Promise<number> {
  const before = FakeSource.all.length;
  for (let ms = 0; ms <= 60_000; ms += 250) {
    await vi.advanceTimersByTimeAsync(ms === 0 ? 0 : 250);
    if (FakeSource.all.length > before) return ms / 1000;
  }
  throw new Error('no reconnect');
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeSource.all = [];
});
afterEach(() => vi.useRealTimers());

describe('events', () => {
  it('knows every event name of the contract', () => {
    const schema = JSON.parse(readFileSync(new URL('../../../contracts/events.schema.json', import.meta.url), 'utf8'));
    expect([...EVENT_NAMES].sort()).toEqual([...schema.$defs.EventName.enum].sort());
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
      delays.push(await delayUntilNextSource());
    }
    expect(delays).toEqual([1, 2, 4, 8, 16, 30, 30]);
    e.healthy();
    last().drop();
    expect(await delayUntilNextSource()).toBe(1);
  });

  it('an error closes the stream, says so once and checks the session', async () => {
    const { log, checkAuth } = setup();
    const first = last();
    first.drop();
    first.drop();
    expect(first.closed).toBe(true);
    expect(log).toEqual(['down']);
    await vi.advanceTimersByTimeAsync(0);
    expect(checkAuth).toHaveBeenCalledTimes(1);
  });

  it('a lost session stops reconnecting', async () => {
    const { log } = setup('unauthorized');
    last().drop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeSource.all).toHaveLength(1);
    expect(log).toEqual(['down', 'unauthorized']);
  });

  it('an unreachable server keeps reconnecting', async () => {
    setup('unreachable');
    last().drop();
    expect(await delayUntilNextSource()).toBe(1);
  });

  it('fail() reconnects as after an error', async () => {
    const { e, log } = setup();
    last().open();
    e.fail();
    expect(log).toEqual(['open', 'down']);
    expect(await delayUntilNextSource()).toBe(1);
  });

  it('close() stops everything; a closed stream says nothing more', async () => {
    const { e, log } = setup();
    const s = last();
    e.close();
    s.emit('tickets');
    s.drop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.closed).toBe(true);
    expect(FakeSource.all).toHaveLength(1);
    expect(log).toEqual([]);
  });
});
