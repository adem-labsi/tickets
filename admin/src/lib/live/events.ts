// GET /events, Server-Sent Events naming the table that changed (contracts/README.md §2,
// research R4, Principle II). The stream carries no data: the store reads GET /live (or the
// page its list) when it opens and after each event.
// - on error: closes it, tells the store, asks GET /auth/me (a lost session goes to sign-in)
//   and reconnects after 1, 2, 4, 8, 16, 30, 30 … s; back to 1 s after a good read of /live.
// - the 25 s keep-alive comments do not reach scripts; a dead connection shows as an error.
import type { event_name } from '$lib/api/types';

export const BACKOFF_SEC = [1, 2, 4, 8, 16, 30] as const;

/** Every event name of the contract (events.schema.json event_name). */
export const EVENT_NAMES: readonly event_name[] = [
  'tickets', 'counters', 'services', 'priority_categories', 'branches', 'users', 'settings',
  'texts', 'assets', 'displays', 'display_commands', 'ads', 'playlists',
];

export type auth_check = () => Promise<'ok' | 'unauthorized' | 'unreachable'>;

/** The subset of the browser EventSource used here (so tests can fake it). */
export interface event_source_like {
  onopen: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  addEventListener(type: string, listener: (ev: unknown) => void): void;
  close(): void;
}

export interface events_options {
  url: string;
  /** The stream is open: read the state now. */
  on_open: () => void;
  on_event: (name: event_name) => void;
  /** The connection was lost (or could not be made); a reconnect is scheduled. */
  on_down: () => void;
  on_unauthorized: () => void;
  check_auth: auth_check;
  create_source?: (url: string) => event_source_like;
}

export interface live_events {
  /** The state was read: the next reconnect waits 1 s again. */
  healthy(): void;
  /** Reading the state failed: drop the stream and reconnect as after an error. */
  fail(): void;
  /** Close for good (branch switch, sign-out). */
  close(): void;
  /** Delay of the next reconnect, in seconds. */
  readonly next_delay_sec: number;
}

export function backoff_sec(attempt: number): number {
  return BACKOFF_SEC[Math.min(attempt, BACKOFF_SEC.length - 1)]!;
}

export function open_events(opts: events_options): live_events {
  const create = opts.create_source ?? ((url: string) => new EventSource(url) as unknown as event_source_like);
  let source: event_source_like | null = null;
  let attempt = 0;
  let stopped = false;
  let retry_timer: ReturnType<typeof setTimeout> | null = null;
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
    retry_timer = null;
    waiting = false;
    const s = create(opts.url);
    source = s;
    s.onopen = () => {
      if (source === s) opts.on_open();
    };
    s.onerror = () => {
      if (source === s) lost();
    };
    for (const name of EVENT_NAMES) {
      s.addEventListener(name, () => {
        if (source === s) opts.on_event(name);
      });
    }
  }

  /** The stream is gone: tell the store, check the session, schedule a reconnect. */
  function lost() {
    drop();
    if (stopped || waiting) return;
    waiting = true;
    opts.on_down();
    const delay = backoff_sec(attempt) * 1000;
    attempt++;
    void opts.check_auth().then((r) => {
      if (stopped) return;
      if (r === 'unauthorized') {
        stopped = true;
        opts.on_unauthorized();
        return;
      }
      retry_timer = setTimeout(connect, delay);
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
      if (retry_timer) clearTimeout(retry_timer);
      retry_timer = null;
      drop();
    },
    get next_delay_sec() {
      return backoff_sec(attempt);
    },
  };
}
