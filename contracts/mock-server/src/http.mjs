// REST API of the mock (see ../../openapi.yaml). Tiny router, no framework.
import { randomBytes } from 'node:crypto';
import busboy from 'busboy';
import { ApiError, newId, MAX_ASSET, bad, invalid } from './state.mjs';
import { addAd, DEMO_PROFILES, demoProfile } from './seed.mjs';
import { buildXlsx } from './xlsx.mjs';
import { exportProfile, importProfile } from './profile.mjs';
import { tableOfPath } from './sse.mjs';
import { settingsRegistry, stringsCatalog, validateModel, checkSettingValue, issue, RANK, settingEditRole, assetEditRole, mayEdit } from './contracts.mjs';
export const DEMO_PASSWORD = 'demo';
const MAX_UPLOAD = 500 * 1024 * 1024;

// ------------------------------------------------------------------ helpers
function send(res, status, body, headers = {}) {
  if (body === undefined) return void res.writeHead(status, headers).end();
  const buf = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': buf.length, ...headers }).end(buf);
}
export function sendError(res, err) {
  if (err instanceof ApiError) {
    const body = { error: { code: err.code, message: err.message, ...(err.details !== undefined && { details: err.details }) } };
    // Catch drift between the mock's errors and the contract's Error model
    const r = validateModel('Error', body);
    if (!r.ok) console.error(`[mock] error body breaks the contract: ${r.errors}`, JSON.stringify(body));
    send(res, err.status, body);
  } else {
    console.error(err);
    send(res, 500, { error: { code: 'internal', message: 'internal error' } });
  }
}
async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 1_000_000) throw new ApiError(413, 'too_large', 'body too large');
    chunks.push(c);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ApiError(400, 'invalid_json', 'body is not valid JSON');
  }
}
function validate(model, body) {
  const r = validateModel(model, body);
  if (!r.ok) throw invalid(`invalid request body: ${r.errors}`, r.issues);
  return body;
}
function requireFields(q, ...names) {
  const missing = names.filter((n) => !q[n]);
  if (missing.length) throw invalid(`missing query parameter(s): ${missing.join(', ')}`, missing.map((n) => issue(n, 'required', `${n} is required`)));
}
const page = (list, q) => {
  const limit = Math.min(500, Math.max(1, Number(q.limit) || 100));
  const offset = Number(q.cursor) || 0;
  return { items: list.slice(offset, offset + limit), nextCursor: offset + limit < list.length ? String(offset + limit) : null };
};

/** Parse a multipart upload with one file field. Resolves { fields, file }. */
function readMultipart(req, limit, tooLarge) {
  return new Promise((resolve, reject) => {
    let bb;
    try {
      bb = busboy({ headers: req.headers, limits: { files: 1, fileSize: limit } });
    } catch {
      return reject(bad('', 'invalid_body', 'multipart/form-data expected'));
    }
    const fields = {};
    let file = null;
    let error = null;
    bb.on('field', (k, v) => (fields[k] = v));
    bb.on('file', (name, stream, info) => {
      const chunks = [];
      stream.on('data', (c) => chunks.push(c));
      stream.on('limit', () => (error = new ApiError(413, 'too_large', tooLarge)));
      stream.on('end', () => (file = { buffer: Buffer.concat(chunks), mimeType: info.mimeType, filename: info.filename }));
    });
    bb.on('error', () => reject(bad('', 'invalid_body', 'bad multipart body')));
    bb.on('close', () => {
      if (error) return reject(error);
      if (!file) return reject(bad('file', 'required', 'file field required'));
      resolve({ fields, file });
    });
    req.pipe(bb);
  });
}
/** Serve a stored file with ETag (= sha256) and Range support */
function sendFile(req, res, buf, { sha256, mimeType }) {
  const etag = `"${sha256}"`;
  const base = { etag, 'accept-ranges': 'bytes', 'content-type': mimeType, 'cache-control': 'private, max-age=31536000, immutable' };
  if (req.headers['if-none-match'] === etag) return void res.writeHead(304, base).end();
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (m && (m[1] || m[2])) {
    const start = m[1] ? Number(m[1]) : Math.max(0, buf.length - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(Number(m[2]), buf.length - 1) : buf.length - 1;
    if (start > end || start >= buf.length) return void res.writeHead(416, { 'content-range': `bytes */${buf.length}` }).end();
    return void res.writeHead(206, { ...base, 'content-range': `bytes ${start}-${end}/${buf.length}`, 'content-length': end - start + 1 }).end(buf.subarray(start, end + 1));
  }
  res.writeHead(200, { ...base, 'content-length': buf.length }).end(buf);
}

/** Session lifetime, as in the Go API. */
export const SESSION_TTL_MS = 12 * 3600 * 1000;
/** Token of `Authorization: Bearer <token>`, or ''. */
const bearerToken = (req) => /^Bearer\s+(\S+)/.exec(req.headers.authorization ?? '')?.[1] ?? '';
/** Logged-in user from the Bearer token, or null. Displays and kiosks are anonymous. */
export function sessionUser(store, req) {
  const token = bearerToken(req);
  const session = token && store.sessions.get(token);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    store.sessions.delete(token);
    return null;
  }
  const user = store.users.get(session.userId);
  return user?.active ? user : null;
}
export const canAccessBranch = (user, branchId) => !user.branchIds.length || user.branchIds.includes(branchId);

// ------------------------------------------------------------------ router
export function createApi(store, hub, { mockControls }) {
  const routes = [];
  /** opts.public: no login (display/kiosk endpoints). opts.role: minimum role. */
  const route = (method, path, handler, opts = {}) => {
    const keys = [];
    const re = new RegExp('^' + path.replace(/\{(\w+)\}/g, (_, k) => (keys.push(k), '([^/]+)')) + '$');
    routes.push({ method, re, keys, handler, opts });
  };

  const authorize = (req, opts) => {
    const user = sessionUser(store, req);
    if (opts.public) return { user };
    if (!user) throw new ApiError(401, 'unauthorized', 'login required');
    if (RANK[user.role] < RANK[opts.role ?? 'viewer']) throw new ApiError(403, 'forbidden', `requires role ${opts.role}`);
    return { user };
  };
  /** Branch from ?branchId= / body; may be omitted when the server hosts a single branch. */
  const branchFor = (who, branchId) => {
    if (!branchId) {
      if (store.branches.size === 1) branchId = store.branches.keys().next().value;
      else throw bad('branchId', 'required', 'branchId is required (this server hosts several branches)');
    }
    const b = store.branch(branchId);
    if (who.user && !canAccessBranch(who.user, b.id)) throw new ApiError(403, 'forbidden', 'no access to this branch');
    return b;
  };
  /** Owner branch of an object + access check */
  const owned = (who, kind, id, what) => {
    const [b, obj] = store.owner(kind, id, what);
    if (who.user && !canAccessBranch(who.user, b.id)) throw new ApiError(403, 'forbidden', 'no access to this branch');
    return [b, obj];
  };
  /** Branch ids a stats/audit query covers */
  const scopeBranches = (who, branchId) => {
    if (branchId) return [branchFor(who, branchId).id];
    return [...store.branches.keys()].filter((id) => canAccessBranch(who.user, id));
  };
  const agentGuard = (who, counterId) => {
    if (who.user?.role === 'agent' && who.user.counterId !== counterId) throw new ApiError(403, 'forbidden', 'agents can only operate their own counter');
  };
  const uid = (who) => who.user?.id ?? null;
  const userOut = ({ password, ...u }) => u;
  const must = (map, id, what) => {
    const v = map.get(id);
    if (!v) throw new ApiError(404, 'not_found', `${what} not found`);
    return v;
  };
  const checkIcon = (icon) => {
    if (icon == null) return;
    const a = store.assets.get(icon);
    if (!a) throw bad('icon', 'asset_not_found', `icon ${icon} is not an asset`);
    if (a.kind !== 'icon') throw bad('icon', 'asset_kind', `icon ${icon} is not an asset of kind icon`, { allowed: ['icon'] });
  };
  const checkBranchIds = (ids = []) => {
    const errors = ids.flatMap((id, i) => (store.branches.has(id) ? [] : [issue(`branchIds.${i}`, 'unknown_reference', `unknown branch ${id}`, { entity: 'branch' })]));
    if (errors.length) throw invalid('unknown branches', errors);
  };

  // ---------------------------------------------------------------- system & auth
  route('GET', '/health', () => [200, { status: 'ok', version: 'mock-0.2.0', serverTime: new Date().toISOString() }], { public: true });

  route('POST', '/auth/login', async (req, res) => {
    const { username, password } = await readJson(req);
    const user = [...store.users.values()].find((u) => u.username === username && u.active);
    if (!user || password !== (user.password ?? DEMO_PASSWORD)) throw new ApiError(401, 'invalid_credentials', 'wrong username or password');
    const token = randomBytes(32).toString('hex');
    const expiresAt = Date.now() + SESSION_TTL_MS;
    store.sessions.set(token, { userId: user.id, expiresAt });
    user.lastLoginAt = new Date().toISOString();
    return [200, { token, expires_at: new Date(expiresAt).toISOString(), user: userOut(user) }];
  }, { public: true });
  route('POST', '/auth/logout', (req) => {
    store.sessions.delete(bearerToken(req));
    return [204];
  });

  // ---------------------------------------------------------------- live updates (as in the Go API)
  route('GET', '/events', (req, res, p, q) => {
    const monitor = 'monitor' in q ? q.monitor.trim() : null;
    if (monitor !== null && (!monitor || monitor.length > 200)) throw bad('monitor', 'invalid_value', 'monitor: the displayKey, 1-200 characters');
    hub.openStream(req, res, monitor);
  }, { public: true });
  route('GET', '/live', (req, res, p, q) => {
    const client = q.client;
    if (!['dashboard', 'display', 'kiosk', 'counter'].includes(client)) throw bad('client', 'not_in_options', 'client must be dashboard, display, kiosk or counter', { allowed: ['dashboard', 'display', 'kiosk', 'counter'] });
    const user = sessionUser(store, req);
    if (client === 'dashboard' || client === 'counter') {
      if (!user) throw new ApiError(401, 'unauthorized', 'login required');
    }
    const b = branchFor({ user: client === 'dashboard' || client === 'counter' ? user : null }, q.branchId);
    if (client !== 'display') return [200, hub.live(b, client)];
    const key = q.displayKey?.trim();
    if (!key) throw bad('displayKey', 'required', 'displayKey is required for a display');
    const [other] = store.displayByKey(key);
    if (other && other.id !== b.id) throw new ApiError(409, 'display_key_taken', 'displayKey already registered in another branch');
    return [200, hub.live(b, client, { displayKey: key, name: req.headers['x-device-name'], appVersion: req.headers['x-app-version'] })];
  }, { public: true });
  route('GET', '/auth/me', (req, res, p, q, who) => [200, userOut(who.user)]);

  // ---------------------------------------------------------------- branches
  route('GET', '/branches', (req, res, p, q, who) => [200, { items: [...store.branches.values()].filter((b) => !who.user || canAccessBranch(who.user, b.id)).map((b) => b.info()) }], { public: true });
  route('POST', '/branches', async (req, res, p, q, who) => {
    const body = validate('BranchInput', await readJson(req));
    if ([...store.branches.values()].some((b) => b.code === body.code)) throw new ApiError(409, 'duplicate_code', 'branch code already used');
    const b = store.addBranch({ id: newId('br'), ...body });
    store.addAudit(uid(who), b.id, 'branch.create', 'branch', b.id, null, b.info());
    return [201, b.info()];
  }, { role: 'bank_admin' });
  route('GET', '/branches/{branchId}', (req, res, p, q, who) => [200, branchFor(who, p.branchId).info()], { public: true });
  route('PATCH', '/branches/{branchId}', async (req, res, p, q, who) => {
    const b = branchFor(who, p.branchId);
    const body = await readJson(req);
    validate('BranchInput', { code: b.code, name: b.name, ...body });
    if (body.timezone) {
      try {
        new Intl.DateTimeFormat('en', { timeZone: body.timezone });
      } catch {
        throw bad('timezone', 'invalid_format', 'unknown timezone', { format: 'timezone' });
      }
    }
    const before = b.info();
    Object.assign(b, body);
    store.addAudit(uid(who), b.id, 'branch.update', 'branch', b.id, before, b.info());
    return [200, b.info()];
  }, { role: 'bank_admin' });
  route('GET', '/branches/{branchId}/status', (req, res, p, q, who) => {
    const b = branchFor(who, p.branchId);
    const st = b.openState();
    return [200, { branchId: b.id, open: st.open, reason: st.reason, enforced: b.setting('hours.enforce'), serverTime: new Date().toISOString(), localTime: b.localParts().time }];
  }, { public: true });

  // ---------------------------------------------------------------- services (bank-wide)
  route('GET', '/services', () => [200, { items: [...store.services.values()].sort((a, b) => a.sortOrder - b.sortOrder) }], { public: true });
  route('POST', '/services', async (req, res, p, q, who) => {
    const body = validate('ServiceInput', await readJson(req));
    checkIcon(body.icon);
    if ([...store.services.values()].some((s) => s.code === body.code)) throw new ApiError(409, 'duplicate_code', 'service code already used');
    const s = { id: newId('svc'), active: true, sortOrder: store.services.size, color: null, icon: null, ...body };
    store.services.set(s.id, s);
    store.addAudit(uid(who), null, 'service.create', 'service', s.id, null, s);
    for (const b of store.branches.values()) b.emitQueue(s.id);
    return [201, s];
  }, { role: 'bank_admin' });
  route('GET', '/services/{serviceId}', (req, res, p) => [200, must(store.services, p.serviceId, 'service')], { public: true });
  route('PATCH', '/services/{serviceId}', async (req, res, p, q, who) => {
    const s = must(store.services, p.serviceId, 'service');
    const body = await readJson(req);
    validate('ServiceInput', { code: s.code, name: s.name, ...body });
    checkIcon(body.icon);
    if (body.code && [...store.services.values()].some((x) => x.code === body.code && x.id !== s.id)) throw new ApiError(409, 'duplicate_code', 'service code already used');
    const before = { ...s };
    Object.assign(s, body);
    store.addAudit(uid(who), null, 'service.update', 'service', s.id, before, s);
    for (const b of store.branches.values()) b.emitQueue(s.id);
    return [200, s];
  }, { role: 'bank_admin' });
  route('DELETE', '/services/{serviceId}', (req, res, p, q, who) => {
    const s = must(store.services, p.serviceId, 'service');
    if ([...store.branches.values()].some((b) => b.waitingIn(s.id).length)) throw new ApiError(409, 'service_has_waiting_tickets', 'service has waiting tickets');
    store.services.delete(s.id);
    for (const b of store.branches.values()) for (const c of b.counters.values()) c.serviceIds = c.serviceIds.filter((id) => id !== s.id);
    store.addAudit(uid(who), null, 'service.delete', 'service', s.id, s, null);
    return [204];
  }, { role: 'bank_admin' });
  route('POST', '/services/{serviceId}/reset', (req, res, p, q, who) => [200, branchFor(who, q.branchId).resetQueue(p.serviceId, uid(who))], { role: 'branch_manager' });

  // ---------------------------------------------------------------- priority categories (bank-wide)
  route('GET', '/priority-categories', () => [200, { items: [...store.priorityCategories.values()] }], { public: true });
  route('POST', '/priority-categories', async (req, res, p, q, who) => {
    const body = validate('PriorityCategoryInput', await readJson(req));
    const c = { id: newId('prio'), weight: 1, active: true, ...body };
    store.priorityCategories.set(c.id, c);
    store.addAudit(uid(who), null, 'priority.create', 'priorityCategory', c.id, null, c);
    return [201, c];
  }, { role: 'bank_admin' });
  route('PATCH', '/priority-categories/{categoryId}', async (req, res, p, q, who) => {
    const c = must(store.priorityCategories, p.categoryId, 'priority category');
    const body = await readJson(req);
    validate('PriorityCategoryInput', { name: c.name, ...body });
    const before = { ...c };
    Object.assign(c, body);
    store.addAudit(uid(who), null, 'priority.update', 'priorityCategory', c.id, before, c);
    return [200, c];
  }, { role: 'bank_admin' });
  route('DELETE', '/priority-categories/{categoryId}', (req, res, p, q, who) => {
    const c = must(store.priorityCategories, p.categoryId, 'priority category');
    store.priorityCategories.delete(c.id);
    store.addAudit(uid(who), null, 'priority.delete', 'priorityCategory', c.id, c, null);
    return [204];
  }, { role: 'bank_admin' });

  // ---------------------------------------------------------------- counters (per branch)
  route('GET', '/counters', (req, res, p, q, who) => [200, { items: [...branchFor(who, q.branchId).counters.values()].sort((a, b) => a.number - b.number) }]);
  const checkCounterBody = (b, body, selfId) => {
    const errors = (body.serviceIds ?? []).flatMap((id, i) => (store.services.has(id) ? [] : [issue(`serviceIds.${i}`, 'unknown_reference', `unknown service ${id}`, { entity: 'service' })]));
    if (errors.length) throw invalid('unknown services', errors);
    if (body.number !== undefined && [...b.counters.values()].some((c) => c.number === body.number && c.id !== selfId)) throw new ApiError(409, 'duplicate_number', 'counter number already used in this branch');
  };
  route('POST', '/counters', async (req, res, p, q, who) => {
    const body = validate('CounterInput', await readJson(req));
    const b = branchFor(who, body.branchId);
    checkCounterBody(b, body);
    const c = {
      id: newId('ctr'),
      name: { fr: `Guichet ${body.number}`, en: `Counter ${body.number}`, ar: `الشباك ${body.number}` },
      status: 'closed', currentTicketId: null, agentUserId: null, active: true, ...body, branchId: b.id,
    };
    b.counters.set(c.id, c);
    b.audit(uid(who), 'counter.create', 'counter', c.id, null, c);
    b.emitCounter(c);
    return [201, c];
  }, { role: 'bank_admin' });
  route('GET', '/counters/{counterId}', (req, res, p, q, who) => [200, owned(who, 'counters', p.counterId, 'counter')[1]]);
  route('PATCH', '/counters/{counterId}', async (req, res, p, q, who) => {
    const [b, c] = owned(who, 'counters', p.counterId, 'counter');
    const body = await readJson(req);
    if ('branchId' in body && body.branchId !== b.id) throw bad('branchId', 'immutable', 'a counter cannot move to another branch');
    validate('CounterInput', { branchId: b.id, number: c.number, serviceIds: c.serviceIds, ...body });
    checkCounterBody(b, body, c.id);
    const before = { ...c };
    Object.assign(c, body);
    b.audit(uid(who), 'counter.update', 'counter', c.id, before, c);
    b.emitCounter(c);
    return [200, c];
  }, { role: 'bank_admin' });
  route('DELETE', '/counters/{counterId}', (req, res, p, q, who) => {
    const [b, c] = owned(who, 'counters', p.counterId, 'counter');
    if (c.status !== 'closed') throw new ApiError(409, 'counter_open', 'close the counter first');
    b.counters.delete(c.id);
    b.audit(uid(who), 'counter.delete', 'counter', c.id, c, null);
    return [204];
  }, { role: 'bank_admin' });

  const counterAction = (name, fn) =>
    route('POST', `/counters/{counterId}/${name}`, async (req, res, p, q, who) => {
      const [b] = owned(who, 'counters', p.counterId, 'counter');
      agentGuard(who, p.counterId);
      const body = await readJson(req);
      return [200, fn(b, p.counterId, body, who)];
    }, { role: 'agent' });
  counterAction('open', (b, id, body, who) => b.setCounterStatus(id, 'open', body.agentUserId !== undefined ? body.agentUserId : who.user.role === 'agent' ? who.user.id : undefined));
  counterAction('pause', (b, id) => b.setCounterStatus(id, 'paused'));
  counterAction('close', (b, id) => b.setCounterStatus(id, 'closed'));
  counterAction('call-next', (b, id) => b.callNext(id));
  counterAction('call-ticket', (b, id, body) => {
    if (!body.ticketId) throw bad('ticketId', 'required', 'ticketId required');
    return b.callTicket(id, body.ticketId);
  });
  counterAction('recall', (b, id) => b.recall(id));
  counterAction('start', (b, id) => b.start(id));
  counterAction('complete', (b, id) => b.complete(id));
  counterAction('miss', (b, id) => b.miss(id));
  counterAction('transfer', (b, id, body) => {
    if (!body.toServiceId) throw bad('toServiceId', 'required', 'toServiceId required');
    if (body.position !== undefined && !['front', 'back'].includes(body.position)) throw bad('position', 'not_in_options', 'position must be front or back', { allowed: ['front', 'back'] });
    return b.transfer(id, body.toServiceId, body.position);
  });

  // ---------------------------------------------------------------- tickets (per branch)
  route('GET', '/tickets', (req, res, p, q, who) => {
    const b = branchFor(who, q.branchId);
    const list = [...b.tickets.values()]
      .filter((t) => (!q.status || t.status === q.status) && (!q.serviceId || t.serviceId === q.serviceId) && (!q.number || t.number === q.number))
      .sort((x, y) => y.issuedAt - x.issuedAt)
      .map((t) => b.ticketOut(t));
    return [200, page(list, q)];
  });
  route('POST', '/tickets', async (req, res, p, q, who) => {
    const body = validate('TicketIssueRequest', await readJson(req));
    return [201, branchFor(who, body.branchId).issue(body)];
  }, { public: true });
  route('GET', '/tickets/{ticketId}', (req, res, p, q, who) => {
    const [b, t] = owned(who, 'tickets', p.ticketId, 'ticket');
    return [200, b.ticketOut(t)];
  });
  route('POST', '/tickets/{ticketId}/cancel', (req, res, p, q, who) => {
    const [b] = owned(who, 'tickets', p.ticketId, 'ticket');
    return [200, b.cancel(p.ticketId)];
  }, { role: 'agent' });
  route('GET', '/queues', (req, res, p, q, who) => {
    const b = branchFor(who, q.branchId);
    return [200, { items: b.activeServiceIds().map((s) => b.queueSummary(s)) }];
  }, { public: true });

  // ---------------------------------------------------------------- users
  route('GET', '/users', (req, res, p, q) => [200, { items: [...store.users.values()].filter((u) => !q.branchId || !u.branchIds.length || u.branchIds.includes(q.branchId)).map(userOut) }], { role: 'bank_admin' });
  route('GET', '/agents', (req, res, p, q, who) => {
    if (who.user.role === 'agent') throw new ApiError(403, 'forbidden', 'agents cannot list agents');
    const b = branchFor(who, q.branchId);
    const items = [...store.users.values()]
      .filter((u) => u.role === 'agent' && u.active && canAccessBranch(u, b.id))
      .map(({ id, displayName, counterId }) => ({ id, displayName, counterId }));
    return [200, { items }];
  });
  const assertCanGrant = (who, role) => {
    if (['superadmin', 'bank_admin'].includes(role) && who.user.role !== 'superadmin') throw new ApiError(403, 'forbidden', 'only superadmin can grant this role');
  };
  route('POST', '/users', async (req, res, p, q, who) => {
    const body = validate('UserInput', await readJson(req));
    assertCanGrant(who, body.role);
    checkBranchIds(body.branchIds);
    if ([...store.users.values()].some((u) => u.username === body.username)) throw new ApiError(409, 'duplicate_username', 'username already used');
    const u = { id: newId('usr'), active: true, counterId: null, lastLoginAt: null, branchIds: [], ...body };
    store.users.set(u.id, u);
    store.addAudit(uid(who), null, 'user.create', 'user', u.id, null, userOut(u));
    return [201, userOut(u)];
  }, { role: 'bank_admin' });
  route('PATCH', '/users/{userId}', async (req, res, p, q, who) => {
    const u = must(store.users, p.userId, 'user');
    const body = await readJson(req);
    validate('UserInput', { username: u.username, displayName: u.displayName, role: u.role, ...body });
    if (body.role) assertCanGrant(who, body.role);
    checkBranchIds(body.branchIds);
    const before = userOut({ ...u });
    Object.assign(u, body);
    store.addAudit(uid(who), null, 'user.update', 'user', u.id, before, userOut(u));
    return [200, userOut(u)];
  }, { role: 'bank_admin' });
  route('DELETE', '/users/{userId}', (req, res, p, q, who) => {
    const u = must(store.users, p.userId, 'user');
    if (u.id === who.user.id) throw new ApiError(409, 'cannot_delete_self', 'cannot delete yourself');
    store.users.delete(u.id);
    store.addAudit(uid(who), null, 'user.delete', 'user', u.id, userOut(u), null);
    return [204];
  }, { role: 'bank_admin' });

  // ---------------------------------------------------------------- settings
  route('GET', '/settings/schema', () => [200, { version: settingsRegistry.version, items: settingsRegistry.settings }]);
  route('GET', '/settings', (req, res, p, q, who) => {
    requireFields(q, 'scope');
    const scopeId = q.scope === 'global' ? null : q.scopeId ?? null;
    if (q.scope === 'branch') branchFor(who, scopeId);
    return [200, { values: store.settingsAt(q.scope, scopeId), effective: store.effectiveSettings('all', q.scope === 'branch' ? scopeId : q.branchId ?? null, q.scope === 'service' ? scopeId : null) }];
  });
  route('PATCH', '/settings', async (req, res, p, q, who) => {
    const body = await readJson(req);
    const locked = Object.keys(body?.values ?? {}).filter((k) => !mayEdit(who.user.role, settingEditRole(k)));
    if (locked.length) throw new ApiError(403, 'forbidden', `only superadmin can change ${locked.join(', ')}`);
    return [200, store.patchSettings(body, uid(who))];
  }, { role: 'bank_admin' });

  // ---------------------------------------------------------------- texts
  route('GET', '/texts/catalog', () => [200, { version: stringsCatalog.version, items: stringsCatalog.strings }]);
  route('GET', '/texts', (req, res, p, q, who) => {
    if (!['global', 'branch'].includes(q.scope)) throw bad('scope', 'not_in_options', 'scope must be global or branch', { allowed: ['global', 'branch'] });
    const scopeId = q.scope === 'global' ? null : branchFor(who, q.scopeId).id;
    return [200, { values: store.textsAt(q.scope, scopeId), effective: store.effectiveTexts('all', scopeId) }];
  });
  route('PATCH', '/texts', async (req, res, p, q, who) => [200, store.patchTexts(await readJson(req), uid(who))], { role: 'bank_admin' });

  // ---------------------------------------------------------------- displays (per branch, auto-registered)
  route('GET', '/displays', (req, res, p, q, who) => [200, { items: [...branchFor(who, q.branchId).displays.values()] }]);
  route('GET', '/displays/{displayId}', (req, res, p, q, who) => [200, owned(who, 'displays', p.displayId, 'display')[1]]);
  route('PATCH', '/displays/{displayId}', async (req, res, p, q, who) => {
    const [b, d] = owned(who, 'displays', p.displayId, 'display');
    const body = validate('DisplayInput', await readJson(req));
    const errors = [];
    if (body.playlistId && !b.playlists.has(body.playlistId)) errors.push(issue('playlistId', 'unknown_reference', 'unknown playlist for this branch', { entity: 'playlist' }));
    for (const k of Object.keys(body.layoutOverrides ?? {})) {
      const def = store.defs.get(k);
      const path = `layoutOverrides.${k}`;
      if (!def) errors.push(issue(path, 'unknown_key', `${k}: unknown setting`));
      else if (def.replacedBy) errors.push(issue(path, 'deprecated_key', `${k}: deprecated, set ${def.replacedBy} instead`, { replacedBy: def.replacedBy }));
      else if (!def.audience.includes('display') || def.type === 'asset') errors.push(issue(path, 'not_overridable', `${k} cannot be overridden per display`));
      else errors.push(...checkSettingValue(def, body.layoutOverrides[k], 'layoutOverrides'));
    }
    if (errors.length) throw invalid('invalid display', errors);
    const before = { ...d };
    Object.assign(d, body, { isNew: false });
    b.audit(uid(who), 'display.update', 'display', d.id, before, d);
    if ('playlistId' in body) b.notifyPlaylist(d.id);
    return [200, d];
  }, { role: 'branch_manager' });
  route('DELETE', '/displays/{displayId}', (req, res, p, q, who) => {
    const [b, d] = owned(who, 'displays', p.displayId, 'display');
    b.displays.delete(d.id);
    hub.forgetDisplay(d.id);
    b.audit(uid(who), 'display.delete', 'display', d.id, d, null);
    return [204];
  }, { role: 'branch_manager' });
  route('POST', '/displays/{displayId}/command', async (req, res, p, q, who) => {
    const [b, d] = owned(who, 'displays', p.displayId, 'display');
    const body = validate('DisplayCommand', await readJson(req));
    if (d.status !== 'online') throw new ApiError(409, 'display_offline', 'display is not connected');
    b.emitTargeted('display.command', { displayId: d.id, command: body.command, args: body.args ?? {} }, { client: 'display', displayId: d.id });
    b.audit(uid(who), 'display.command', 'display', d.id, null, body);
    return [202, { sent: true }];
  }, { role: 'branch_manager' });

  // ---------------------------------------------------------------- ads & playlists (per branch)
  route('GET', '/ads', (req, res, p, q, who) => [200, { items: [...branchFor(who, q.branchId).ads.values()] }]);
  route('POST', '/ads', async (req, res, p, q, who) => {
    const { fields, file } = await readMultipart(req, MAX_UPLOAD, 'file exceeds 500 MB');
    const b = branchFor(who, fields.branchId || q.branchId);
    if (!['image/png', 'image/jpeg', 'video/mp4'].includes(file.mimeType)) throw new ApiError(415, 'unsupported_media', 'only video/mp4, image/png, image/jpeg');
    const ad = addAd(b, {
      id: newId('ad'),
      title: fields.title || file.filename || 'ad',
      mimeType: file.mimeType,
      buffer: file.buffer,
      durationSec: fields.durationSec ? Number(fields.durationSec) : null,
    });
    b.audit(uid(who), 'ad.create', 'ad', ad.id, null, ad);
    return [201, ad];
  }, { role: 'branch_manager' });
  route('DELETE', '/ads/{adId}', (req, res, p, q, who) => {
    const [b, ad] = owned(who, 'ads', p.adId, 'ad');
    const playlistIds = [...b.playlists.values()].filter((pl) => pl.items.some((i) => i.adId === ad.id)).map((pl) => pl.id);
    if (playlistIds.length) throw new ApiError(409, 'ad_in_use', 'ad is used in a playlist', { playlistIds });
    b.ads.delete(ad.id);
    b.adFiles.delete(ad.id);
    b.audit(uid(who), 'ad.delete', 'ad', ad.id, ad, null);
    return [204];
  }, { role: 'branch_manager' });
  route('GET', '/ads/{adId}/file', (req, res, p) => {
    const [b, ad] = store.owner('ads', p.adId, 'ad');
    sendFile(req, res, b.adFiles.get(ad.id), ad);
  }, { public: true });

  // ---------------------------------------------------------------- assets (bank-wide client branding)
  route('GET', '/assets', (req, res, p, q) => [200, { items: [...store.assets.values()].filter((a) => !q.kind || a.kind === q.kind) }]);
  route('POST', '/assets', async (req, res, p, q, who) => {
    const { fields, file } = await readMultipart(req, MAX_ASSET, 'file exceeds 20 MB');
    if (!mayEdit(who.user.role, assetEditRole(fields.kind))) throw new ApiError(403, 'forbidden', `only superadmin can upload ${fields.kind} assets`);
    const asset = store.addAsset({ kind: fields.kind, name: fields.name || file.filename, buffer: file.buffer, language: fields.language || null });
    store.addAudit(uid(who), null, 'asset.create', 'asset', asset.id, null, asset);
    store.emitAssets();
    return [201, asset];
  }, { role: 'bank_admin' });
  route('GET', '/assets/{assetId}', (req, res, p) => [200, must(store.assets, p.assetId, 'asset')]);
  route('DELETE', '/assets/{assetId}', (req, res, p, q, who) => {
    const a = must(store.assets, p.assetId, 'asset');
    if (!mayEdit(who.user.role, assetEditRole(a.kind))) throw new ApiError(403, 'forbidden', `only superadmin can delete ${a.kind} assets`);
    store.deleteAsset(a.id, uid(who));
    return [204];
  }, { role: 'bank_admin' });
  route('GET', '/assets/{assetId}/file', (req, res, p) => {
    const a = must(store.assets, p.assetId, 'asset');
    sendFile(req, res, store.assetFiles.get(a.id), a);
  }, { public: true });
  route('GET', '/client-profile/export', (req, res) => {
    const buf = exportProfile(store);
    const name = `client-profile-${new Date().toISOString().slice(0, 10)}.zip`;
    res.writeHead(200, { 'content-type': 'application/zip', 'content-length': buf.length, 'content-disposition': `attachment; filename="${name}"` }).end(buf);
  }, { role: 'bank_admin' });
  route('POST', '/client-profile/import', async (req, res, p, q, who) => {
    const { file } = await readMultipart(req, 200 * 1024 * 1024, 'file exceeds 200 MB');
    return [200, importProfile(store, file.buffer, { dryRun: q.dryRun === 'true', userId: uid(who), role: who.user.role })];
  }, { role: 'bank_admin' });

  const checkPlaylistItems = (b, items = []) => {
    const errors = [];
    items.forEach((i, n) => {
      const at = `items.${n}`;
      const ad = b.ads.get(i.adId);
      if (!ad) errors.push(issue(`${at}.adId`, 'unknown_reference', `unknown ad ${i.adId} in this branch`, { entity: 'ad' }));
      else if (ad.kind === 'image' && !i.durationSec) errors.push(issue(`${at}.durationSec`, 'duration_required', `image ad ${i.adId} needs durationSec`));
      const s = i.schedule;
      if (s?.startTime && s?.endTime && s.startTime >= s.endTime) errors.push(issue(`${at}.schedule.endTime`, 'range_order', `ad ${i.adId}: startTime must be before endTime`));
      if (s?.startDate && s?.endDate && s.startDate > s.endDate) errors.push(issue(`${at}.schedule.endDate`, 'range_order', `ad ${i.adId}: startDate must not be after endDate`));
    });
    if (errors.length) throw invalid('invalid playlist items', errors);
  };
  const normItems = (items) => items?.map((i) => ({ weight: 1, schedule: null, ...i }));
  const notifyPlaylistUsers = (b, playlistId) => {
    for (const d of b.displays.values()) if (d.playlistId === playlistId) b.notifyPlaylist(d.id);
  };
  route('GET', '/playlists', (req, res, p, q, who) => [200, { items: [...branchFor(who, q.branchId).playlists.values()] }]);
  route('POST', '/playlists', async (req, res, p, q, who) => {
    const body = await readJson(req);
    body.items = normItems(body.items);
    validate('PlaylistInput', body);
    const b = branchFor(who, body.branchId);
    checkPlaylistItems(b, body.items);
    const pl = { id: newId('pl'), ...body, branchId: b.id, updatedAt: new Date().toISOString() };
    b.playlists.set(pl.id, pl);
    b.audit(uid(who), 'playlist.create', 'playlist', pl.id, null, pl);
    return [201, pl];
  }, { role: 'branch_manager' });
  route('GET', '/playlists/{playlistId}', (req, res, p, q, who) => [200, owned(who, 'playlists', p.playlistId, 'playlist')[1]]);
  route('PATCH', '/playlists/{playlistId}', async (req, res, p, q, who) => {
    const [b, pl] = owned(who, 'playlists', p.playlistId, 'playlist');
    const body = await readJson(req);
    if ('branchId' in body && body.branchId !== b.id) throw bad('branchId', 'immutable', 'a playlist cannot move to another branch');
    if (body.items) body.items = normItems(body.items);
    validate('PlaylistInput', { branchId: b.id, name: pl.name, items: pl.items, ...body });
    checkPlaylistItems(b, body.items);
    const before = { ...pl };
    Object.assign(pl, body, { updatedAt: new Date().toISOString() });
    b.audit(uid(who), 'playlist.update', 'playlist', pl.id, before, pl);
    notifyPlaylistUsers(b, pl.id);
    return [200, pl];
  }, { role: 'branch_manager' });
  route('DELETE', '/playlists/{playlistId}', (req, res, p, q, who) => {
    const [b, pl] = owned(who, 'playlists', p.playlistId, 'playlist');
    const displayIds = [...b.displays.values()].filter((d) => d.playlistId === pl.id).map((d) => d.id);
    if (displayIds.length) throw new ApiError(409, 'playlist_in_use', 'playlist is assigned to a display', { displayIds });
    b.playlists.delete(pl.id);
    b.audit(uid(who), 'playlist.delete', 'playlist', pl.id, pl, null);
    return [204];
  }, { role: 'branch_manager' });

  // ---------------------------------------------------------------- stats & audit
  const statsQuery = (q, who) => ({ ...q, branchIds: scopeBranches(who, q.branchId) });
  route('GET', '/stats/summary', (req, res, p, q, who) => (requireFields(q, 'from', 'to'), [200, store.statsSummary(statsQuery(q, who))]));
  route('GET', '/stats/timeseries', (req, res, p, q, who) => (requireFields(q, 'from', 'to', 'metric', 'interval'), [200, store.statsTimeseries(statsQuery(q, who))]));
  route('GET', '/stats/breakdown', (req, res, p, q, who) => {
    requireFields(q, 'from', 'to', 'by');
    if (q.by === 'agent' && RANK[who.user.role] < RANK.bank_admin) throw new ApiError(403, 'forbidden', 'per-agent stats are for admins only');
    return [200, store.statsBreakdown(statsQuery(q, who))];
  });
  route('GET', '/stats/export', (req, res, p, q, who) => {
    requireFields(q, 'from', 'to');
    const format = q.format ?? 'xlsx';
    if (!['xlsx', 'csv'].includes(format)) throw bad('format', 'not_in_options', 'format must be xlsx or csv', { allowed: ['xlsx', 'csv'] });
    const { cols, rows } = store.exportRows(statsQuery(q, who), { includeAgent: RANK[who.user.role] >= RANK.bank_admin });
    const name = `tickets_${q.from.slice(0, 10)}_${q.to.slice(0, 10)}`;
    if (format === 'xlsx') {
      const buf = buildXlsx('Tickets', cols, rows);
      return void res.writeHead(200, { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content-disposition': `attachment; filename="${name}.xlsx"`, 'content-length': buf.length }).end(buf);
    }
    const esc = (v) => (v == null ? '' : /[",\n;]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : String(v));
    const csv = '﻿' + [cols, ...rows].map((r) => r.map(esc).join(',')).join('\r\n') + '\r\n';
    res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${name}.csv"` }).end(csv);
  });
  route('GET', '/audit', (req, res, p, q, who) => {
    const from = q.from ? Date.parse(q.from) : -Infinity;
    const to = q.to ? Date.parse(q.to) : Infinity;
    const branches = scopeBranches(who, q.branchId);
    const allBranches = !who.user.branchIds.length && !q.branchId;
    const list = store.audit.filter((a) => {
      const at = Date.parse(a.at);
      return at >= from && at < to && (allBranches || branches.includes(a.branchId)) && (!q.userId || a.userId === q.userId) && (!q.action || a.action === q.action);
    });
    return [200, page(list, q)];
  }, { role: 'branch_manager' });

  // ---------------------------------------------------------------- mock-only controls (not in the contract)
  route('GET', '/_mock/info', () => [200, mockControls.info()], { public: true });
  route('POST', '/_mock/sim', async (req) => [200, mockControls.sim(await readJson(req))], { public: true });
  route('POST', '/_mock/burst', async (req) => [202, mockControls.burst(await readJson(req))], { public: true });
  route('POST', '/_mock/close-day', (req, res, p, q) => {
    for (const b of store.branches.values()) if (!q.branchId || q.branchId === b.id) b.closeDay(null);
    return [200, { closed: true }];
  }, { public: true });
  route('POST', '/_mock/reset', () => [200, mockControls.reset()], { public: true });
  route('POST', '/_mock/drop-streams', () => [200, { dropped: hub.dropStreams() }], { public: true });
  route('POST', '/_mock/profile/{name}', (req, res, p) => {
    if (!DEMO_PROFILES[p.name]) throw new ApiError(404, 'not_found', `demo profiles: ${Object.keys(DEMO_PROFILES).join(', ')}`);
    return [200, importProfile(store, demoProfile(p.name))];
  }, { public: true });

  // ---------------------------------------------------------------- dispatcher
  return async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const origin = req.headers.origin;
    if (origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
      res.setHeader('access-control-allow-origin', origin);
      res.setHeader('access-control-allow-credentials', 'true');
      res.setHeader('vary', 'origin');
    }
    if (req.method === 'OPTIONS') {
      return void res.writeHead(204, {
        'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
        'access-control-allow-headers': 'authorization,content-type,range,if-none-match,x-device-name,x-app-version',
        'access-control-max-age': '600',
      }).end();
    }
    const path = url.pathname;
    const q = Object.fromEntries(url.searchParams);
    let methodMismatch = false;
    for (const r of routes) {
      const m = r.re.exec(path);
      if (!m) continue;
      if (r.method !== req.method) {
        methodMismatch = true;
        continue;
      }
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      try {
        const who = authorize(req, r.opts);
        const out = await r.handler(req, res, params, q, who);
        if (Array.isArray(out) && !res.headersSent) send(res, out[0], out[1]);
        // A change names the table it touched on /events (the Go API's triggers do the same).
        const status = Array.isArray(out) ? out[0] : res.statusCode;
        if (req.method !== 'GET' && status < 300 && q.dryRun !== 'true' && !path.startsWith('/auth/')) {
          if (path.startsWith('/_mock/profile/')) hub.notify('services');
          else hub.notify(tableOfPath(path));
        }
      } catch (err) {
        if (!res.headersSent) sendError(res, err);
      }
      return;
    }
    send(res, methodMismatch ? 405 : 404, { error: { code: methodMismatch ? 'method_not_allowed' : 'not_found', message: `${req.method} ${path}` } });
  };
}
