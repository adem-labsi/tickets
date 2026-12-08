// Live updates as in the Go API (contracts README §2): GET /events is a Server-Sent Events
// stream whose events are named after the table that changed, with empty data; clients read
// GET /live again. A display is online while its /events?monitor=<displayKey> stream is open.
// Commands for a display wait here until its next /live read.
import { validateLive } from './contracts.mjs';
import { newId } from './state.mjs';

export const TABLES = ['tickets', 'counters', 'services', 'priority_categories', 'branches', 'users', 'settings', 'texts', 'assets', 'displays', 'display_commands', 'ads', 'playlists'];

/** Store event type → table it changed. */
const TABLE_OF_EVENT = {
  'queue.updated': 'tickets',
  'day.closed': 'tickets',
  'counter.updated': 'counters',
  'settings.changed': 'settings',
  'texts.changed': 'texts',
  'assets.changed': 'assets',
  'playlist.changed': 'playlists',
  'display.status': 'displays',
  'display.command': 'display_commands',
};
const tableOfEvent = (type) => (type.startsWith('ticket.') ? 'tickets' : TABLE_OF_EVENT[type]);

/** Table a successful REST change touched, from its path (`/counters/c1/open` → counters). */
const TABLE_OF_PATH = {
  branches: 'branches', services: 'services', 'priority-categories': 'priority_categories', counters: 'counters', tickets: 'tickets',
  users: 'users', settings: 'settings', texts: 'texts', displays: 'displays', ads: 'ads', playlists: 'playlists', assets: 'assets',
  'client-profile': 'services',
};
export const tableOfPath = (path) => TABLE_OF_PATH[path.split('/')[1]] ?? null;

const KEEP_ALIVE_MS = 25_000;

export function createHub(store, { log = () => {} } = {}) {
  const streams = new Set(); // { res, monitor }
  const monitors = new Map(); // displayKey → number of open streams
  const pending = new Map(); // displayId → [PendingCommand]
  const violations = [];
  let queued = new Set();
  let flushScheduled = false;

  /** Name a table on every stream; names of one tick go out together, each once. */
  function notify(...tables) {
    for (const t of tables) if (t) queued.add(t);
    if (flushScheduled || !queued.size) return;
    flushScheduled = true;
    setImmediate(() => {
      flushScheduled = false;
      const names = [...queued];
      queued = new Set();
      log(`! ${names.join(' ')} (${streams.size} streams)`);
      for (const s of streams) for (const n of names) s.res.write(`event: ${n}\ndata:\n\n`);
    });
  }

  store.on('event', (e) => notify(tableOfEvent(e.type)));
  store.on('targeted', (e) => {
    if (e.type === 'display.command') {
      const list = pending.get(e.data.displayId) ?? [];
      list.push({ id: newId('cmd'), command: e.data.command, args: e.data.args ?? {}, issuedAt: e.ts });
      pending.set(e.data.displayId, list);
    }
    notify(tableOfEvent(e.type));
  });

  const displayByKey = (key) => {
    for (const b of store.branches.values()) for (const d of b.displays.values()) if (d.key === key) return [b, d];
    return [null, null];
  };
  const isMonitored = (key) => (monitors.get(key) ?? 0) > 0;

  /** GET /events[?monitor=<displayKey>]: the response stays open. */
  function openStream(req, res, monitor) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'x-accel-buffering': 'no', connection: 'keep-alive' });
    res.write(': connected\n\n');
    const s = { res, monitor };
    streams.add(s);
    const keepAlive = setInterval(() => res.write(': keep-alive\n\n'), KEEP_ALIVE_MS);
    keepAlive.unref();
    if (monitor) {
      monitors.set(monitor, (monitors.get(monitor) ?? 0) + 1);
      const [b, d] = displayByKey(monitor);
      if (b && d.status !== 'online') b.setDisplayStatus(d.id, 'online', req.headers['x-app-version']);
    }
    log(`+ stream${monitor ? ' ' + monitor : ''} (${streams.size} open)`);
    req.on('close', () => {
      clearInterval(keepAlive);
      streams.delete(s);
      if (monitor) {
        const left = (monitors.get(monitor) ?? 1) - 1;
        if (left > 0) monitors.set(monitor, left);
        else {
          monitors.delete(monitor);
          const [b, d] = displayByKey(monitor);
          if (b) b.setDisplayStatus(d.id, 'offline');
        }
      }
      log(`- stream${monitor ? ' ' + monitor : ''} (${streams.size} open)`);
    });
  }

  /** GET /live for one client of one branch; a display is registered first and takes its commands. */
  function live(branch, client, { displayKey, name, appVersion } = {}) {
    let displayId = null;
    if (client === 'display') {
      const known = branch.displays.size;
      const d = branch.registerDisplay({ key: displayKey, name, appVersion });
      displayId = d.id;
      if (branch.displays.size !== known) notify('displays');
      if (isMonitored(displayKey) && d.status !== 'online') branch.setDisplayStatus(d.id, 'online', appVersion);
    }
    const { lastEventId, ...data } = branch.snapshot(client, displayId);
    if (displayId) {
      data.commands = pending.get(displayId) ?? [];
      pending.delete(displayId);
    }
    const r = validateLive(data);
    if (!r.ok) {
      violations.push({ type: `live:${client}`, errors: r.errors });
      console.error(`[contract] invalid /live (${client}): ${r.errors}`);
    }
    return data;
  }

  return {
    notify,
    openStream,
    live,
    violations,
    streams,
    /** After the mock is reset: no command waits, and every table changed. */
    reset() {
      pending.clear();
      notify(...TABLES);
    },
    /** Commands of a display that was removed are dropped with it. */
    forgetDisplay(displayId) {
      pending.delete(displayId);
    },
    /** Cut every open stream, as a network drop would (clients reconnect). */
    dropStreams() {
      const n = streams.size;
      for (const s of [...streams]) s.res.destroy();
      return n;
    },
    close() {
      for (const s of streams) s.res.end();
      streams.clear();
    },
  };
}
