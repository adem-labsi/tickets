// The server clock is the only time reference (no NTP, contract README §2.8, research R7).
// offset = server_time − local time, from snapshot.server_time, pong.server_time or GET /health.

export interface server_clock {
  /** Server time in ms since the epoch. */
  now(): number;
  offset_ms(): number;
  /** True once any server time was seen. */
  known(): boolean;
  /**
   * Take a server time. With `sent_at` (local time when the request left), the round trip is
   * split in two, as for GET /health; without it (snapshot, pong) the message is taken as fresh.
   */
  update(server_time: string | number, received_at?: number, sent_at?: number): void;
}

export function create_server_clock(local_now: () => number = () => Date.now()): server_clock {
  let offset = 0;
  let seen = false;
  return {
    now: () => local_now() + offset,
    offset_ms: () => offset,
    known: () => seen,
    update(server_time, received_at = local_now(), sent_at) {
      const server = typeof server_time === 'number' ? server_time : Date.parse(server_time);
      if (!Number.isFinite(server)) return;
      const local = sent_at === undefined ? received_at : sent_at + (received_at - sent_at) / 2;
      offset = server - local;
      seen = true;
    },
  };
}

/** The app-wide clock. */
export const server_clock = create_server_clock();
