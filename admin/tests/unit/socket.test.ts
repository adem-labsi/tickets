import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openSocket, type AuthCheck, type WebSocketLike } from '../../src/lib/live/socket';

class FakeSocket implements WebSocketLike {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: unknown[] = [];
  closed = false;
  onopen: WebSocketLike['onopen'] = null;
  onmessage: WebSocketLike['onmessage'] = null;
  onclose: WebSocketLike['onclose'] = null;
  onerror: WebSocketLike['onerror'] = null;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  send(d: string) {
    this.sent.push(JSON.parse(d));
  }
  close() {
    this.closed = true;
    this.readyState = 3;
  }
  // server side
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  receive(msg: object) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  drop() {
    this.readyState = 3;
    this.onclose?.({});
  }
}

const snapshot = { v: 1, type: 'snapshot', ts: '', branchId: 'b', data: {} };
const last = () => FakeSocket.all[FakeSocket.all.length - 1]!;

function setup(auth: Awaited<ReturnType<AuthCheck>> = 'ok') {
  const events: string[] = [];
  const checkAuth = vi.fn(async () => auth);
  const s = openSocket({
    url: 'ws://x/api/v1/ws?client=dashboard&branchId=b',
    createSocket: (u) => new FakeSocket(u),
    onMessage: (m) => events.push(m.type),
    onDown: () => events.push('down'),
    onUnauthorized: () => events.push('unauthorized'),
    checkAuth,
  });
  return { s, events, checkAuth };
}

/** Seconds until the next socket is created. */
async function delayUntilNextSocket(): Promise<number> {
  const before = FakeSocket.all.length;
  for (let ms = 0; ms <= 60_000; ms += 250) {
    await vi.advanceTimersByTimeAsync(ms === 0 ? 0 : 250);
    if (FakeSocket.all.length > before) return ms / 1000;
  }
  throw new Error('no reconnect');
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
});
afterEach(() => vi.useRealTimers());

describe('socket', () => {
  it('connects as a dashboard and passes messages on', () => {
    const { events } = setup();
    expect(last().url).toContain('client=dashboard');
    last().open();
    last().receive(snapshot);
    expect(events).toEqual(['snapshot']);
  });

  it('pings every 20 s', async () => {
    setup();
    last().open();
    await vi.advanceTimersByTimeAsync(19_999);
    expect(last().sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(last().sent).toEqual([{ type: 'ping' }]);
  });

  it('closes after 45 s of silence and reconnects', async () => {
    const { events } = setup();
    const first = last();
    first.open();
    await vi.advanceTimersByTimeAsync(30_000);
    first.receive({ type: 'pong', data: { serverTime: '' } });
    await vi.advanceTimersByTimeAsync(44_999);
    expect(first.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(first.closed).toBe(true);
    expect(events).toContain('down');
    expect(await delayUntilNextSocket()).toBe(1);
  });

  it('backs off 1, 2, 4, 8, 16, 30, 30 s and resets after a snapshot', async () => {
    setup();
    const delays: number[] = [];
    for (let i = 0; i < 7; i++) {
      last().drop();
      delays.push(await delayUntilNextSocket());
    }
    expect(delays).toEqual([1, 2, 4, 8, 16, 30, 30]);
    last().open();
    last().receive(snapshot);
    last().drop();
    expect(await delayUntilNextSocket()).toBe(1);
  });

  it('a lost session stops reconnecting', async () => {
    const { events, checkAuth } = setup('unauthorized');
    last().drop();
    await vi.advanceTimersByTimeAsync(0);
    expect(checkAuth).toHaveBeenCalledOnce();
    expect(events).toEqual(['down', 'unauthorized']);
    const count = FakeSocket.all.length;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(FakeSocket.all.length).toBe(count);
  });

  it('an unreachable server keeps reconnecting', async () => {
    setup('unreachable');
    last().drop();
    expect(await delayUntilNextSocket()).toBe(1);
  });

  it('close() stops everything', async () => {
    const { s, events } = setup();
    last().open();
    s.close();
    expect(last().closed).toBe(true);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(FakeSocket.all.length).toBe(1);
    expect(events).toEqual([]);
  });

  it('asks for a resync', () => {
    const { s } = setup();
    last().open();
    s.resync();
    expect(last().sent).toEqual([{ type: 'resync' }]);
  });
});
