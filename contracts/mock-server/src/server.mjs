#!/usr/bin/env node
// Bank Queue mock server: REST + WebSocket, in memory, two seeded branches.
//   node src/server.mjs [--port 8080] [--speed 10] [--no-sim] [--quiet]
import { createServer } from 'node:http';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { Store, ApiError, bad } from './state.mjs';
import { seed, DEV_DISPLAYS } from './seed.mjs';
import { createApi, DEMO_PASSWORD } from './http.mjs';
import { createHub } from './ws.mjs';
import { createSimulator } from './simulator.mjs';

export async function startServer({ port = 8080, host = '0.0.0.0', speed = 10, sim = true, quiet = false, historyDays = 14 } = {}) {
  const log = quiet ? () => {} : (m) => console.log(`${new Date().toISOString().slice(11, 19)} ${m}`);
  const store = new Store({ speed });
  seed(store, { historyDays });
  const hub = createHub(store, { log });
  let simulator = createSimulator(store, { speed, log });

  const mockControls = {
    info: () => ({
      simulator: { running: simulator.running, speed: simulator.speed },
      branches: [...store.branches.values()].map((b) => ({ id: b.id, code: b.code, counters: b.counters.size })),
      displays: DEV_DISPLAYS,
      demoPassword: DEMO_PASSWORD,
      users: [...store.users.values()].map((u) => `${u.username} (${u.role}${u.branchIds.length ? ' @ ' + u.branchIds.join(',') : ''})`),
      lastEventId: store.eventId,
      connected: hub.clients.size,
    }),
    sim({ running, speed: s }) {
      if (s !== undefined && (typeof s !== 'number' || s <= 0)) throw bad('speed', 'out_of_range', 'speed must be a positive number', { min: 0 });
      if (s) {
        simulator.stop();
        store.speed = s;
        simulator = createSimulator(store, { speed: s, log });
        if (running !== false) simulator.start();
      }
      if (running === true) simulator.start();
      if (running === false) simulator.stop();
      return { running: simulator.running, speed: simulator.speed };
    },
    /** Fire `count` calls within `withinSec` seconds across a branch's open counters (tests the display's call queue). */
    burst({ count = 20, withinSec = 5, branchId = 'br_central' } = {}) {
      const b = store.branch(branchId);
      const open = [...b.counters.values()].filter((c) => c.status === 'open');
      if (!open.length) throw new ApiError(409, 'no_open_counter', 'open a counter first');
      for (let i = 0; i < count; i++) {
        setTimeout(() => {
          const c = open[i % open.length];
          const cur = c.currentTicketId && b.tickets.get(c.currentTicketId);
          if (cur?.status === 'called') b.start(c.id);
          if (!c.serviceIds.some((s) => b.waitingIn(s).length)) b.issue({ serviceId: c.serviceIds[0] });
          b.callNext(c.id);
        }, (i * withinSec * 1000) / count);
      }
      return { scheduled: count, withinSec, branchId };
    },
    reset() {
      const wasRunning = simulator.running;
      simulator.stop();
      store.reset();
      seed(store, { historyDays });
      if (wasRunning) simulator.start();
      return { reset: true };
    },
  };

  const api = createApi(store, hub, { mockControls });
  const server = createServer((req, res) => api(req, res));
  server.on('upgrade', (req, socket, head) => {
    if (new URL(req.url, 'http://x').pathname === '/api/v1/ws') hub.handleUpgrade(req, socket, head);
    else socket.destroy();
  });

  await new Promise((resolve) => server.listen(port, host, resolve));
  const actualPort = server.address().port;
  if (sim) simulator.start();

  return {
    url: `http://127.0.0.1:${actualPort}`,
    port: actualPort,
    store,
    hub,
    get simulator() {
      return simulator;
    },
    async close() {
      simulator.stop();
      hub.close();
      store.reset();
      await new Promise((r) => server.close(r));
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      port: { type: 'string', default: process.env.PORT ?? '8080' },
      speed: { type: 'string', default: '10' },
      'no-sim': { type: 'boolean', default: false },
      quiet: { type: 'boolean', default: false },
    },
  });
  const s = await startServer({ port: Number(values.port), speed: Number(values.speed), sim: !values['no-sim'], quiet: values.quiet });
  const h = DEV_DISPLAYS.hall;
  console.log(`
Bank Queue mock server  →  ${s.url}/api/v1
  Branches:    br_central (5 counters), br_east (2 counters)
  WebSocket:   ws://localhost:${s.port}/api/v1/ws?client=dashboard&branchId=br_central   (after login)
               ws://localhost:${s.port}/api/v1/ws?client=display&branchId=${h.branchId}&displayKey=${h.key}
  Login:       admin, manager, manager2, agent1…agent7, viewer, super  /  password "${DEMO_PASSWORD}"
  Simulator:   ${values['no-sim'] ? 'off' : `on, x${values.speed}`}   (POST /api/v1/_mock/sim {"running":false})
`);
  const shutdown = () => s.close().then(() => process.exit(0));
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
