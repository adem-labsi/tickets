// GET /events, Server-Sent Events naming the table that changed (contracts/README.md §2,
// research R4, Principle II). The stream carries no data: the store reads GET /live (or the
// page its list) when it opens and after each event.
// - on error: closes it, tells the store, asks GET /auth/me (a lost session goes to sign-in)
//   and reconnects after 1, 2, 4, 8, 16, 30, 30 … s; back to 1 s after a good read of /live.
// - the 25 s keep-alive comments do not reach scripts; a dead connection shows as an error.
import type { EventName } from '$lib/api/types';

export const BACKOFF_SEC = [1, 2, 4, 8, 16, 30] as const;

/** Every event name of the contract (events.schema.json EventName). */
export const EVENT_NAMES: readonly EventName[] = [
  'tickets', 'counters', 'services', 'priority_categories', 'branches', 'users', 'settings',
  'texts', 'assets', 'displays', 'display_commands', 'ads', 'playlists',
];

export type AuthCheck = () => Promise<'ok' | 'unauthorized' | 'unreachable'>;

/** The subset of the browser EventSource used here (so tests can fake it). */
export interface EventSourceLike {
  onopen: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  addEventListener(type: string, listener: (ev: unknown) => void): void;
  close(): void;
}

export interface EventsOptions {
  url: string;
  /** The stream is open: read the state now. */
  onOpen: () => void;
  onEvent: (name: EventName) => void;
  /** The connection was lost (or could not be made); a reconnect is scheduled. */
  onDown: () => void;
  onUnauthorized: () => void;
  checkAuth: AuthCheck;
  createSource?: (url: string) => EventSourceLike;
}

export interface LiveEvents {
  /** The state was read: the next reconnect waits 1 s again. */
  healthy(): void;
  /** Reading the state failed: drop the stream and reconnect as after an error. */
  fail(): void;
  /** Close for good (branch switch, sign-out). */
  close(): void;
  /** Delay of the next reconnect, in seconds. */
  readonly nextDelaySec: number;
}

export function backoffSec(attempt: number): number {
  return BACKOFF_SEC[Math.min(attempt, BACKOFF_SEC.length - 1)]!;
}

export function openEvents(opts: EventsOptions): LiveEvents {
  const create = opts.createSource ?? ((url: string) => new EventSource(url) as unknown as EventSourceLike);
  let source: EventSourceLike | null = null;
  let attempt = 0;
  let stopped = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Between a loss and the next connect. */
  let waiting = false;

  const drop = () => {
    const s = source;
    source = null;
    if (s) {
      s.onopen = s.onerror = null;
      s.close();
    }
  };

  function connect() {
    if (stopped) return;
    retryTimer = null;
    waiting = false;
    const s = create(opts.url);
    source = s;
    s.onopen = () => {
      if (source === s) opts.onOpen();
    };
    s.onerror = () => {
      if (source === s) lost();
    };
    for (const name of EVENT_NAMES) {
      s.addEventListener(name, () => {
        if (source === s) opts.onEvent(name);
      });
    }
  }

  /** The stream is gone: tell the store, check the session, schedule a reconnect. */
  function lost() {
    drop();
    if (stopped || waiting) return;
    waiting = true;
    opts.onDown();
    const delay = backoffSec(attempt) * 1000;
    attempt++;
    void opts.checkAuth().then((r) => {
      if (stopped) return;
      if (r === 'unauthorized') {
        stopped = true;
        opts.onUnauthorized();
        return;
      }
      retryTimer = setTimeout(connect, delay);
    });
  }

  connect();

  return {
    healthy: () => void (attempt = 0),
    fail: () => {
      if (source) lost();
    },
    close() {
      stopped = true;
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
      drop();
    },
    get nextDelaySec() {
      return backoffSec(attempt);
    },
  };
}
