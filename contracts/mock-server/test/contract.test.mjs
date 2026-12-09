// End-to-end contract tests: REST responses and every /live answer are
// validated against models.schema.json / events.schema.json.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { startServer } from '../src/server.mjs';
import { DEV_DISPLAYS, makePng } from '../src/seed.mjs';
import { zip, unzip } from '../src/zip.mjs';
import { validateModel, validateLive, EVENT_NAMES, validateSettingsRegistry, checkSettingValue, settingsRegistry, validateStringsCatalog, stringsCatalog, placeholders } from '../src/contracts.mjs';

const SPEED = 600; // 1 min grace → 100 ms
const C = 'br_central';
const E = 'br_east';
let srv;
let tokens = {};

before(async () => {
  srv = await startServer({ port: 0, sim: false, quiet: true, speed: SPEED, historyDays: 3 });
});
after(async () => srv.close());
beforeEach(async () => {
  await fetch(`${srv.url}/_mock/reset`, { method: 'POST' });
  srv.store.speed = SPEED;
  tokens = {};
});

// ------------------------------------------------------------------ helpers
/** Bearer token of a seeded user (POST /auth/login → { token, expires_at, user }) */
async function login(username) {
  if (tokens[username]) return tokens[username];
  const r = await fetch(`${srv.url}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password: 'demo' }) });
  assert.equal(r.status, 200, `login ${username}`);
  tokens[username] = (await r.json()).token;
  return tokens[username];
}
const bearer = async (username) => ({ authorization: `Bearer ${await login(username)}` });
async function api(method, path, { as = 'admin', body } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (as) Object.assign(headers, await bearer(as));
  const r = await fetch(`${srv.url}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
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

/**
 * A client as the Go API has them: GET /events (Server-Sent Events, table names) recorded in
 * `events`, and GET /live read on demand (validated). A display streams with ?monitor=<key>.
 */
async function connect(client, { as, branchId = C, displayKey } = {}) {
  const headers = as ? await bearer(as) : { 'x-device-name': 'test-tv', 'x-app-version': '0.0.1' };
  const ac = new AbortController();
  const res = await fetch(`${srv.url}/events${displayKey ? `?monitor=${encodeURIComponent(displayKey)}` : ''}`, { headers, signal: ac.signal });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'text/event-stream');
  const events = [];
  const waiters = [];
  (async () => {
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for await (const chunk of res.body) {
        buffer += decoder.decode(chunk, { stream: true });
        let end;
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const name = /^event: (.+)$/m.exec(block)?.[1];
          if (!name) continue;
          assert.ok(EVENT_NAMES.includes(name), `unknown event ${name}`);
          assert.match(block, /^data:$/m, 'events carry no data');
          const e = { name };
          events.push(e);
          for (const w of [...waiters]) if (w.name === name) (waiters.splice(waiters.indexOf(w), 1), w.resolve(e));
        }
      }
    } catch (e) {
      if (e.name !== 'AbortError' && e.message !== 'terminated') throw e; // closed by us, or cut by the server
    }
  })();
  const query = new URLSearchParams({ client, branchId, ...(displayKey && { displayKey }) });
  let seen = null;
  const c = {
    events,
    async live() {
      const r = await fetch(`${srv.url}/live?${query}`, { headers });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const data = await r.json();
      const v = validateLive(data);
      assert.ok(v.ok, `invalid /live: ${v.errors}`);
      return data;
    },
    /** Wait for an event with this name not waited for yet. */
    event(name, timeout = 2000) {
      const found = events.find((e) => !e.taken && e.name === name);
      if (found) return (found.taken = true, Promise.resolve(found));
      return new Promise((resolve, reject) => {
        const w = { name, resolve: (e) => (e.taken = true, clearTimeout(t), resolve(e)) };
        const t = setTimeout(() => (waiters.splice(waiters.indexOf(w), 1), reject(new Error(`timeout waiting for ${name}`))), timeout);
        waiters.push(w);
      });
    },
    /** Read /live and return the calls not seen in the previous read (oldest first), as a TV announces them. */
    async newCalls() {
      const data = await c.live();
      const key = (x) => `${x.ticketId}|${x.calledAt}`;
      const fresh = seen ? data.recentCalls.filter((x) => !seen.has(key(x))).reverse() : [];
      seen = new Set(data.recentCalls.map(key));
      return fresh;
    },
    close: () => ac.abort(),
  };
  return c;
}
const display = (name = 'hall') => connect('display', { branchId: DEV_DISPLAYS[name].branchId, displayKey: DEV_DISPLAYS[name].key });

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
  const r = await fetch(`${srv.url}/stats/export?${RANGE}&branchId=${C}`, { headers: await bearer('admin') });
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

// ------------------------------------------------------------------ live updates (/events + /live)
test('a TV reads /live, then each ticket step names `tickets` and gives it the call to announce', async () => {
  const dash = await connect('dashboard', { as: 'admin' });
  const tv = await display('hall');
  const first = await tv.live();
  assert.equal(first.display.id, 'dsp_hall');
  assert.equal(first.display.status, 'online', 'online while its /events?monitor= stream is open');
  assert.equal(first.playlist.items.length, 2);
  assert.equal(first.playlist.items[0].weight, 2);
  assert.deepEqual(first.commands, []);
  assert.ok(!('missedCall.policy' in first.settings), 'server/dashboard-only setting leaked to display');
  assert.ok('announcement.languages' in first.settings);
  assert.ok(Math.abs(Date.parse(first.serverTime) - Date.now()) < 5000, 'serverTime to correct the clock');
  const board = await dash.live();
  assert.ok(board.displays.length >= 2);
  assert.ok(!('display' in board) && !('commands' in board), 'display fields are for displays only');
  await tv.newCalls(); // the first read announces nothing

  const t = await issue();
  ok('Ticket', t);
  assert.equal(t.number, 'A001');
  assert.equal(t.branchId, C);
  assert.equal(t.position, 1);
  await tv.event('tickets');
  assert.equal((await tv.live()).queues.find((q) => q.serviceId === 'svc_cash').waitingCount, 1);

  const called = (await act('ctr_c1', 'call-next')).body;
  assert.equal(called.status, 'called');
  await tv.event('tickets');
  await dash.event('counters');
  const [call] = await tv.newCalls();
  assert.deepEqual([call.number, call.counterNumber, call.recall], ['A001', 1, false]);
  const lastCall = (await tv.live()).queues.find((q) => q.serviceId === 'svc_cash').lastCall;
  assert.equal(lastCall.counterNumber, 1, 'last call per service for the per-service layout');

  await act('ctr_c1', 'recall');
  await tv.event('tickets');
  const recalls = await tv.newCalls();
  assert.deepEqual(recalls.map((x) => [x.number, x.recall]), [['A001', true]], 'a recall is a new call to announce');
  await act('ctr_c1', 'start');
  assert.equal((await act('ctr_c1', 'complete')).body.status, 'done');
  await tv.event('tickets');
  assert.deepEqual(await tv.newCalls(), [], 'serving and done announce nothing');
  assert.equal(srv.hub.violations.length, 0, JSON.stringify(srv.hub.violations));
  dash.close();
  tv.close();
});

test('events name tables only; each branch reads its own /live', async () => {
  const central = await display('hall');
  const east = await display('east');
  await central.live();
  assert.equal((await east.live()).branch.id, E);
  await issue('svc_cash', {}, E);
  await east.event('tickets');
  await central.event('tickets'); // not filtered by branch: every client reads again
  assert.equal((await east.live()).queues.find((q) => q.serviceId === 'svc_cash').waitingCount, 1);
  assert.equal((await central.live()).queues.find((q) => q.serviceId === 'svc_cash').waitingCount, 0);
  central.close();
  east.close();
});

test('one change is named once per table, even when it touches several rows', async () => {
  const c = await connect('kiosk');
  await issue(); await issue(); await issue();
  await sleep(50);
  const seen = c.events.length;
  const reset = await api('POST', `/services/svc_cash/reset?branchId=${C}`, { as: 'manager' });
  assert.equal(reset.body.cancelled, 3);
  await sleep(50);
  const names = c.events.slice(seen).map((e) => e.name);
  assert.deepEqual(names.filter((n) => n === 'tickets').length, 1, `one tickets event for the reset, got ${names}`);
  c.close();
});

test('/events checks its monitor name; /live checks client and auth; /health gives the time', async () => {
  assert.equal((await fetch(`${srv.url}/events?monitor=`)).status, 400);
  assert.equal((await fetch(`${srv.url}/events?monitor=${'x'.repeat(201)}`)).status, 400);
  assert.equal((await fetch(`${srv.url}/live?client=robot&branchId=${C}`)).status, 400);
  assert.equal((await fetch(`${srv.url}/live?client=display&branchId=${C}`)).status, 400, 'a display needs its key');
  const health = await (await fetch(`${srv.url}/health`)).json();
  assert.ok(Math.abs(Date.parse(health.serverTime) - Date.now()) < 5000);
});

test('Bearer login: token for 12 h, logout ends it, no cookie', async () => {
  const r = await fetch(`${srv.url}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'demo' }) });
  assert.equal(r.headers.get('set-cookie'), null);
  const body = await r.json();
  assert.deepEqual(Object.keys(body).sort(), ['expires_at', 'token', 'user']);
  ok('User', body.user);
  const hours = (Date.parse(body.expires_at) - Date.now()) / 3600e3;
  assert.ok(hours > 11.9 && hours <= 12, `expires in ${hours} h`);
  const auth = { authorization: `Bearer ${body.token}` };
  assert.equal((await fetch(`${srv.url}/auth/me`, { headers: auth })).status, 200);
  assert.equal((await fetch(`${srv.url}/auth/me`)).status, 401);
  assert.equal((await fetch(`${srv.url}/auth/me`, { headers: { authorization: 'Bearer nope' } })).status, 401);
  assert.equal((await fetch(`${srv.url}/auth/logout`, { method: 'POST', headers: auth })).status, 204);
  assert.equal((await fetch(`${srv.url}/auth/me`, { headers: auth })).status, 401, 'the token is gone');
  srv.store.sessions.set('old', { userId: 'usr_admin', expiresAt: Date.now() - 1 });
  assert.equal((await fetch(`${srv.url}/auth/me`, { headers: { authorization: 'Bearer old' } })).status, 401, 'expired');
});

test('displays auto-register by key, without auth; online while streaming', async () => {
  const key = 'machine-abc:HDMI-A-1';
  const watcher = await connect('dashboard', { as: 'manager' });
  const d = await connect('display', { displayKey: key });
  const snap = await d.live();
  ok('Display', snap.display);
  assert.equal(snap.display.name, 'test-tv');
  assert.equal(snap.display.appVersion, '0.0.1');
  assert.equal(snap.display.status, 'online', 'its stream opened before it registered');
  assert.equal(snap.playlist.id, 'pl_c_default', 'gets the branch playlist');
  await watcher.event('displays');
  d.close();
  await sleep(50);
  const id = snap.display.id;
  assert.equal((await api('GET', `/displays/${id}`, { as: 'manager' })).body.status, 'offline', 'stream closed');
  const again = await connect('display', { displayKey: key });
  assert.equal((await again.live()).display.id, id, 'same key → same display');
  again.close();
  assert.equal(snap.display.isNew, true, 'auto-registered displays are new');
  const list = (await api('GET', `/displays?branchId=${C}`, { as: 'manager' })).body.items;
  assert.deepEqual(list.filter((x) => x.isNew).map((x) => x.id), [id], 'seeded displays are not new');
  const named = await api('PATCH', `/displays/${id}`, { as: 'manager', body: { name: 'Écran accueil', isNew: true } });
  assert.equal(named.status, 400, 'isNew is read-only');
  const renamed = await api('PATCH', `/displays/${id}`, { as: 'manager', body: { name: 'Écran accueil' } });
  assert.equal(renamed.body.isNew, false, 'the first edit clears isNew');
  const elsewhere = await connect('display', { branchId: E, displayKey: key });
  await assert.rejects(elsewhere.live(), /409/, 'key already used in another branch');
  elsewhere.close();
  const anonymous = await connect('dashboard', { branchId: C });
  await assert.rejects(anonymous.live(), /401/, 'the dashboard needs a token (the stream does not)');
  anonymous.close();
  const other = await connect('dashboard', { as: 'manager', branchId: E });
  await assert.rejects(other.live(), /403/, 'no access to that branch');
  other.close();
  watcher.close();
});

test('dropping the streams takes displays offline until they reconnect', async () => {
  const tv = await display('hall');
  await tv.live();
  assert.equal((await (await fetch(`${srv.url}/_mock/drop-streams`, { method: 'POST' })).json()).dropped, 1);
  await sleep(50);
  assert.equal((await api('GET', '/displays/dsp_hall', { as: 'manager' })).body.status, 'offline');
  const again = await display('hall');
  assert.equal((await again.live()).display.status, 'online');
  again.close();
});

test('per-display layout override (floor 1 is calls-only), read again on `displays`', async () => {
  const hall = await display('hall');
  const floor = await display('floor1');
  assert.equal((await hall.live()).settings['display.layout'], 'adsLeft');
  assert.equal((await floor.live()).settings['display.layout'], 'callsOnly');
  await api('PATCH', '/displays/dsp_hall', { as: 'manager', body: { layoutOverrides: { 'display.layout': 'adsTop' } } });
  await hall.event('displays');
  assert.equal((await hall.live()).settings['display.layout'], 'adsTop');
  assert.equal((await api('PATCH', '/displays/dsp_hall', { as: 'manager', body: { layoutOverrides: { 'missedCall.policy': 'cancel' } } })).status, 400);
  hall.close();
  floor.close();
});

test('settings in /live are filtered per audience and keep display overrides', async () => {
  const d = await display('floor1');
  await d.live();
  await setSettings({ 'display.showClock': false, 'missedCall.policy': 'cancel', 'display.layout': 'adsRight' });
  await d.event('settings');
  const live = await d.live();
  assert.equal(live.settings['display.showClock'], false);
  assert.equal(live.settings['display.layout'], 'callsOnly', 'per-display override wins');
  assert.ok(!('missedCall.policy' in live.settings));
  d.close();
});

test('a display command is read once, by its display only; a playlist change too', async () => {
  const hall = await display('hall');
  const floor = await display('floor1');
  await hall.live();
  await floor.live();
  assert.equal((await api('POST', '/displays/dsp_hall/command', { as: 'manager', body: { command: 'identify' } })).status, 202);
  await hall.event('display_commands');
  const got = (await hall.live()).commands;
  assert.deepEqual(got.map((c) => c.command), ['identify']);
  assert.deepEqual((await hall.live()).commands, [], 'delivered once');
  assert.deepEqual((await floor.live()).commands, [], 'not for another display');
  await api('PATCH', '/displays/dsp_hall', { as: 'manager', body: { playlistId: null } });
  await hall.event('displays');
  assert.equal((await hall.live()).playlist, null);
  assert.notEqual((await floor.live()).playlist, null);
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
  await c.newCalls();
  const t = await issue();
  await act('ctr_c1', 'call-next');
  const calls = [];
  let ticket;
  for (let i = 0; i < 20; i++) {
    await c.event('tickets');
    calls.push(...(await c.newCalls()));
    ticket = (await api('GET', `/tickets/${t.id}`)).body;
    if (ticket.status === 'missed') break;
  }
  assert.deepEqual(calls.map((x) => [x.ticketId, x.recall]), [[t.id, false], [t.id, true], [t.id, true]], 'one call, then two recalls to announce');
  assert.equal(ticket.recallCount, 2);
  assert.equal(ticket.status, 'missed');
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

  await fetch(`${srv.url}/_mock/reset`, { method: 'POST' });
  tokens = {};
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
  const t = await issue();
  await fetch(`${srv.url}/_mock/close-day?branchId=${C}`, { method: 'POST' });
  await c.event('tickets');
  assert.ok(!(await c.live()).recentCalls.some((x) => x.ticketId === t.id));
  assert.equal((await c.live()).queues.reduce((n, q) => n + q.waitingCount, 0), 0);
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
  const r = await fetch(`${srv.url}/ads`, { method: 'POST', headers: await bearer('manager'), body: form });
  assert.equal(r.status, 201);
  const ad = await r.json();
  ok('Ad', ad);
  assert.equal(ad.kind, 'video');
  assert.equal(ad.branchId, C);
  const bad = new FormData();
  bad.append('branchId', C);
  bad.append('file', new Blob(['x'], { type: 'image/gif' }), 'x.gif');
  assert.equal((await fetch(`${srv.url}/ads`, { method: 'POST', headers: await bearer('manager'), body: bad })).status, 415);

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
  await tv.live();
  await api('PATCH', '/displays/dsp_hall', { as: 'manager', body: { playlistId: pl.body.id } });
  await tv.event('displays');
  const { playlist } = await tv.live();
  assert.equal(playlist.items[0].weight, 3);
  assert.deepEqual(playlist.items[0].schedule, morning);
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
  const r = await fetch(`${srv.url}/assets`, { method: 'POST', headers: await bearer(as), body: form });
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
  const kiosk = await connect('kiosk');
  const ks = (await kiosk.live()).settings;
  assert.ok('theme.primary' in ks && 'kiosk.template' in ks);
  assert.ok(!('display.layout' in ks), 'kiosk does not get display settings');
  assert.equal((await setSettings({ 'theme.primary': '#123456' }, C, 'super')).status, 200);
  await tv.event('settings');
  const s = (await tv.live()).settings;
  assert.equal(s['theme.primary'], '#123456');
  assert.equal(s['display.primaryColor'], '#123456', 'deprecated alias follows theme.primary');
  await kiosk.event('settings');
  assert.equal((await kiosk.live()).settings['theme.primary'], '#123456');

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
  const texts = async () => (await tvC.event('texts'), (await tvC.live()).texts);
  const first = (await tvC.live()).texts;
  assert.deepEqual(first['tv.nowServing'], stringsCatalog.strings.find((d) => d.key === 'tv.nowServing').default);
  assert.ok(Object.keys(first).every((k) => k.startsWith('tv.')), 'a display only gets display texts');
  const kiosk = await connect('kiosk', { branchId: E });
  assert.ok(Object.keys((await kiosk.live()).texts).every((k) => !k.startsWith('tv.')));

  const g = await api('PATCH', '/texts', { body: { scope: 'global', values: { 'tv.nowServing': { fr: 'Au guichet' } } } });
  assert.equal(g.status, 200, JSON.stringify(g.body));
  for (const v of g.body.values) ok('TextOverride', v);
  let t = await texts();
  assert.equal(t['tv.nowServing'].fr, 'Au guichet');
  assert.equal(t['tv.nowServing'].en, 'Now calling', 'other languages keep the default');
  assert.ok(!('kiosk.back' in t));
  await kiosk.event('texts'); // events are not per branch: every client reads again

  await api('PATCH', '/texts', { body: { scope: 'branch', scopeId: C, values: { 'tv.nowServing': { ar: 'تفضلوا' } } } });
  t = await texts();
  assert.deepEqual(t['tv.nowServing'], { fr: 'Au guichet', en: 'Now calling', ar: 'تفضلوا' });
  const east = await api('GET', `/texts?scope=branch&scopeId=${E}`);
  assert.equal(east.body.effective['tv.nowServing'].ar, 'النداء الحالي', 'branch override stays in its branch');
  assert.deepEqual(east.body.values, []);

  await api('PATCH', '/texts', { body: { scope: 'global', values: { 'tv.nowServing': null } } });
  t = await texts();
  assert.deepEqual(t['tv.nowServing'], { fr: 'Appel en cours', en: 'Now calling', ar: 'تفضلوا' });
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

test('assets reach devices in /live, read again on `assets`', async () => {
  const tv = await display('hall');
  const before = (await tv.live()).assets.length;
  const kiosk = await connect('kiosk', { branchId: E });
  const icon = (await upload({ kind: 'icon' }, PNG)).body;
  await tv.event('assets');
  const after = (await tv.live()).assets;
  assert.equal(after.length, before + 1);
  assert.ok(after.some((a) => a.id === icon.id));
  await kiosk.event('assets'); // bank-wide: every branch hears it
  assert.ok((await kiosk.live()).assets.some((a) => a.id === icon.id));
  await api('DELETE', `/assets/${icon.id}`);
  await tv.event('assets');
  assert.ok(!(await tv.live()).assets.some((a) => a.id === icon.id));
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
  const r = await fetch(`${srv.url}/client-profile/import${dryRun ? '?dryRun=true' : ''}`, { method: 'POST', headers: await bearer(as), body: form });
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

  const r = await fetch(`${srv.url}/client-profile/export`, { headers: await bearer('admin') });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition'), /client-profile-\d{4}-\d{2}-\d{2}\.zip/);
  const bundle = Buffer.from(await r.arrayBuffer());
  const files = unzip(bundle);
  const profile = JSON.parse(files.get('profile.json'));
  ok('ClientProfile', profile);
  assert.ok(files.has(`assets/${logo.id}`) && files.has(`assets/${icon.id}`));
  assert.ok(!('theme.primary' in profile.settings && profile.settings['theme.primary'] === '#333333'), 'branch values stay out');
  assert.equal((await fetch(`${srv.url}/client-profile/export`, { headers: await bearer('manager') })).status, 403);

  await fetch(`${srv.url}/_mock/reset`, { method: 'POST' });
  tokens = {};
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
  await tv.live();
  const done = await importProfileZip(bundle, { as: 'super' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(await globalEffective(), settingsBefore);
  assert.deepEqual(await globalTexts(), textsBefore);
  const loans = (await api('GET', '/services/svc_loans')).body;
  assert.equal(loans.icon, icon.id);
  assert.equal(loans.color, '#000000');
  for (const name of ['assets', 'settings', 'texts', 'services']) await tv.event(name);
  assert.equal((await tv.live()).settings['theme.primary'], '#222222');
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
  await tv.live();
  const a = await fetch(`${srv.url}/_mock/profile/bankA`, { method: 'POST' });
  assert.equal(a.status, 200, await a.text());
  await tv.event('settings');
  let s = (await tv.live()).settings;
  assert.equal(s['brand.name'].fr, 'Banque Démo A');
  const logoA = s['brand.logo'];
  assert.ok((await api('GET', `/assets/${logoA}`)).status === 200);

  assert.equal((await fetch(`${srv.url}/_mock/profile/bankB`, { method: 'POST' })).status, 200);
  await tv.event('settings');
  s = (await tv.live()).settings;
  assert.equal(s['brand.name'].fr, 'Banque Démo B');
  assert.equal(s['theme.primary'], '#00695C');
  assert.equal(s['display.primaryColor'], '#00695C', 'the current TV build follows too');
  assert.notEqual(s['brand.logo'], logoA);
  assert.equal((await tv.live()).texts['tv.nowServing'].fr, 'Votre tour');
  assert.equal((await fetch(`${srv.url}/_mock/profile/nope`, { method: 'POST' })).status, 404);
  tv.close();
});

// ------------------------------------------------------------------ load
test('burst of 20 calls in 1 s: a TV reading /live on each event announces all of them, in order', async () => {
  const c = await display();
  await c.newCalls();
  await fetch(`${srv.url}/_mock/burst`, { method: 'POST', body: JSON.stringify({ count: 20, withinSec: 1 }) });
  const calls = [];
  while (calls.length < 20) {
    await c.event('tickets', 3000);
    calls.push(...(await c.newCalls()));
  }
  assert.equal(calls.length, 20);
  assert.equal(new Set(calls.map((x) => x.ticketId)).size, 20, 'each call once');
  assert.deepEqual(calls.map((x) => x.calledAt), calls.map((x) => x.calledAt).sort(), 'oldest first');
  c.close();
});

test('simulator run (both branches) gives only contract-valid events and /live answers', async () => {
  const c = await connect('dashboard', { as: 'admin' });
  const e = await connect('dashboard', { as: 'admin', branchId: E });
  const before = [(await c.live()).recentCalls.length, (await e.live()).recentCalls.length];
  await fetch(`${srv.url}/_mock/sim`, { method: 'POST', body: JSON.stringify({ running: true, speed: 200 }) });
  await sleep(1500);
  await fetch(`${srv.url}/_mock/sim`, { method: 'POST', body: JSON.stringify({ running: false }) });
  const names = new Set(c.events.map((x) => x.name));
  for (const n of ['tickets', 'counters']) assert.ok(names.has(n), `no ${n} seen`);
  assert.ok((await c.live()).recentCalls.length > before[0], 'central branch simulated');
  assert.ok((await e.live()).recentCalls.length > before[1], 'east branch also simulated');
  assert.equal(srv.hub.violations.length, 0, JSON.stringify(srv.hub.violations));
  c.close();
  e.close();
});
