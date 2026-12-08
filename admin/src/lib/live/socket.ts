// One WebSocket to /api/v1/ws (research R4, Principle II):
// - sends `ping` every 20 s; closes and reconnects after 45 s without any message;
// - reconnects with backoff 1, 2, 4, 8, 16, 30, 30 … s, back to 1 s after a snapshot;
// - on close asks `GET /auth/me` (browsers cannot see the upgrade status): a lost session
//   stops the socket and sends the user to sign-in.
import type { ClientMessage, ServerMessage } from '$lib/api/types';

export const PING_EVERY_MS = 20_000;
export const SILENCE_LIMIT_MS = 45_000;
export const BACKOFF_SEC = [1, 2, 4, 8, 16, 30] as const;

export type AuthCheck = () => Promise<'ok' | 'unauthorized' | 'unreachable'>;

/** The subset of the browser WebSocket the socket needs (so tests can fake it). */
export interface WebSocketLike {
  readonly readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface SocketOptions {
  url: string;
  onMessage: (msg: ServerMessage) => void;
  /** The connection was lost (or could not be made); a reconnect is scheduled. */
  onDown: () => void;
  onUnauthorized: () => void;
  checkAuth: AuthCheck;
  createSocket?: (url: string) => WebSocketLike;
}

export interface LiveSocket {
  /** Ask the server for a fresh snapshot. */
  resync(): void;
  /** Close for good (branch switch, sign-out). */
  close(): void;
  /** Delay of the next reconnect, in seconds (for tests and the badge). */
  readonly nextDelaySec: number;
}

const OPEN = 1;

export function backoffSec(attempt: number): number {
  return BACKOFF_SEC[Math.min(attempt, BACKOFF_SEC.length - 1)]!;
}

export function openSocket(opts: SocketOptions): LiveSocket {
  const create = opts.createSocket ?? ((url: string) => new WebSocket(url) as unknown as WebSocketLike);
  let ws: WebSocketLike | null = null;
  let attempt = 0;
  let stopped = false;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let silenceTimer: ReturnType<typeof setTimeout> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const send = (msg: ClientMessage) => {
    if (ws && ws.readyState === OPEN) ws.send(JSON.stringify(msg));
  };

  const clearTimers = () => {
    if (pingTimer) clearInterval(pingTimer);
    if (silenceTimer) clearTimeout(silenceTimer);
    pingTimer = silenceTimer = null;
  };

  const armSilence = () => {
    if (silenceTimer) clearTimeout(silenceTimer);
    silenceTimer = setTimeout(() => lost(), SILENCE_LIMIT_MS);
  };

  function connect() {
    if (stopped) return;
    retryTimer = null;
    const sock = create(opts.url);
    ws = sock;
    sock.onopen = () => {
      if (ws !== sock) return;
      pingTimer = setInterval(() => send({ type: 'ping' }), PING_EVERY_MS);
    };
    sock.onmessage = (ev) => {
      if (ws !== sock) return;
      armSilence();
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(ev.data)) as ServerMessage;
      } catch {
        return;
      }
      if (msg?.type === 'snapshot') attempt = 0;
      opts.onMessage(msg);
    };
    sock.onclose = () => {
      if (ws === sock) lost();
    };
    sock.onerror = () => {
      /* onclose follows */
    };
    armSilence();
  }

  /** The current socket is gone: tell the store, check the session, schedule a reconnect. */
  function lost() {
    const sock = ws;
    ws = null;
    clearTimers();
    if (sock) {
      sock.onopen = sock.onmessage = sock.onclose = sock.onerror = null;
      try {
        sock.close();
      } catch {
        /* already closed */
      }
    }
    if (stopped) return;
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
      if (!retryTimer) retryTimer = setTimeout(connect, delay);
    });
  }

  connect();

  return {
    resync: () => send({ type: 'resync' }),
    close() {
      stopped = true;
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
      const sock = ws;
      ws = null;
      clearTimers();
      if (sock) {
        sock.onopen = sock.onmessage = sock.onclose = sock.onerror = null;
        sock.close(1000, 'bye');
      }
    },
    get nextDelaySec() {
      return backoffSec(attempt);
    },
  };
}
