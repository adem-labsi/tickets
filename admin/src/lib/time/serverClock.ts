// The server clock is the only time reference (no NTP, contract README §2.8, research R7).
// offset = serverTime − local time, from snapshot.serverTime, pong.serverTime or GET /health.

export interface ServerClock {
  /** Server time in ms since the epoch. */
  now(): number;
  offsetMs(): number;
  /** True once any server time was seen. */
  known(): boolean;
  /**
   * Take a server time. With `sentAt` (local time when the request left), the round trip is
   * split in two, as for GET /health; without it (snapshot, pong) the message is taken as fresh.
   */
  update(serverTime: string | number, receivedAt?: number, sentAt?: number): void;
}

export function createServerClock(localNow: () => number = () => Date.now()): ServerClock {
  let offset = 0;
  let seen = false;
  return {
    now: () => localNow() + offset,
    offsetMs: () => offset,
    known: () => seen,
    update(serverTime, receivedAt = localNow(), sentAt) {
      const server = typeof serverTime === 'number' ? serverTime : Date.parse(serverTime);
      if (!Number.isFinite(server)) return;
      const local = sentAt === undefined ? receivedAt : sentAt + (receivedAt - sentAt) / 2;
      offset = server - local;
      seen = true;
    },
  };
}

/** The app-wide clock. */
export const serverClock = createServerClock();
