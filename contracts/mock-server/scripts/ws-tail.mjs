#!/usr/bin/env node
// Print live WebSocket messages, like a display or dashboard would receive them.
//   node scripts/ws-tail.mjs [display|dashboard|kiosk] [--branch br_central] [--key dev-display-hall] [--url http://localhost:8080] [--full]
import WebSocket from 'ws';
import { parseArgs } from 'node:util';
import { DEV_DISPLAYS } from '../src/seed.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { url: { type: 'string', default: 'http://localhost:8080' }, branch: { type: 'string', default: 'br_central' }, key: { type: 'string', default: DEV_DISPLAYS.hall.key }, full: { type: 'boolean', default: false } } });
const client = positionals[0] ?? 'display';
const base = values.url.replace(/\/$/, '');

let headers = { 'x-device-name': 'ws-tail' };
if (client === 'dashboard') {
  const r = await fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'demo' }) });
  headers = { cookie: r.headers.get('set-cookie').split(';')[0] };
}
const qs = new URLSearchParams({ client, branchId: values.branch, ...(client === 'display' && { displayKey: values.key }) });
const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/api/v1/ws?${qs}`, { headers });
let lastId = 0;
ws.on('open', () => console.log(`connected as ${client}`));
ws.on('message', (raw) => {
  const m = JSON.parse(raw.toString());
  if (m.type === 'snapshot') lastId = m.data.lastEventId;
  if (m.id !== undefined) {
    if (m.id <= lastId) return; // already in the snapshot
    lastId = m.id;
  }
  const t = m.data?.ticket;
  const summary =
    m.type === 'snapshot' ? `${m.data.branch.code} · ${m.data.queues.map((q) => `${q.serviceId}:${q.waitingCount}`).join(' ')}`
    : t ? `${t.number} ${t.status}${m.data.counter ? ` → counter ${m.data.counter.number}` : ''}${m.data.reason ? ` (${m.data.reason})` : ''}`
    : m.type === 'queue.updated' ? `${m.data.queue.serviceId} waiting=${m.data.queue.waitingCount}`
    : m.type === 'counter.updated' ? `counter ${m.data.counter.number} ${m.data.counter.status} current=${m.data.counter.currentTicketId ?? '-'}`
    : JSON.stringify(m.data).slice(0, 100);
  console.log(`${m.ts.slice(11, 19)} ${String(m.id ?? '').padStart(5)} ${m.type.padEnd(18)} ${summary}`);
  if (values.full) console.dir(m.data, { depth: 6 });
});
ws.on('close', (code) => (console.log(`closed (${code})`), process.exit(0)));
ws.on('error', (e) => (console.error(e.message), process.exit(1)));
