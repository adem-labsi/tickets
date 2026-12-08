// WebSocket hub: snapshot on connect, per-branch event delivery, targeted messages.
//   /api/v1/ws?client=dashboard|counter&branchId=…           (session cookie)
//   /api/v1/ws?client=display&branchId=…&displayKey=…         (no auth; auto-registers)
//   /api/v1/ws?client=kiosk&branchId=…                        (no auth)
import { WebSocketServer } from 'ws';
import { sessionUser, canAccessBranch } from './http.mjs';
import { validateServerMessage, validateClientMessage } from './contracts.mjs';

const CLIENTS = ['dashboard', 'display', 'kiosk', 'counter'];

export function createHub(store, { log = () => {} } = {}) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  const clients = new Set(); // { ws, client, branchId, displayId, alive }
  const violations = [];

  function send(c, m) {
    const msg = { v: 1, type: m.type };
    if (m.id !== undefined) msg.id = m.id;
    msg.ts = m.ts ?? new Date().toISOString();
    msg.branchId = c.branchId;
    msg.data = m.data;
    const r = validateServerMessage(msg);
    if (!r.ok) {
      violations.push({ type: msg.type, errors: r.errors });
      console.error(`[contract] invalid ${msg.type}: ${r.errors}`);
    }
    if (c.ws.readyState === c.ws.OPEN) c.ws.send(JSON.stringify(msg));
  }
  const branchOf = (c) => store.branches.get(c.branchId);
  const sendSnapshot = (c) => send(c, { type: 'snapshot', data: branchOf(c).snapshot(c.client, c.displayId) });

  store.on('event', (e) => {
    log(`#${e.id} ${e.branchId} ${e.type}`);
    for (const c of clients) {
      if (c.branchId !== e.branchId) continue;
      let data = e.data;
      if (e.type === 'settings.changed') {
        const effective = c.client === 'display'
          ? store.displaySettings(c.branchId, branchOf(c).displays.get(c.displayId))
          : store.effectiveSettings(c.client, c.branchId);
        data = { keys: e.data.keys, effective };
      } else if (e.type === 'texts.changed') {
        data = { keys: e.data.keys, effective: store.effectiveTexts(c.client, c.branchId) };
      }
      send(c, { ...e, data });
    }
  });

  store.on('targeted', (e) => {
    log(`→ ${e.branchId} ${e.to.client}${e.to.displayId ? ':' + e.to.displayId : ''} ${e.type}`);
    for (const c of clients) {
      if (c.branchId !== e.branchId || c.client !== e.to.client) continue;
      if (e.to.displayId && c.displayId !== e.to.displayId) continue;
      send(c, { type: e.type, ts: e.ts, data: e.data });
    }
  });

  function handleUpgrade(req, socket, head) {
    const url = new URL(req.url, 'http://x');
    const client = url.searchParams.get('client');
    let branchId = url.searchParams.get('branchId');
    const reject = (status, text) => {
      socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      socket.destroy();
    };
    if (!CLIENTS.includes(client)) return reject(400, 'Bad Request');
    if (!branchId && store.branches.size === 1) branchId = store.branches.keys().next().value;
    const branch = store.branches.get(branchId);
    if (!branch) return reject(400, 'Bad Request');

    let displayId = null;
    if (client === 'dashboard' || client === 'counter') {
      const user = sessionUser(store, req);
      if (!user) return reject(401, 'Unauthorized');
      if (!canAccessBranch(user, branchId)) return reject(403, 'Forbidden');
    } else if (client === 'display') {
      const key = url.searchParams.get('displayKey');
      if (!key) return reject(400, 'Bad Request');
      const [other] = store.displayByKey(key);
      if (other && other.id !== branchId) return reject(409, 'Conflict'); // key already registered in another branch
      displayId = branch.registerDisplay({ key, name: req.headers['x-device-name'], appVersion: req.headers['x-app-version'] }).id;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      const c = { ws, client, branchId, displayId, alive: true };
      clients.add(c);
      log(`+ ${branchId} ${client}${displayId ? ':' + displayId : ''} (${clients.size} connected)`);
      sendSnapshot(c);
      if (displayId) branch.setDisplayStatus(displayId, 'online', req.headers['x-app-version']);

      ws.on('pong', () => (c.alive = true));
      ws.on('message', (raw) => {
        let msg;
        try {
          msg = JSON.parse(raw.toString());
        } catch {
          return send(c, { type: 'error', data: { code: 'invalid_json', message: 'message is not JSON' } });
        }
        const r = validateClientMessage(msg);
        if (!r.ok) return send(c, { type: 'error', data: { code: 'invalid_message', message: r.errors } });
        if (msg.type === 'resync') sendSnapshot(c);
        else if (msg.type === 'ping') send(c, { type: 'pong', data: { ...(msg.data?.nonce && { nonce: msg.data.nonce }), serverTime: new Date().toISOString() } });
      });
      ws.on('close', () => {
        clients.delete(c);
        log(`- ${branchId} ${client}${displayId ? ':' + displayId : ''} (${clients.size} connected)`);
        if (displayId && ![...clients].some((x) => x.displayId === displayId)) branchOf(c)?.setDisplayStatus(displayId, 'offline');
      });
    });
  }

  const heartbeat = setInterval(() => {
    for (const c of clients) {
      if (!c.alive) {
        c.ws.terminate();
        continue;
      }
      c.alive = false;
      c.ws.ping();
    }
  }, 20_000);
  heartbeat.unref();

  return {
    handleUpgrade,
    violations,
    clients,
    /** Per-display settings changed: send that display a fresh snapshot */
    refreshDisplay(displayId) {
      for (const c of clients) if (c.displayId === displayId) sendSnapshot(c);
    },
    disconnectDisplay(displayId) {
      for (const c of clients) if (c.displayId === displayId) c.ws.close(4001, 'display removed');
    },
    close() {
      clearInterval(heartbeat);
      for (const c of clients) c.ws.terminate();
      wss.close();
    },
  };
}
