#!/usr/bin/env node
// Follow live updates like a display, dashboard or kiosk: print each /events name, then what
// the next GET /live shows (new calls, queues, commands).
//   node scripts/tail.mjs [display|dashboard|kiosk] [--branch br_central] [--key dev-display-hall] [--url http://localhost:8080] [--full]
import { parseArgs } from 'node:util';
import { DEV_DISPLAYS } from '../src/seed.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { url: { type: 'string', default: 'http://localhost:8080' }, branch: { type: 'string', default: 'br_central' }, key: { type: 'string', default: DEV_DISPLAYS.hall.key }, full: { type: 'boolean', default: false } } });
const client = positionals[0] ?? 'display';
const base = values.url.replace(/\/$/, '');

let headers = { 'x-device-name': 'tail' };
if (client === 'dashboard') {
  const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'demo' }) });
  headers = { authorization: `Bearer ${(await r.json()).token}` };
}
const liveUrl = `${base}/live?${new URLSearchParams({ client, branchId: values.branch, ...(client === 'display' && { displayKey: values.key }) })}`;
const eventsUrl = `${base}/events${client === 'display' ? `?monitor=${encodeURIComponent(values.key)}` : ''}`;
const time = () => new Date().toISOString().slice(11, 19);

let seen = null; // calls already shown (ticketId|calledAt)
async function read(why) {
  const live = await (await fetch(liveUrl, { headers })).json();
  const calls = live.recentCalls.map((c) => [`${c.ticketId}|${c.calledAt}`, c]);
  const fresh = seen ? calls.filter(([k]) => !seen.has(k)).reverse() : [];
  seen = new Set(calls.map(([k]) => k));
  const queues = live.queues.map((q) => `${q.serviceId}:${q.waitingCount}`).join(' ');
  console.log(`${time()} ${why.padEnd(18)} ${live.branch.code} · ${queues}`);
  for (const [, c] of fresh) console.log(`${time()}   ${c.recall ? 'recall' : 'call  '} ${c.number} → counter ${c.counterNumber}`);
  for (const c of live.commands ?? []) console.log(`${time()}   command ${c.command} ${JSON.stringify(c.args)}`);
  if (values.full) console.dir(live, { depth: 6 });
}

const res = await fetch(eventsUrl, { headers: { ...headers, accept: 'text/event-stream' } });
if (!res.ok) (console.error(`GET /events: HTTP ${res.status}`), process.exit(1));
console.log(`connected as ${client}`);
await read('connected');
let pending = new Set();
let timer = null;
let buffer = '';
const decoder = new TextDecoder();
for await (const chunk of res.body) {
  buffer += decoder.decode(chunk, { stream: true });
  let end;
  while ((end = buffer.indexOf('\n\n')) >= 0) {
    const block = buffer.slice(0, end);
    buffer = buffer.slice(end + 2);
    const name = /^event: (.+)$/m.exec(block)?.[1];
    if (!name) continue;
    pending.add(name);
    clearTimeout(timer);
    timer = setTimeout(() => {
      const names = [...pending].join(',');
      pending = new Set();
      read(names).catch((e) => console.error(e.message));
    }, 100);
  }
}
console.log('closed');
