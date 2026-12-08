// End-to-end contract tests: REST responses and every WebSocket message are
// validated against models.schema.json / ws-events.schema.json.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import WebSocket from 'ws';
import { startServer } from '../src/server.mjs';
import { DEV_DISPLAYS, makePng } from '../src/seed.mjs';
import { zip, unzip } from '../src/zip.mjs';
import { validateModel, validateServerMessage, validateSettingsRegistry, checkSettingValue, settingsRegistry, validateStringsCatalog, stringsCatalog, placeholders } from '../src/contracts.mjs';

const SPEED = 600; // 1 min grace → 100 ms
const C = 'br_central';
const E = 'br_east';
let srv;
let cookies = {};

before(async () => {
  srv = await startServer({ port: 0, sim: false, quiet: true, speed: SPEED, historyDays: 3 });
});
after(async () => srv.close());
beforeEach(async () => {
  await fetch(`${srv.url}/api/v1/_mock/reset`, { method: 'POST' });
  srv.store.speed = SPEED;
  cookies = {};
});

// ------------------------------------------------------------------ helpers
async function login(username) {
  if (cookies[username]) return cookies[username];
  const r = await fetch(`${srv.url}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password: 'demo' }) });
  assert.equal(r.status, 200, `login ${username}`);
  cookies[username] = r.headers.get('set-cookie').split(';')[0];
  return cookies[username];
}
async function api(method, path, { as = 'admin', body } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (as) headers.cookie = await login(as);
  const r = await fetch(`${srv.url}/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  const out = { status: r.status, body: text && r.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text, headers: r.headers };
  if (r.status >= 400) ok('Error', out.body); // every error body follows the contract
  return out;
}
const ok = (model, data) => {
  const r = validateModel(model, data);
  assert.ok(r.ok, `${model}: ${r.errors}`);
};
/** [path, code] pairs of a validation_failed response, sorted */
const issues = (r) => {
  assert.equal(r.status, 400, JSON.stringify(r.body));
  assert.equal(r.body.error.code, 'validation_failed');
  return r.body.error.details.map((d) => [d.path, d.code]).sort();
};
const setSettings = (values, branchId = C, as = 'admin') => api('PATCH', '/settings', { as, body: { scope: 'branch', scopeId: branchId, values } });
/** Kiosk: no auth */
const issue = (serviceId = 'svc_cash', extra = {}, branchId = C) =>
  api('POST', '/tickets', { as: null, body: { branchId, serviceId, ...extra } }).then((r) => (assert.equal(r.status, 201, JSON.stringify(r.body)), r.body));
const act = (counter, action, body, as = 'manager') => api('POST', `/counters/${counter}/${action}`, { as, body });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RANGE = 'from=2020-01-01T00:00:00Z&to=2030-01-01T00:00:00Z';

/** WS client that validates and records every message */
async function connect(client, { as, branchId = C, displayKey } = {}) {
  const headers = as ? { cookie: await login(as) } : { 'x-device-name': 'test-tv', 'x-app-version': '0.0.1' };
  const qs = new URLSearchParams({ client, branchId, ...(displayKey && { displayKey }) });
  const ws = new WebSocket(`${srv.url.replace('http', 'ws')}/api/v1/ws?${qs}`, { headers });
  const messages = [];
  const waiters = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    const r = validateServerMessage(msg);
    assert.ok(r.ok, `invalid ${msg.type}: ${r.errors}`);
    messages.push(msg);
    for (const w of [...waiters]) if (w.pred(msg)) (waiters.splice(waiters.indexOf(w), 1), w.resolve(msg));
  });
  await new Promise((res, rej) => (ws.once('open', res), ws.once('error', rej), ws.once('unexpected-response', (_, r) => rej(new Error(`HTTP ${r.statusCode}`)))));
  const c = {
    ws, messages,
    next(pred, timeout = 2000) {
      const found = messages.find((m) => !m._seen && pred(m));
      if (found) return (found._seen = true, Promise.resolve(found));
      return new Promise((resolve, reject) => {
        const w = { pred, resolve: (m) => (m._seen = true, clearTimeout(t), resolve(m)) };
        const t = setTimeout(() => (waiters.splice(waiters.indexOf(w), 1), reject(new Error('timeout waiting for message'))), timeout);
        waiters.push(w);
      });
    },
    type: (t, timeout) => c.next((m) => m.type === t, timeout),
    close: () => ws.close(),
  };
  return c;
}
const display = (name = 'hall') => connect('display', { branchId: DEV_DISPLAYS[name].branchId, displayKey: DEV_DISPLAYS[name].key });
/** Event ids strictly increase and are all newer than the snapshot */
const assertIdsIncrease = (messages) => {
  const snap = messages.find((m) => m.type === 'snapshot');
  let last = snap.data.lastEventId;
  for (const m of messages) {
    if (m.type === 'snapshot' || m.id === undefined) continue;
    assert.ok(m.id > last, `event id ${m.id} not > ${last}`);
    last = m.id;
  }
};

// ------------------------------------------------------------------ contract basics
test('settings registry is valid and every default passes its own definition', async () => {
  assert.ok(validateSettingsRegistry().ok, validateSettingsRegistry().errors);
  for (const d of settingsRegistry.settings) assert.deepEqual(checkSettingValue(d, d.default), [], d.key);
  const r = await api('GET', '/settings/schema');
  for (const d of r.body.items) ok('SettingDefinition', d);
  // Staff read setting labels in the dashboard in any of the three languages
  const missing = [];
  for (const d of settingsRegistry.settings) {
    const texts = [['label', d.label], ['description', d.description], ...(d.options ?? []).map((o) => [`option ${o.value}`, o.label])];
    for (const [what, t] of texts) if (t) for (const lang of ['fr', 'en', 'ar']) if (!t[lang]?.trim()) missing.push(`${d.key} ${what} ${lang}`);
  }
  assert.deepEqual(missing, [], 'every label, description and option label has fr, en and ar');
  const tl = r.body.items.find((d) => d.key === 'ticket.languages');
  assert.ok(!tl.options.some((o) => o.value === 'ar'), 'tickets are never printed in Arabic');
});

test('REST list endpoints match the models', async () => {
  const checks = [
    ['/branches', 'Branch'], ['/services', 'Service'], ['/priority-categories', 'PriorityCategory'],
    [`/counters?branchId=${C}`, 'Counter'], ['/users', 'User'], [`/displays?branchId=${C}`, 'Display'], [`/ads?branchId=${C}`, 'Ad'],
    [`/playlists?branchId=${C}`, 'Playlist'], [`/queues?branchId=${C}`, 'QueueSummary'],
  ];
  for (const [path, model] of checks) {
    const r = await api('GET', path);
    assert.equal(r.status, 200, path);
    assert.ok(r.body.items.length > 0, `${path} empty`);
    for (const item of r.body.items) ok(model, item);
  }
  assert.deepEqual((await api('GET', '/services')).body.items.map((s) => s.name.en), ['Cash withdrawal', 'Account opening', 'Loans', 'Money transfer']);
  ok('StatsSummary', (await api('GET', `/stats/summary?${RANGE}`)).body);
  ok('StatsSeries', (await api('GET', `/stats/timeseries?from=${new Date(Date.now() - 3 * 864e5).toISOString()}&to=${new Date().toISOString()}&metric=avgWaitSec&interval=day`)).body);
  for (const by of ['branch', 'service', 'counter', 'agent', 'hourOfDay']) {
    for (const row of (await api('GET', `/stats/breakdown?${RANGE}&by=${by}`)).body.items) ok('StatsBreakdownRow', row);
  }
});

test('branchId is required on branch-scoped lists when the server hosts several branches', async () => {
  const r = await api('GET', '/counters');
  assert.equal(r.status, 400);
  assert.match(r.body.error.message, /branchId/);
});

// ------------------------------------------------------------------ auth & multi-branch
test('auth, roles and branch access', async () => {
  assert.equal((await api('GET', `/counters?branchId=${C}`, { as: null })).status, 401);
  assert.equal((await api('GET', '/services', { as: null })).status, 200, 'kiosk reads services without login');
  assert.equal((await api('PATCH', '/settings', { as: 'viewer', body: { scope: 'global', values: {} } })).status, 403);
  assert.equal((await act('ctr_c2', 'call-next', {}, 'agent1')).status, 403, 'agent on another counter');
  assert.equal((await api('POST', '/users', { as: 'admin', body: { username: 'x123', displayName: 'X', role: 'superadmin', password: 'longpassword' } })).status, 403);
  // branch isolation
  assert.equal((await api('GET', `/counters?branchId=${E}`, { as: 'manager' })).status, 403);
  assert.equal((await act('ctr_e1', 'open', {}, 'manager')).status, 403);
  assert.equal((await api('GET', `/counters?branchId=${E}`, { as: 'manager2' })).status, 200);
  assert.deepEqual((await api('GET', '/branches', { as: 'manager' })).body.items.map((b) => b.id), [C]);
  assert.equal((await api('GET', '/branches', { as: 'admin' })).body.items.length, 2);
});

test('agents of a branch: names and counters for staff, nothing else of the user', async () => {
  for (const as of ['viewer', 'manager', 'admin', 'super']) {
    const r = await api('GET', `/agents?branchId=${C}`, { as });
    assert.equal(r.status, 200, as);
    for (const a of r.body.items) ok('AgentRef', a);
    assert.deepEqual(
      r.body.items.map((a) => [a.id, a.counterId]).sort(),
      [1, 2, 3, 4, 5].map((n) => [`usr_agent${n}`, `ctr_c${n}`]),
      as,
    );
  }
  assert.equal((await api('GET', `/agents?branchId=${C}`, { as: 'viewer' })).body.items.find((a) => a.id === 'usr_agent1').displayName, 'Amina B.');
  assert.deepEqual((await api('GET', `/agents?branchId=${E}`, { as: 'manager2' })).body.items.map((a) => a.id).sort(), ['usr_agent6', 'usr_agent7']);
  assert.equal((await api('GET', `/agents?branchId=${C}`, { as: 'manager2' })).status, 403, 'other branch');
  assert.equal((await api('GET', `/agents?branchId=${C}`, { as: 'agent1' })).status, 403, 'agents');
  assert.equal((await api('GET', `/agents?branchId=${C}`, { as: null })).status, 401);
  assert.equal((await api('PATCH', '/users/usr_agent2', { as: 'admin', body: { active: false } })).status, 200);
  assert.ok(!(await api('GET', `/agents?branchId=${C}`, { as: 'manager' })).body.items.some((a) => a.id === 'usr_agent2'), 'inactive agent not listed');
});

test('per-agent stats are admin-only; exports hide agents for non-admins', async () => {
  assert.equal((await api('GET', `/stats/breakdown?${RANGE}&by=agent`, { as: 'manager' })).status, 403);
  assert.equal((await api('GET', `/stats/breakdown?${RANGE}&by=agent`, { as: 'admin' })).status, 200);
  const mgr = await api('GET', `/stats/export?${RANGE}&format=csv`, { as: 'manager' });
  const adm = await api('GET', `/stats/export?${RANGE}&format=csv`, { as: 'admin' });
  assert.ok(!mgr.body.split('\r\n')[0].includes('agent'));
  assert.ok(adm.body.split('\r\n')[0].includes(',agent,'));
  assert.ok(!mgr.body.includes('AG-002'), 'manager export only covers their branch');
  assert.ok(adm.body.includes('AG-002'));
});

test('stats: per branch vs all branches', async () => {
  const all = (await api('GET', `/stats/summary?${RANGE}`)).body;
  const c = (await api('GET', `/stats/summary?${RANGE}&branchId=${C}`)).body;
  const e = (await api('GET', `/stats/summary?${RANGE}&branchId=${E}`)).body;
  assert.equal(all.branchId, null);
  assert.equal(c.branchId, C);
  assert.equal(all.issued, c.issued + e.issued);
  const byBranch = (await api('GET', `/stats/breakdown?${RANGE}&by=branch`)).body.items;
  assert.deepEqual(byBranch.map((r) => r.key).sort(), [C, E]);
  assert.equal((await api('GET', `/stats/summary?${RANGE}`, { as: 'manager' })).body.issued, c.issued);
});

test('Excel export is a valid zip with the expected parts', async () => {
  const r = await fetch(`${srv.url}/api/v1/stats/export?${RANGE}&branchId=${C}`, { headers: { cookie: await login('admin') } });
  assert.equal(r.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const buf = Buffer.from(await r.arrayBuffer());
  assert.equal(buf.subarray(0, 4).toString('hex'), '504b0304');
  for (const part of ['[Content_Types].xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml']) assert.ok(buf.includes(Buffer.from(part)), part);
});

test('request bodies: every invalid field is reported with its path and code', async () => {
  const r = await api('POST', '/services', { body: { code: 'abc', name: { de: 'x' }, sortOrder: -1, extra: true } });
  assert.deepEqual(issues(r), [['code', 'invalid_format'], ['extra', 'unknown_key'], ['name.de', 'unknown_key'], ['name.fr', 'required'], ['sortOrder', 'out_of_range']]);
  assert.equal(r.body.error.details.find((d) => d.path === 'sortOrder').params.min, 0);
  assert.deepEqual(issues(await api('POST', '/users', { body: { username: 'ab', displayName: 'x', role: 'boss', branchIds: ['br_nope'] } })),
    [['role', 'not_in_options'], ['username', 'too_short']]);
  assert.deepEqual(issues(await api('POST', '/users', { body: { username: 'abc', displayName: 'x', role: 'viewer', branchIds: ['br_nope'] } })), [['branchIds.0', 'unknown_reference']]);
  assert.deepEqual(issues(await api('PATCH', `/branches/${C}`, { body: { timezone: 'Mars/Olympus' } })), [['timezone', 'invalid_format']]);
  assert.deepEqual(issues(await api('GET', '/stats/summary')), [['from', 'required'], ['to', 'required']]);
  assert.deepEqual(issues(await api('GET', `/stats/breakdown?${RANGE}&by=weather`)), [['by', 'not_in_options']]);
  assert.deepEqual(issues(await api('GET', '/counters')), [['branchId', 'required']]);
});

test('admin can create and edit a branch', async () => {
  const r = await api('POST', '/branches', { body: { code: 'AG-003', name: { fr: 'Agence Ouest', ar: 'وكالة الغرب' }, timezone: 'Africa/Algiers' } });
  assert.equal(r.status, 201);
  ok('Branch', r.body);
  assert.equal((await api('PATCH', `/branches/${r.body.id}`, { body: { timezone: 'Mars/Olympus' } })).status, 400);
  assert.equal((await api('POST', '/branches', { as: 'manager', body: { code: 'X', name: { fr: 'X' } } })).status, 403);
});

// ------------------------------------------------------------------ websocket
test('snapshot first, then increasing event ids for a full ticket lifecycle', async () => {
  const dash = await connect('dashboard', { as: 'admin' });
  const tv = await display('hall');
  const snap = await tv.type('snapshot');
  assert.equal(snap.data.display.id, 'dsp_hall');
  assert.equal(snap.data.playlist.items.length, 2);
  assert.equal(snap.data.playlist.items[0].weight, 2);
  assert.ok(!('missedCall.policy' in snap.data.settings), 'server/dashboard-only setting leaked to display');
  assert.ok('announcement.languages' in snap.data.settings);
  assert.ok((await dash.type('snapshot')).data.displays.length >= 2);
  assert.equal((await dash.type('display.status')).data.status, 'online');

  const t = await issue();
  ok('Ticket', t);
  assert.equal(t.number, 'A001');
  assert.equal(t.branchId, C);
  assert.equal(t.position, 1);
  await tv.next((m) => m.type === 'ticket.created' && m.data.ticket.id === t.id);

  const called = (await act('ctr_c1', 'call-next')).body;
  assert.equal(called.status, 'called');
  assert.deepEqual((await tv.type('ticket.called')).data.counter, { id: 'ctr_c1', number: 1 });
  const q = await tv.next((m) => m.type === 'queue.updated' && m.data.queue.lastCall?.ticketId === t.id);
  assert.equal(q.data.queue.lastCall.counterNumber, 1, 'last call per service for the per-service layout');

  await act('ctr_c1', 'recall');
  assert.equal((await tv.type('ticket.recalled')).data.auto, false);
  await act('ctr_c1', 'start');
  await tv.type('ticket.serving');
  assert.equal((await act('ctr_c1', 'complete')).body.status, 'done');
  await tv.type('ticket.done');
  await sleep(50);
  assertIdsIncrease(tv.messages);
  assertIdsIncrease(dash.messages);
  assert.equal(srv.hub.violations.length, 0);
  dash.close();
  tv.close();
});

test('events of one branch never reach another branch', async () => {
  const central = await display('hall');
  const east = await display('east');
  await central.type('snapshot');
  assert.equal((await east.type('snapshot')).data.branch.id, E);
  await issue('svc_cash', {}, E);
  await east.type('ticket.created');
  await sleep(50);
  assert.ok(!central.messages.some((m) => m.type === 'ticket.created'));
  assert.ok(east.messages.every((m) => m.branchId === E));
  central.close();
  east.close();
});

test('resync returns a fresh snapshot; ping → pong with serverTime', async () => {
  const c = await display();
  await c.type('snapshot');
  await issue();
  await c.type('queue.updated');
  c.ws.send(JSON.stringify({ type: 'resync' }));
  const s2 = await c.type('snapshot');
  assert.equal(s2.data.lastEventId, srv.store.eventId);
  c.ws.send(JSON.stringify({ type: 'ping', data: { nonce: 'abc' } }));
  const pong = await c.type('pong');
  assert.equal(pong.data.nonce, 'abc');
  assert.ok(Math.abs(Date.parse(pong.data.serverTime) - Date.now()) < 5000);
  c.ws.send('not json');
  assert.equal((await c.type('error')).data.code, 'invalid_json');
  c.close();
});

test('displays auto-register by key, without auth', async () => {
  const key = 'machine-abc:HDMI-A-1';
  const d = await connect('display', { displayKey: key });
  const snap = await d.type('snapshot');
  ok('Display', snap.data.display);
  assert.equal(snap.data.display.name, 'test-tv');
  assert.equal(snap.data.display.appVersion, '0.0.1');
  assert.equal(snap.data.playlist.id, 'pl_c_default', 'gets the branch playlist');
  d.close();
  await sleep(50);
  const again = await connect('display', { displayKey: key });
  assert.equal((await again.type('snapshot')).data.display.id, snap.data.display.id, 'same key → same display');
  again.close();
  const id = snap.data.display.id;
  assert.equal(snap.data.display.isNew, true, 'auto-registered displays are new');
  const list = (await api('GET', `/displays?branchId=${C}`, { as: 'manager' })).body.items;
  assert.deepEqual(list.filter((x) => x.isNew).map((x) => x.id), [id], 'seeded displays are not new');
  const named = await api('PATCH', `/displays/${id}`, { as: 'manager', body: { name: 'Écran accueil', isNew: true } });
  assert.equal(named.status, 400, 'isNew is read-only');
  const renamed = await api('PATCH', `/displays/${id}`, { as: 'manager', body: { name: 'Écran accueil' } });
  assert.equal(renamed.body.isNew, false, 'the first edit clears isNew');
  await assert.rejects(connect('display', { branchId: E, displayKey: key }), /409/, 'key already used in another branch');
  await assert.rejects(connect('dashboard', { branchId: C }), /401/, 'dashboard still needs login');
  await assert.rejects(connect('dashboard', { as: 'manager', branchId: E }), /403/, 'no access to that branch');
});

test('per-display layout override (floor 1 is calls-only) and refresh on change', async () => {
  const hall = await display('hall');
  const floor = await display('floor1');
  assert.equal((await hall.type('snapshot')).data.settings['display.layout'], 'adsLeft');
  assert.equal((await floor.type('snapshot')).data.settings['display.layout'], 'callsOnly');
  await api('PATCH', '/displays/dsp_hall', { as: 'manager', body: { layoutOverrides: { 'display.layout': 'adsTop' } } });
  assert.equal((await hall.type('snapshot')).data.settings['display.layout'], 'adsTop');
  assert.equal((await api('PATCH', '/displays/dsp_hall', { as: 'manager', body: { layoutOverrides: { 'missedCall.policy': 'cancel' } } })).status, 400);
  hall.close();
  floor.close();
});

test('settings.changed is filtered per audience and keeps display overrides', async () => {
  const d = await display('floor1');
  await d.type('snapshot');
  await setSettings({ 'display.showClock': false, 'missedCall.policy': 'cancel', 'display.layout': 'adsRight' });
  const ev = await d.type('settings.changed');
  assert.deepEqual(ev.data.keys.sort(), ['display.layout', 'display.showClock', 'missedCall.policy']);
  assert.equal(ev.data.effective['display.showClock'], false);
  assert.equal(ev.data.effective['display.layout'], 'callsOnly', 'per-display override wins');
  assert.ok(!('missedCall.policy' in ev.data.effective));
  d.close();
});

test('display command and playlist change reach only the targeted display', async () => {
  const hall = await display('hall');
  const floor = await display('floor1');
  await hall.type('snapshot');
  await floor.type('snapshot');
  assert.equal((await api('POST', '/displays/dsp_hall/command', { as: 'manager', body: { command: 'identify' } })).status, 202);
  assert.equal((await hall.type('display.command')).data.command, 'identify');
  await api('PATCH', '/displays/dsp_hall', { as: 'manager', body: { playlistId: null } });
  assert.equal((await hall.type('playlist.changed')).data.playlist, null);
  await sleep(50);
  assert.ok(!floor.messages.some((m) => ['display.command', 'playlist.changed'].includes(m.type)));
  hall.close();
  floor.close();
  await sleep(50);
  assert.equal((await api('POST', '/displays/dsp_hall/command', { as: 'manager', body: { command: 'reload' } })).body.error.code, 'display_offline');
});

// ------------------------------------------------------------------ missed-call policies
test('missed call: moveToEnd puts the ticket at the back', async () => {
  await setSettings({ 'missedCall.policy': 'moveToEnd' });
  const a = await issue(); await issue(); await issue();
  await act('ctr_c1', 'call-next');
  const r = (await act('ctr_c1', 'miss')).body;
  assert.equal(r.id, a.id);
  assert.equal(r.status, 'waiting');
  assert.equal(r.position, 3);
  assert.equal(r.missCount, 1);
});

test('missed call: reinsert after N positions', async () => {
  await setSettings({ 'missedCall.policy': 'reinsert', 'missedCall.reinsertAfter': 1 });
  const a = await issue(); await issue(); await issue(); await issue();
  await act('ctr_c1', 'call-next');
  const r = (await act('ctr_c1', 'miss')).body;
  assert.equal(r.id, a.id);
  assert.equal(r.position, 2);
});

test('missed call: maxRequeues cancels the ticket', async () => {
  await setSettings({ 'missedCall.policy': 'moveToEnd', 'missedCall.maxRequeues': 1 });
  await issue();
  await act('ctr_c1', 'call-next'); await act('ctr_c1', 'miss');
  await act('ctr_c1', 'call-next');
  assert.equal((await act('ctr_c1', 'miss')).body.status, 'cancelled');
});

test('missed call: grace period allows re-call, then expires', async () => {
  await setSettings({ 'missedCall.policy': 'grace', 'missedCall.graceMinutes': 1 }); // 100 ms at SPEED
  const a = await issue();
  const b = await issue();
  await act('ctr_c1', 'call-next');
  const missed = (await act('ctr_c1', 'miss')).body;
  assert.equal(missed.status, 'missed');
  assert.ok(missed.graceUntil);
  assert.equal((await act('ctr_c1', 'call-ticket', { ticketId: a.id })).body.status, 'called', 'customer came back within grace');
  await act('ctr_c1', 'miss');
  await sleep(250);
  const late = await act('ctr_c1', 'call-ticket', { ticketId: a.id });
  assert.equal(late.status, 409);
  assert.equal(late.body.error.code, 'ticket_not_callable');
  assert.equal((await api('GET', `/tickets/${a.id}`)).body.status, 'cancelled');
  assert.equal((await api('GET', `/tickets/${b.id}`)).body.status, 'waiting');
});

test('missed call: autoRecall re-announces N times then misses', async () => {
  await setSettings({ 'missedCall.policy': 'autoRecall', 'missedCall.autoRecallCount': 2, 'missedCall.autoRecallIntervalSec': 10 }); // ~17 ms
  const c = await display();
  await issue();
  await act('ctr_c1', 'call-next');
  const r1 = await c.type('ticket.recalled');
  const r2 = await c.type('ticket.recalled');
  assert.ok(r1.data.auto && r2.data.auto);
  assert.equal(r2.data.ticket.recallCount, 2);
  const m = await c.type('ticket.missed');
  assert.equal(m.data.reason, 'autoRecallExhausted');
  assert.equal(m.data.ticket.status, 'missed');
  c.close();
});

test('missed call: cancel finalizes immediately', async () => {
  await setSettings({ 'missedCall.policy': 'cancel' });
  await issue();
  await act('ctr_c1', 'call-next');
  const r = (await act('ctr_c1', 'miss')).body;
  assert.equal(r.status, 'missed');
  assert.ok(r.finishedAt);
});

test('service-level setting overrides branch-level; branch-level does not leak to other branches', async () => {
  await setSettings({ 'missedCall.policy': 'cancel' });
  await api('PATCH', '/settings', { body: { scope: 'service', scopeId: 'svc_cash', values: { 'missedCall.policy': 'moveToEnd' } } });
  await issue('svc_cash');
  await act('ctr_c1', 'call-next');
  assert.equal((await act('ctr_c1', 'miss')).body.status, 'waiting');
  await setSettings({ 'display.showClock': false }, C);
  assert.equal((await api('GET', `/settings?scope=branch&scopeId=${E}`)).body.effective['display.showClock'], true);
});

test('settings validation rejects bad values atomically', async () => {
  const r = await setSettings({ 'display.recentCallsCount': 99, 'display.showClock': false, 'display.layout': 'nope', 'theme.primary': 'blue', 'retention.ticketsDays': 30, 'nope.key': 1 }, C, 'super');
  assert.deepEqual(issues(r), [
    ['display.layout', 'not_in_options'], ['display.recentCallsCount', 'out_of_range'], ['nope.key', 'unknown_key'],
    ['retention.ticketsDays', 'scope_not_allowed'], ['theme.primary', 'invalid_format'],
  ]);
  const range = r.body.error.details.find((d) => d.code === 'out_of_range');
  assert.ok(range.params.max >= 1 && 'min' in range.params, 'range params for the message');
  assert.ok(r.body.error.details.find((d) => d.code === 'not_in_options').params.allowed.includes('callsOnly'));
  assert.equal((await api('GET', `/settings?scope=branch&scopeId=${C}`)).body.effective['display.showClock'], true, 'nothing saved');
  const overlap = { 0: [{ from: '08:00', to: '12:00' }, { from: '11:00', to: '15:00' }], 1: [{ from: '12:00', to: '09:00' }], 2: [], 3: [], 4: [], 5: [], 6: [] };
  assert.deepEqual(issues(await setSettings({ 'hours.weekly': overlap })), [['hours.weekly.0.1', 'range_overlap'], ['hours.weekly.1.0', 'range_order']]);
  const missingDay = { 0: [{ from: '8:00', to: '12:00' }] };
  assert.deepEqual(issues(await setSettings({ 'hours.weekly': missingDay })).filter(([p]) => p.endsWith('.1') || p.includes('from')), [['hours.weekly.0.0.from', 'invalid_format'], ['hours.weekly.1', 'required']]);
});

test('QR code content may only use the declared variables', async () => {
  const def = settingsRegistry.settings.find((d) => d.key === 'ticket.qrContent');
  assert.deepEqual(def.variables, ['ticketId', 'number', 'branchCode', 'serviceCode', 'issuedAt']);
  for (const d of settingsRegistry.settings.filter((x) => x.variables)) assert.ok(['string', 'i18nText'].includes(d.type), `${d.key}: variables on a text type only`);
  assert.equal((await setSettings({ 'ticket.qrContent': 'BQ:{branchCode}-{number}@{issuedAt}' })).status, 200);
  const r = await setSettings({ 'ticket.qrContent': 'https://bank/{ticketId}?c={customer}&{foo}' });
  assert.deepEqual(issues(r), [['ticket.qrContent', 'unknown_variable']]);
  assert.deepEqual(r.body.error.details[0].params, { unknown: ['customer', 'foo'], allowed: def.variables });
  assert.equal((await api('GET', `/settings?scope=branch&scopeId=${C}`)).body.effective['ticket.qrContent'], 'BQ:{branchCode}-{number}@{issuedAt}', 'nothing saved');
});

// ------------------------------------------------------------------ hours, numbering, queue rules
test('opening hours and holidays: kiosk gets branch_closed', async () => {
  const closedAllWeek = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
  await setSettings({ 'hours.enforce': true, 'hours.weekly': closedAllWeek });
  let r = await api('POST', '/tickets', { as: null, body: { branchId: C, serviceId: 'svc_cash' } });
  assert.equal(r.status, 409);
  assert.equal(r.body.error.code, 'branch_closed');
  assert.equal(r.body.error.details.reason, 'outsideHours');
  assert.equal((await api('GET', `/branches/${C}/status`, { as: null })).body.open, false);
  const allDay = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, [{ from: '00:00', to: '23:59' }]]));
  const today = srv.store.branch(C).localParts().date;
  await setSettings({ 'hours.weekly': allDay, 'hours.holidays': [{ date: today, label: { fr: 'Test' } }] });
  r = await api('POST', '/tickets', { as: null, body: { branchId: C, serviceId: 'svc_cash' } });
  assert.equal(r.body.error.details.reason, 'holiday');
  await issue('svc_cash', {}, E); // other branch unaffected
});

test('transfer keeps the number and goes to the front of the target queue', async () => {
  await issue('svc_transfer');
  const t = await issue('svc_cash');
  await act('ctr_c1', 'call-next');
  const r = (await act('ctr_c1', 'transfer', { toServiceId: 'svc_transfer' })).body;
  assert.equal(r.number, t.number);
  assert.equal(r.serviceId, 'svc_transfer');
  assert.equal(r.transferredFromServiceId, 'svc_cash');
  assert.equal(r.position, 1);
  await setSettings({ 'transfer.enabled': false });
  await issue('svc_cash');
  await act('ctr_c1', 'call-next');
  assert.equal((await act('ctr_c1', 'transfer', { toServiceId: 'svc_transfer' })).status, 403);
});

test('priority: categories mode serves priority first; ratio mode interleaves', async () => {
  await setSettings({ 'priority.mode': 'categories' });
  await issue(); await issue();
  const p = await issue('svc_cash', { priorityCategoryId: 'prio_senior' });
  assert.equal(p.position, 1);
  assert.equal((await act('ctr_c1', 'call-next')).body.id, p.id);

  await fetch(`${srv.url}/api/v1/_mock/reset`, { method: 'POST' });
  cookies = {};
  await setSettings({ 'priority.mode': 'ratio', 'priority.ratioNormalPerPriority': 2 });
  const n = [await issue(), await issue(), await issue()];
  const pr = await issue('svc_cash', { priorityCategoryId: 'prio_senior' });
  const order = [];
  for (let i = 0; i < 4; i++) {
    order.push((await act('ctr_c1', 'call-next')).body.id);
    await act('ctr_c1', 'complete');
  }
  assert.deepEqual(order, [n[0].id, n[1].id, pr.id, n[2].id]);
});

test('call-next conflicts: queue_empty, current_ticket_active, counter_not_open', async () => {
  assert.equal((await act('ctr_c1', 'call-next')).body.error.code, 'queue_empty');
  await issue(); await issue();
  await act('ctr_c1', 'call-next');
  assert.equal((await act('ctr_c1', 'call-next')).body.error.code, 'current_ticket_active');
  assert.equal((await act('ctr_c5', 'call-next')).body.error.code, 'counter_not_open');
  assert.equal((await act('ctr_c1', 'close')).body.error.code, 'current_ticket_active');
});

test('numbering: daily limit and digits; each branch numbers independently', async () => {
  await api('PATCH', '/settings', { body: { scope: 'service', scopeId: 'svc_loans', values: { 'numbering.maxPerDay': 1 } } });
  await setSettings({ 'numbering.digits': 4 });
  assert.equal((await issue('svc_loans')).number, 'C0001');
  const r = await api('POST', '/tickets', { as: null, body: { branchId: C, serviceId: 'svc_loans' } });
  assert.equal(r.body.error.code, 'daily_limit_reached');
  assert.equal((await issue('svc_loans', {}, E)).number, 'C001');
});

test('day close cancels unserved tickets and resets numbering', async () => {
  const c = await connect('dashboard', { as: 'admin' });
  await issue();
  await fetch(`${srv.url}/api/v1/_mock/close-day?branchId=${C}`, { method: 'POST' });
  assert.equal((await c.type('ticket.cancelled')).data.reason, 'dayClose');
  await c.type('day.closed');
  assert.equal((await issue()).number, 'A001');
  c.close();
});

// ------------------------------------------------------------------ ads
test('ad file download supports ETag and Range, without auth', async () => {
  const ad = (await api('GET', `/ads?branchId=${C}`)).body.items[0];
  const full = await fetch(srv.url + ad.url);
  const buf = Buffer.from(await full.arrayBuffer());
  assert.equal(buf.length, ad.sizeBytes);
  assert.equal(createHash('sha256').update(buf).digest('hex'), ad.sha256);
  assert.equal((await fetch(srv.url + ad.url, { headers: { 'if-none-match': full.headers.get('etag') } })).status, 304);
  const part = await fetch(srv.url + ad.url, { headers: { range: 'bytes=0-9' } });
  assert.equal(part.status, 206);
  assert.equal((await part.arrayBuffer()).byteLength, 10);
});

test('ad upload, playlist weights and schedules', async () => {
  const form = new FormData();
  form.append('branchId', C);
  form.append('title', 'Promo');
  form.append('file', new Blob([Buffer.from('fake-mp4')], { type: 'video/mp4' }), 'promo.mp4');
  const r = await fetch(`${srv.url}/api/v1/ads`, { method: 'POST', headers: { cookie: await login('manager') }, body: form });
  assert.equal(r.status, 201);
  const ad = await r.json();
  ok('Ad', ad);
  assert.equal(ad.kind, 'video');
  assert.equal(ad.branchId, C);
  const bad = new FormData();
  bad.append('branchId', C);
  bad.append('file', new Blob(['x'], { type: 'image/gif' }), 'x.gif');
  assert.equal((await fetch(`${srv.url}/api/v1/ads`, { method: 'POST', headers: { cookie: await login('manager') }, body: bad })).status, 415);

  const morning = { startDate: null, endDate: null, daysOfWeek: [0, 1, 2, 3, 4], startTime: '08:00', endTime: '12:00' };
  const pl = await api('POST', '/playlists', { as: 'manager', body: { branchId: C, name: 'Promo matin', items: [{ adId: ad.id, durationSec: null, weight: 3, schedule: morning }, { adId: 'ad_c_blue', durationSec: 8 }] } });
  assert.equal(pl.status, 201, JSON.stringify(pl.body));
  ok('Playlist', pl.body);
  assert.equal(pl.body.items[1].weight, 1, 'weight defaults to 1');
  const late = { startDate: '2026-02-01', endDate: '2026-01-01', daysOfWeek: [], startTime: '12:00', endTime: '08:00' };
  const badItems = await api('POST', '/playlists', { as: 'manager', body: { branchId: C, name: 'x', items: [
    { adId: 'ad_c_blue', durationSec: null }, // image without duration
    { adId: 'ad_e_blue', durationSec: 5 }, // ad from another branch
    { adId: ad.id, durationSec: null, schedule: late },
  ] } });
  assert.deepEqual(issues(badItems), [
    ['items.0.durationSec', 'duration_required'], ['items.1.adId', 'unknown_reference'],
    ['items.2.schedule.endDate', 'range_order'], ['items.2.schedule.endTime', 'range_order'],
  ]);
  assert.equal((await api('POST', '/playlists', { as: 'manager', body: { branchId: E, name: 'x', items: [] } })).status, 403);

  const adInUse = await api('DELETE', '/ads/ad_c_blue', { as: 'manager' });
  assert.equal(adInUse.status, 409);
  assert.equal(adInUse.body.error.code, 'ad_in_use');
  assert.deepEqual(adInUse.body.error.details.playlistIds.sort(), [pl.body.id, 'pl_c_default'].sort());
  const plInUse = await api('DELETE', '/playlists/pl_c_default', { as: 'manager' });
  assert.equal(plInUse.status, 409);
  assert.deepEqual(plInUse.body.error, { code: 'playlist_in_use', message: plInUse.body.error.message, details: { displayIds: ['dsp_hall', 'dsp_floor1'] } });

  const tv = await display('hall');
  await tv.type('snapshot');
  await api('PATCH', '/displays/dsp_hall', { as: 'manager', body: { playlistId: pl.body.id } });
  const ch = await tv.type('playlist.changed');
  assert.equal(ch.data.playlist.items[0].weight, 3);
  assert.deepEqual(ch.data.playlist.items[0].schedule, morning);
  tv.close();
});

// ------------------------------------------------------------------ client branding (Principle VI)
const PNG = makePng(64, 32, [200, 30, 30]);
const SVG = Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
const TTF = Buffer.concat([Buffer.from([0, 1, 0, 0]), Buffer.alloc(60)]);
const voicePack = (lang, { drop } = {}) => {
  const clips = { ticket: 'ticket.wav', counter: 'counter.wav', number: { 1: 'n1.wav' } };
  const files = [['pack.json', JSON.stringify({ lang, clips })], ['ticket.wav', 'RIFF'], ['counter.wav', 'RIFF'], ['n1.wav', 'RIFF']];
  return zip(files.filter(([n]) => n !== drop));
};
/** Multipart upload; the declared type is deliberately generic: the server sniffs the content */
async function upload(fields, buffer, { as = 'admin', filename = 'file.bin' } = {}) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append('file', new Blob([buffer], { type: 'application/octet-stream' }), filename);
  const r = await fetch(`${srv.url}/api/v1/assets`, { method: 'POST', headers: { cookie: await login(as) }, body: form });
  return { status: r.status, body: await r.json() };
}

test('assets: upload by kind, type sniffed from content, served with ETag and Range', async () => {
  const logo = await upload({ kind: 'logo', name: 'Logo couleur' }, SVG, { as: 'super' });
  assert.equal(logo.status, 201, JSON.stringify(logo.body));
  ok('Asset', logo.body);
  assert.equal(logo.body.mimeType, 'image/svg+xml');
  assert.equal(logo.body.language, null);
  const font = await upload({ kind: 'font' }, TTF, { as: 'super', filename: 'Brand.ttf' });
  assert.equal(font.status, 201);
  assert.equal(font.body.mimeType, 'font/ttf');
  assert.equal(font.body.name, 'Brand.ttf', 'name defaults to the file name');

  assert.equal((await upload({ kind: 'font' }, PNG, { as: 'super' })).status, 415, 'a PNG is not a font');
  assert.equal((await upload({ kind: 'ticketLogo' }, SVG, { as: 'super' })).status, 415, 'ticket logos are PNG only');
  assert.equal((await upload({ kind: 'nope' }, PNG)).status, 400);
  assert.equal((await upload({ kind: 'icon' }, PNG, { as: 'manager' })).status, 403, 'bank_admin+ only');

  const list = await api('GET', '/assets?kind=font');
  assert.deepEqual(list.body.items.map((a) => a.id), [font.body.id]);
  const file = await fetch(srv.url + logo.body.url);
  const buf = Buffer.from(await file.arrayBuffer());
  assert.equal(createHash('sha256').update(buf).digest('hex'), logo.body.sha256);
  assert.equal((await fetch(srv.url + logo.body.url, { headers: { 'if-none-match': file.headers.get('etag') } })).status, 304);
  assert.equal((await fetch(srv.url + logo.body.url, { headers: { range: 'bytes=0-4' } })).status, 206);
});

test('branding settings: asset settings declare kinds, deprecated keys point to a live key of the same type', () => {
  const defs = new Map(settingsRegistry.settings.map((d) => [d.key, d]));
  for (const d of defs.values()) {
    if (d.type === 'asset') {
      assert.ok(d.assetKinds?.length, `${d.key} needs assetKinds`);
      assert.equal(d.default, null, `${d.key}: an asset setting defaults to none`);
    }
    if (d.assetKinds?.includes('voicePack')) assert.ok(d.assetLanguage, `${d.key} needs assetLanguage`);
    if (d.replacedBy) {
      const r = defs.get(d.replacedBy);
      assert.ok(r && !r.replacedBy, `${d.key} → ${d.replacedBy}`);
      assert.equal(r.type, d.type);
      assert.ok(d.scopes.every((sc) => r.scopes.includes(sc)), `${d.replacedBy} must cover the scopes of ${d.key}`);
    }
  }
});

test('theme colours reach every device; the old display colours follow them', async () => {
  const tv = await display('hall');
  await tv.type('snapshot');
  const kiosk = await connect('kiosk');
  const ks = await kiosk.type('snapshot');
  assert.ok('theme.primary' in ks.data.settings && 'kiosk.template' in ks.data.settings);
  assert.ok(!('display.layout' in ks.data.settings), 'kiosk does not get display settings');
  assert.equal((await setSettings({ 'theme.primary': '#123456' }, C, 'super')).status, 200);
  const ch = await tv.type('settings.changed');
  assert.equal(ch.data.effective['theme.primary'], '#123456');
  assert.equal(ch.data.effective['display.primaryColor'], '#123456', 'deprecated alias follows theme.primary');
  assert.equal((await kiosk.type('settings.changed')).data.effective['theme.primary'], '#123456');

  const dep = await setSettings({ 'display.primaryColor': '#000000' }, C, 'super');
  assert.equal(dep.status, 400);
  assert.deepEqual(dep.body.error.details.map((d) => [d.path, d.code, d.params.replacedBy]), [['display.primaryColor', 'deprecated_key', 'theme.primary']]);
  const dsp = (layoutOverrides) => api('PATCH', '/displays/dsp_hall', { as: 'manager', body: { layoutOverrides } });
  assert.deepEqual(issues(await dsp({ 'display.primaryColor': '#000000' })), [['layoutOverrides.display.primaryColor', 'deprecated_key']]);
  assert.deepEqual(issues(await dsp({ 'display.layout': 'nope', 'brand.logo': null, 'kiosk.template': 'list' })), [
    ['layoutOverrides.brand.logo', 'not_overridable'], ['layoutOverrides.display.layout', 'not_in_options'], ['layoutOverrides.kiosk.template', 'not_overridable'],
  ], 'override values are validated');
  tv.close();
  kiosk.close();
});

test('asset settings: kind and language are checked, and the asset is then in use', async () => {
  const logo = (await upload({ kind: 'logo' }, SVG, { as: 'super' })).body;
  const font = (await upload({ kind: 'font' }, TTF, { as: 'super' })).body;
  const fr = (await upload({ kind: 'voicePack', language: 'fr' }, voicePack('fr'))).body; // voice packs stay bank_admin+
  const global = (values) => api('PATCH', '/settings', { as: 'super', body: { scope: 'global', values } });
  assert.equal((await global({ 'brand.logo': font.id })).status, 400, 'a font is not a logo');
  assert.equal((await global({ 'brand.logo': 'ast_missing' })).status, 400);
  assert.equal((await global({ 'announcement.voicePack.ar': fr.id })).status, 400, 'French pack in the Arabic slot');
  assert.equal((await setSettings({ 'brand.logo': logo.id }, C, 'super')).status, 400, 'brand is bank-wide only');
  const r = await global({ 'brand.logo': logo.id, 'brand.fontLatin': font.id, 'announcement.voicePack.fr': fr.id, 'brand.name': { fr: 'Banque Démo', ar: 'بنك' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.effective['brand.logo'], logo.id);
  const del = await api('DELETE', `/assets/${logo.id}`, { as: 'super' });
  assert.equal(del.status, 409);
  assert.deepEqual(del.body.error.details, [{ kind: 'setting', key: 'brand.logo', scope: 'global', scopeId: null }]);
  await global({ 'brand.logo': null });
  assert.equal((await api('DELETE', `/assets/${logo.id}`, { as: 'super' })).status, 204);
  assert.equal((await api('PATCH', '/displays/dsp_hall', { as: 'manager', body: { layoutOverrides: { 'brand.logo': font.id } } })).status, 400, 'no per-display branding');
});

test('the bank\'s look (brand.*, theme.*, ticket.logo, their assets) is superadmin-only', async () => {
  const locked = settingsRegistry.settings.filter((d) => d.editRole === 'superadmin').map((d) => d.key);
  assert.ok(locked.length && locked.every((k) => /^(brand|theme)\./.test(k) || k === 'ticket.logo'), locked.join(', '));
  assert.ok(settingsRegistry.settings.filter((d) => /^(brand|theme)\./.test(d.key)).every((d) => d.editRole === 'superadmin'));
  assert.deepEqual((await api('GET', '/settings/schema')).body.items.find((d) => d.key === 'ticket.logo').editRole, 'superadmin');

  const global = (values, as = 'admin') => api('PATCH', '/settings', { as, body: { scope: 'global', values } });
  for (const values of [{ 'theme.primary': '#101010' }, { 'brand.name': { fr: 'Autre' } }, { 'ticket.logo': null }]) {
    const r = await global(values);
    assert.equal(r.status, 403, JSON.stringify(values));
    assert.equal(r.body.error.code, 'forbidden');
  }
  assert.equal((await global({ 'kiosk.template': 'list', 'theme.primary': '#101010' })).status, 403, 'one locked key refuses the whole change');
  assert.equal((await globalEffective())['kiosk.template'], 'grid', 'nothing saved');
  assert.equal((await global({ 'kiosk.template': 'list', 'ticket.headerText': { fr: 'Bienvenue' } })).status, 200, 'the rest of kiosk and ticket stays bank_admin');

  for (const [kind, buf] of [['logo', SVG], ['logoMono', SVG], ['background', PNG], ['font', TTF], ['ticketLogo', PNG]]) {
    assert.equal((await upload({ kind }, buf)).status, 403, `${kind} upload`);
  }
  assert.equal((await upload({ kind: 'icon' }, SVG)).status, 201, 'service icons stay bank_admin+');
  const ticketLogo = (await upload({ kind: 'ticketLogo' }, PNG, { as: 'super' })).body;
  assert.equal((await global({ 'ticket.logo': ticketLogo.id }, 'super')).status, 200);
  assert.equal((await api('DELETE', `/assets/${ticketLogo.id}`)).status, 403, 'a bank admin cannot delete the look either');
  await global({ 'ticket.logo': null }, 'super');
  assert.equal((await api('DELETE', `/assets/${ticketLogo.id}`, { as: 'super' })).status, 204);
});

test('text catalog: valid, defaults fit, printed texts have no Arabic', async () => {
  assert.ok(validateStringsCatalog().ok, validateStringsCatalog().errors);
  for (const d of stringsCatalog.strings) {
    const langs = Object.keys(d.default).sort().join();
    assert.equal(langs, d.key.startsWith('ticket.') ? 'en,fr' : 'ar,en,fr', d.key);
    for (const [lang, text] of Object.entries(d.default)) {
      assert.ok(text.length <= d.maxLength, `${d.key}.${lang} too long`);
      assert.deepEqual(placeholders(text), placeholders(d.default.fr), `${d.key}.${lang} placeholders`);
    }
  }
  const r = await api('GET', '/texts/catalog', { as: 'viewer' });
  assert.equal(r.body.items.length, stringsCatalog.strings.length);
  for (const d of r.body.items) ok('TextDefinition', d);
});

test('text overrides: per language, global then branch, live on devices', async () => {
  const tvC = await display('hall');
  const snap = await tvC.type('snapshot');
  assert.deepEqual(snap.data.texts['tv.nowServing'], stringsCatalog.strings.find((d) => d.key === 'tv.nowServing').default);
  assert.ok(Object.keys(snap.data.texts).every((k) => k.startsWith('tv.')), 'a display only gets display texts');
  const kiosk = await connect('kiosk', { branchId: E });
  assert.ok(Object.keys((await kiosk.type('snapshot')).data.texts).every((k) => !k.startsWith('tv.')));

  const g = await api('PATCH', '/texts', { body: { scope: 'global', values: { 'tv.nowServing': { fr: 'Au guichet' } } } });
  assert.equal(g.status, 200, JSON.stringify(g.body));
  for (const v of g.body.values) ok('TextOverride', v);
  let ev = await tvC.type('texts.changed');
  assert.deepEqual(ev.data.keys, ['tv.nowServing']);
  assert.equal(ev.data.effective['tv.nowServing'].fr, 'Au guichet');
  assert.equal(ev.data.effective['tv.nowServing'].en, 'Now calling', 'other languages keep the default');
  assert.ok(!('kiosk.back' in ev.data.effective));
  await kiosk.type('texts.changed'); // global: every branch

  await api('PATCH', '/texts', { body: { scope: 'branch', scopeId: C, values: { 'tv.nowServing': { ar: 'تفضلوا' } } } });
  ev = await tvC.type('texts.changed');
  assert.deepEqual(ev.data.effective['tv.nowServing'], { fr: 'Au guichet', en: 'Now calling', ar: 'تفضلوا' });
  const east = await api('GET', `/texts?scope=branch&scopeId=${E}`);
  assert.equal(east.body.effective['tv.nowServing'].ar, 'النداء الحالي', 'branch override stays in its branch');
  assert.deepEqual(east.body.values, []);

  await api('PATCH', '/texts', { body: { scope: 'global', values: { 'tv.nowServing': null } } });
  ev = await tvC.type('texts.changed');
  assert.deepEqual(ev.data.effective['tv.nowServing'], { fr: 'Appel en cours', en: 'Now calling', ar: 'تفضلوا' });
  assertIdsIncrease(tvC.messages);
  tvC.close();
  kiosk.close();
});

test('text overrides are validated atomically', async () => {
  const patch = (values, as = 'admin') => api('PATCH', '/texts', { as, body: { scope: 'global', values } });
  const r = await patch({
    'kiosk.back': { fr: 'Revenir à la page précédente' }, // > maxLength 16
    'kiosk.peopleWaiting': { en: 'people waiting' }, // lost {count}
    'kiosk.opensAt': { fr: 'Ouvre à {heure}' }, // unknown placeholder
    'ticket.service': { ar: 'خدمة' }, // printed tickets are never Arabic
    'tv.nope': { fr: 'x' },
    'tv.ticket': { fr: '' },
    'tv.waiting': { fr: 'Patientez' }, // valid, but must not be saved
  });
  assert.deepEqual(issues(r), [
    ['kiosk.back.fr', 'too_long'], ['kiosk.opensAt.fr', 'placeholders_mismatch'], ['kiosk.peopleWaiting.en', 'placeholders_mismatch'],
    ['ticket.service.ar', 'language_not_allowed'], ['tv.nope', 'unknown_key'], ['tv.ticket.fr', 'required'],
  ]);
  const byPath = Object.fromEntries(r.body.error.details.map((d) => [d.path, d]));
  assert.equal(byPath['kiosk.back.fr'].params.maxLength, 16);
  assert.deepEqual(byPath['kiosk.peopleWaiting.en'].params.expected, ['{count}']);
  assert.deepEqual(byPath['ticket.service.ar'].params.allowed, ['fr', 'en']);
  assert.deepEqual((await api('GET', '/texts?scope=global')).body.values, []);
  assert.equal((await patch({ 'tv.waiting': { fr: 'Patientez' } }, 'manager')).status, 403);
  const okR = await patch({ 'kiosk.peopleWaiting': { fr: '{count} personnes' }, 'ticket.service': { en: 'Department' } });
  assert.equal(okR.status, 200, JSON.stringify(okR.body));
  assert.equal((await api('GET', '/audit?action=texts.update')).body.items.length, 1);
});

test('assets: voice packs are checked against pack.json', async () => {
  assert.deepEqual(issues(await upload({ kind: 'voicePack' }, voicePack('fr'))), [['language', 'required']]);
  const wrongLang = await upload({ kind: 'voicePack', language: 'ar' }, voicePack('fr'));
  assert.deepEqual(wrongLang.body.error.details.map((d) => [d.path, d.code, d.params.expected]), [['pack.json', 'voice_pack_language', 'ar']]);
  const missing = await upload({ kind: 'voicePack', language: 'fr' }, voicePack('fr', { drop: 'n1.wav' }));
  assert.deepEqual(missing.body.error.details.map((d) => [d.path, d.code, d.params.clip]), [['n1.wav', 'voice_clip_missing', 'n1.wav']]);
  assert.equal((await upload({ kind: 'voicePack', language: 'fr' }, PNG)).status, 415);
  const okPack = await upload({ kind: 'voicePack', language: 'fr' }, voicePack('fr'));
  assert.equal(okPack.status, 201, JSON.stringify(okPack.body));
  assert.equal(okPack.body.language, 'fr');
});

test('assets reach devices in the snapshot and through assets.changed', async () => {
  const tv = await display('hall');
  const snap = await tv.type('snapshot');
  const before = snap.data.assets.length;
  const kiosk = await connect('kiosk', { branchId: E });
  await kiosk.type('snapshot');
  const icon = (await upload({ kind: 'icon' }, PNG)).body;
  const ev = await tv.type('assets.changed');
  assert.equal(ev.data.assets.length, before + 1);
  assert.ok(ev.data.assets.some((a) => a.id === icon.id));
  await kiosk.type('assets.changed'); // bank-wide: every branch hears it
  await api('DELETE', `/assets/${icon.id}`);
  const gone = await tv.type('assets.changed');
  assert.ok(!gone.data.assets.some((a) => a.id === icon.id));
  assertIdsIncrease(tv.messages);
  tv.close();
  kiosk.close();
});

test('assets in use cannot be deleted; service icons must be icons', async () => {
  const icon = (await upload({ kind: 'icon' }, SVG)).body;
  const logo = (await upload({ kind: 'logo' }, SVG, { as: 'super' })).body;
  assert.equal((await api('PATCH', '/services/svc_cash', { body: { icon: logo.id } })).status, 400, 'a logo is not an icon');
  const svc = await api('PATCH', '/services/svc_cash', { body: { icon: icon.id } });
  assert.equal(svc.status, 200);
  ok('Service', svc.body);
  const del = await api('DELETE', `/assets/${icon.id}`);
  assert.equal(del.status, 409);
  assert.equal(del.body.error.code, 'asset_in_use');
  assert.deepEqual(del.body.error.details, [{ kind: 'service', serviceId: 'svc_cash' }]);
  for (const ref of del.body.error.details) ok('AssetReference', ref);
  await api('PATCH', '/services/svc_cash', { body: { icon: null } });
  assert.equal((await api('DELETE', `/assets/${icon.id}`)).status, 204);
  assert.equal((await api('GET', `/assets/${icon.id}`)).status, 404);
  const audit = (await api('GET', '/audit?action=asset.delete')).body.items;
  assert.equal(audit[0].entityId, icon.id);
});

/** POST a profile zip to /client-profile/import */
async function importProfileZip(buffer, { dryRun = false, as = 'admin' } = {}) {
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: 'application/zip' }), 'profile.zip');
  const r = await fetch(`${srv.url}/api/v1/client-profile/import${dryRun ? '?dryRun=true' : ''}`, { method: 'POST', headers: { cookie: await login(as) }, body: form });
  return { status: r.status, body: await r.json() };
}
const globalEffective = async () => (await api('GET', '/settings?scope=global')).body.effective;
const globalTexts = async () => (await api('GET', '/texts?scope=global')).body.effective;

test('client profile: export, then import on a fresh server gives the same configuration', async () => {
  const logo = (await upload({ kind: 'logo' }, SVG, { as: 'super' })).body;
  const icon = (await upload({ kind: 'icon' }, PNG)).body;
  await api('PATCH', '/settings', { as: 'super', body: { scope: 'global', values: { 'brand.logo': logo.id, 'theme.primary': '#222222', 'kiosk.template': 'list' } } });
  await setSettings({ 'theme.primary': '#333333' }, C, 'super'); // branch value: not part of the profile
  await api('PATCH', '/texts', { body: { scope: 'global', values: { 'kiosk.back': { fr: 'Précédent' } } } });
  await api('PATCH', '/services/svc_loans', { body: { icon: icon.id, color: '#000000' } });
  const settingsBefore = await globalEffective();
  const textsBefore = await globalTexts();

  const r = await fetch(`${srv.url}/api/v1/client-profile/export`, { headers: { cookie: await login('admin') } });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition'), /client-profile-\d{4}-\d{2}-\d{2}\.zip/);
  const bundle = Buffer.from(await r.arrayBuffer());
  const files = unzip(bundle);
  const profile = JSON.parse(files.get('profile.json'));
  ok('ClientProfile', profile);
  assert.ok(files.has(`assets/${logo.id}`) && files.has(`assets/${icon.id}`));
  assert.ok(!('theme.primary' in profile.settings && profile.settings['theme.primary'] === '#333333'), 'branch values stay out');
  assert.equal((await fetch(`${srv.url}/api/v1/client-profile/export`, { headers: { cookie: await login('manager') } })).status, 403);

  await fetch(`${srv.url}/api/v1/_mock/reset`, { method: 'POST' });
  cookies = {};
  for (const dryRun of [true, false]) {
    const refused = await importProfileZip(bundle, { dryRun });
    assert.equal(refused.status, 403, 'a bank admin cannot bring in another look');
    assert.match(refused.body.error.message, /brand\.logo.*theme\.primary.*logo assets/);
  }
  const dry = await importProfileZip(bundle, { dryRun: true, as: 'super' });
  assert.equal(dry.status, 200, JSON.stringify(dry.body));
  ok('ClientProfileImportResult', dry.body);
  assert.ok(dry.body.changes.some((c) => c.type === 'setting' && c.key === 'brand.logo' && c.action === 'add'));
  assert.ok(dry.body.changes.some((c) => c.type === 'service' && c.key === 'C' && c.action === 'change'));
  assert.equal((await api('GET', '/assets')).body.items.length, 0, 'dry run changes nothing');

  const tv = await display('hall');
  await tv.type('snapshot');
  const done = await importProfileZip(bundle, { as: 'super' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(await globalEffective(), settingsBefore);
  assert.deepEqual(await globalTexts(), textsBefore);
  const loans = (await api('GET', '/services/svc_loans')).body;
  assert.equal(loans.icon, icon.id);
  assert.equal(loans.color, '#000000');
  await tv.type('assets.changed');
  assert.equal((await tv.type('settings.changed')).data.effective['theme.primary'], '#222222');
  await tv.type('texts.changed');
  assertIdsIncrease(tv.messages);
  tv.close();

  const again = await importProfileZip(bundle); // bank admin: the look is unchanged, so this is allowed
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.ok(again.body.changes.every((c) => c.action === 'reuse'), 'importing twice changes nothing: ' + JSON.stringify(again.body.changes));
  assert.equal((await api('GET', '/assets')).body.items.length, 2);
});

test('client profile import is validated as a whole; nothing changes on error', async () => {
  const profile = {
    format: 1, exportedAt: new Date().toISOString(),
    settings: { 'theme.primary': 'blue', 'display.primaryColor': '#000000', 'brand.logo': 'ast_ghost', 'kiosk.template': 'list' },
    texts: { 'kiosk.back': { fr: 'Revenir à la page précédente' } },
    services: [{ code: 'Z', name: { fr: 'Nouveau' }, icon: 'ast_x' }],
    assets: [{ id: 'ast_x', kind: 'icon', name: 'x', mimeType: 'image/png', sizeBytes: 1, sha256: '0'.repeat(64), language: null, url: '/x', createdAt: new Date().toISOString() }],
  };
  const r = await importProfileZip(zip([['profile.json', JSON.stringify(profile)]]));
  assert.deepEqual(issues(r), [
    ['assets.ast_x', 'file_missing'], ['services.Z.icon', 'asset_not_found'], ['settings.brand.logo', 'asset_not_found'],
    ['settings.display.primaryColor', 'deprecated_key'], ['settings.theme.primary', 'invalid_format'], ['texts.kiosk.back.fr', 'too_long'],
  ]);
  assert.equal((await globalEffective())['kiosk.template'], 'grid', 'nothing applied');
  assert.ok(!(await api('GET', '/services')).body.items.some((x) => x.code === 'Z'));
  assert.deepEqual(issues(await importProfileZip(Buffer.from('not a zip'))), [['file', 'profile_unreadable']]);
  const v2 = await importProfileZip(zip([['profile.json', '{"format":2}']]));
  assert.deepEqual(issues(v2), [['profile.json', 'profile_version']]);
  assert.deepEqual(v2.body.error.details[0].params.supported, [1]);
});

test('demo banks: switching client is data only', async () => {
  const tv = await display('hall');
  await tv.type('snapshot');
  const a = await fetch(`${srv.url}/api/v1/_mock/profile/bankA`, { method: 'POST' });
  assert.equal(a.status, 200, await a.text());
  let s = (await tv.type('settings.changed')).data.effective;
  assert.equal(s['brand.name'].fr, 'Banque Démo A');
  const logoA = s['brand.logo'];
  assert.ok((await api('GET', `/assets/${logoA}`)).status === 200);

  assert.equal((await fetch(`${srv.url}/api/v1/_mock/profile/bankB`, { method: 'POST' })).status, 200);
  s = (await tv.type('settings.changed')).data.effective;
  assert.equal(s['brand.name'].fr, 'Banque Démo B');
  assert.equal(s['theme.primary'], '#00695C');
  assert.equal(s['display.primaryColor'], '#00695C', 'the current TV build follows too');
  assert.notEqual(s['brand.logo'], logoA);
  assert.equal((await tv.type('texts.changed')).data.effective['tv.nowServing'].fr, 'Votre tour');
  assert.equal((await fetch(`${srv.url}/api/v1/_mock/profile/nope`, { method: 'POST' })).status, 404);
  tv.close();
});

// ------------------------------------------------------------------ load
test('burst of 20 calls in 1 s: all valid, ordered', async () => {
  const c = await display();
  await c.type('snapshot');
  await fetch(`${srv.url}/api/v1/_mock/burst`, { method: 'POST', body: JSON.stringify({ count: 20, withinSec: 1 }) });
  await sleep(1300);
  assert.equal(c.messages.filter((m) => m.type === 'ticket.called').length, 20);
  assertIdsIncrease(c.messages);
  c.close();
});

test('simulator run (both branches) produces only contract-valid messages', async () => {
  const c = await connect('dashboard', { as: 'admin' });
  const e = await connect('dashboard', { as: 'admin', branchId: E });
  await c.type('snapshot');
  await e.type('snapshot');
  await fetch(`${srv.url}/api/v1/_mock/sim`, { method: 'POST', body: JSON.stringify({ running: true, speed: 200 }) });
  await sleep(1500);
  await fetch(`${srv.url}/api/v1/_mock/sim`, { method: 'POST', body: JSON.stringify({ running: false }) });
  const types = new Set(c.messages.map((m) => m.type));
  for (const t of ['ticket.created', 'ticket.called', 'ticket.serving', 'ticket.done', 'queue.updated', 'counter.updated']) assert.ok(types.has(t), `no ${t} seen`);
  assert.ok(e.messages.some((m) => m.type === 'ticket.created'), 'east branch also simulated');
  assertIdsIncrease(c.messages);
  assertIdsIncrease(e.messages);
  assert.equal(srv.hub.violations.length, 0, JSON.stringify(srv.hub.violations));
  c.close();
  e.close();
});
