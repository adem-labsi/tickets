// In-memory store: bank-wide data + one Branch per branch.
// Store emits:
//   'event'    { type, id, ts, branchId, data }               → broadcast to the branch's clients
//   'targeted' { type, ts, branchId, data, to: { client, displayId? } } → no id
import { EventEmitter } from 'node:events';
import { randomUUID, createHash } from 'node:crypto';
import { settingsRegistry, stringsCatalog, checkSettingValue, checkTextValue, issue } from './contracts.mjs';
import { unzip } from './zip.mjs';

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
const notFound = (what) => new ApiError(404, 'not_found', `${what} not found`);
const conflict = (code, message) => new ApiError(409, code, message);
/** 400 validation_failed; issues = ValidationIssue[] (models.schema.json) */
export const invalid = (message, issues) => new ApiError(400, 'validation_failed', message, issues);
/** 400 validation_failed for one field */
export const bad = (path, code, message, params) => invalid(message, [issue(path, code, message, params)]);

export const iso = (ms) => new Date(ms).toISOString();
const isoOrNull = (ms) => (ms == null ? null : iso(ms));
export const newId = (prefix) => `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const DEFAULT_SERVICE_SEC = 240;

// ------------------------------------------------------------------ assets
/** Allowed file types per asset kind (see AssetKind in models.schema.json) */
export const ASSET_MIME = {
  logo: ['image/png', 'image/svg+xml'],
  logoMono: ['image/png', 'image/svg+xml'],
  icon: ['image/png', 'image/svg+xml'],
  ticketLogo: ['image/png'],
  background: ['image/png', 'image/jpeg'],
  font: ['font/ttf', 'font/otf'],
  voicePack: ['application/zip'],
};
export const MAX_ASSET = 20 * 1024 * 1024;
/** File type from the content, never from the client's header or file name */
export function sniffMime(buf) {
  const head = buf.subarray(0, 4).toString('hex');
  if (head === '89504e47') return 'image/png';
  if (head.startsWith('ffd8ff')) return 'image/jpeg';
  if (head === '504b0304') return 'application/zip';
  if (head === '00010000' || head === '74727565') return 'font/ttf'; // 0x00010000 or 'true'
  if (head === '4f54544f') return 'font/otf'; // 'OTTO'
  const text = buf.subarray(0, 1024).toString('utf8').trimStart();
  if (text.startsWith('<') && /<svg[\s>]/.test(text)) return 'image/svg+xml';
  return null;
}
/** Clip file names listed anywhere under pack.json "clips" */
function clipFiles(node, out = []) {
  if (typeof node === 'string') out.push(node);
  else if (node && typeof node === 'object') for (const v of Object.values(node)) clipFiles(v, out);
  return out;
}
/** Voice pack zip: pack.json at the root, matching lang, every listed clip present */
export function checkVoicePack(buf, language) {
  let files;
  try {
    files = unzip(buf);
  } catch (e) {
    return [issue('file', 'voice_pack_invalid', `not a readable zip: ${e.message}`)];
  }
  const raw = files.get('pack.json');
  if (!raw) return [issue('pack.json', 'voice_pack_invalid', 'pack.json missing at the root of the zip')];
  let pack;
  try {
    pack = JSON.parse(raw.toString('utf8'));
  } catch {
    return [issue('pack.json', 'voice_pack_invalid', 'pack.json is not valid JSON')];
  }
  const errors = [];
  if (pack.lang !== language) errors.push(issue('pack.json', 'voice_pack_language', `pack.json lang is ${JSON.stringify(pack.lang)}, expected ${language}`, { expected: language }));
  if (!pack.clips || typeof pack.clips !== 'object') errors.push(issue('pack.json', 'voice_pack_invalid', 'pack.json has no clips'));
  for (const f of clipFiles(pack.clips)) if (!files.has(f)) errors.push(issue(f, 'voice_clip_missing', `missing clip ${f}`, { clip: f }));
  return errors;
}
const WEEKDAY = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

// ====================================================================== Store
export class Store extends EventEmitter {
  /** @param {{ speed?: number }} opts  speed divides policy timers (grace, auto-recall) */
  constructor({ speed = 1 } = {}) {
    super();
    this.speed = speed;
    this.defs = new Map(settingsRegistry.settings.map((d) => [d.key, d]));
    this.textDefs = new Map(stringsCatalog.strings.map((d) => [d.key, d]));
    this.timers = new Set();
    this.reset();
  }

  reset() {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.eventId = 0;
    this.branches = new Map();
    this.services = new Map();
    this.priorityCategories = new Map();
    this.users = new Map();
    this.sessions = new Map(); // sessionToken → userId
    this.settingValues = new Map(); // `${scope}|${scopeId ?? ''}|${key}` → { value, updatedAt, updatedBy }
    this.textValues = new Map(); // `${scope}|${scopeId ?? ''}|${key}` → { value, updatedAt, updatedBy }
    this.assets = new Map();
    this.assetFiles = new Map(); // assetId → Buffer
    this.audit = [];
  }

  // ------------------------------------------------------------------ events & timers
  emitEvent(branchId, type, data) {
    this.eventId += 1;
    this.emit('event', { type, id: this.eventId, ts: iso(Date.now()), branchId, data });
  }
  emitTargeted(branchId, type, data, to) {
    this.emit('targeted', { type, ts: iso(Date.now()), branchId, data, to });
  }
  later(ms, fn) {
    const t = setTimeout(() => {
      this.timers.delete(t);
      fn();
    }, Math.max(1, ms / this.speed));
    this.timers.add(t);
    return t;
  }
  cancelTimer(t) {
    if (t) {
      clearTimeout(t);
      this.timers.delete(t);
    }
  }

  // ------------------------------------------------------------------ lookups
  addBranch(info) {
    const b = new Branch(this, info);
    this.branches.set(b.id, b);
    return b;
  }
  branch(id) {
    const b = this.branches.get(id);
    if (!b) throw notFound('branch');
    return b;
  }
  /** Find the branch that owns an object: kind = counters | tickets | displays | ads | playlists */
  owner(kind, id, what) {
    for (const b of this.branches.values()) if (b[kind].has(id)) return [b, b[kind].get(id)];
    throw notFound(what);
  }
  displayByKey(key) {
    for (const b of this.branches.values()) for (const d of b.displays.values()) if (d.key === key) return [b, d];
    return [null, null];
  }

  // ------------------------------------------------------------------ settings
  settingKey(scope, scopeId, key) {
    return `${scope}|${scopeId ?? ''}|${key}`;
  }
  /** Effective value: service → branch → global → default */
  setting(key, branchId = null, serviceId = null) {
    const def = this.defs.get(key);
    if (!def) throw new Error(`Unknown setting ${key}`);
    if (def.replacedBy) return this.setting(def.replacedBy, branchId, serviceId); // deprecated alias
    const chain = [];
    if (serviceId && def.scopes.includes('service')) chain.push(['service', serviceId]);
    if (branchId && def.scopes.includes('branch')) chain.push(['branch', branchId]);
    if (def.scopes.includes('global')) chain.push(['global', null]);
    for (const [scope, id] of chain) {
      const v = this.settingValues.get(this.settingKey(scope, id, key));
      if (v) return v.value;
    }
    return def.default;
  }
  /** audience: 'all' | 'dashboard' | 'display' | 'kiosk' | 'counter' */
  effectiveSettings(audience, branchId = null, serviceId = null) {
    const out = {};
    for (const def of this.defs.values()) {
      if (audience === 'all' || def.audience.includes(audience)) out[def.key] = this.setting(def.key, branchId, serviceId);
    }
    return out;
  }
  settingsAt(scope, scopeId) {
    const values = [];
    for (const [k, v] of this.settingValues) {
      const [s, id, key] = k.split('|');
      if (s === scope && (id || null) === (scopeId ?? null)) {
        values.push({ key, scope, scopeId: scopeId ?? null, value: v.value, updatedAt: iso(v.updatedAt), updatedBy: v.updatedBy });
      }
    }
    return values;
  }
  patchSettings({ scope, scopeId = null, values }, userId) {
    this.checkScope(scope, scopeId, ['global', 'branch', 'service']);
    if (scope === 'global') scopeId = null;
    if (!values || typeof values !== 'object' || Array.isArray(values)) throw bad('values', 'invalid_type', 'values must be an object', { expected: 'object' });
    const errors = [];
    for (const [key, value] of Object.entries(values)) errors.push(...this.checkSettingEntry(key, value, scope));
    if (errors.length) throw invalid('invalid settings', errors);
    const before = Object.fromEntries(Object.keys(values).map((k) => [k, this.settingValues.get(this.settingKey(scope, scopeId, k))?.value ?? null]));
    for (const [key, value] of Object.entries(values)) {
      const k = this.settingKey(scope, scopeId, key);
      if (value === null) this.settingValues.delete(k);
      else this.settingValues.set(k, { value, updatedAt: Date.now(), updatedBy: userId ?? null });
    }
    this.addAudit(userId, scope === 'branch' ? scopeId : null, 'settings.update', 'settings', scopeId, before, values);
    // Notify affected branches; 'effective' is filled per client by the WS hub.
    const targets = scope === 'branch' ? [this.branch(scopeId)] : [...this.branches.values()];
    for (const b of targets) {
      this.emitEvent(b.id, 'settings.changed', { keys: Object.keys(values), effective: null });
      for (const s of this.services.keys()) b.emitQueue(s); // estimates/policies may have changed
    }
    return { values: this.settingsAt(scope, scopeId), effective: this.effectiveSettings('all', scope === 'branch' ? scopeId : null, scope === 'service' ? scopeId : null) };
  }

  /** scope / scopeId of a PATCH /settings or /texts body */
  checkScope(scope, scopeId, allowed) {
    if (!allowed.includes(scope)) throw bad('scope', 'not_in_options', `scope must be one of ${allowed.join(', ')}`, { allowed });
    if (scope === 'branch' && !this.branches.has(scopeId)) throw bad('scopeId', 'unknown_reference', 'unknown branch scopeId', { entity: 'branch' });
    if (scope === 'service' && !this.services.has(scopeId)) throw bad('scopeId', 'unknown_reference', 'unknown service scopeId', { entity: 'service' });
  }
  /**
   * One key/value of a settings change at a scope. Returns ValidationIssue[].
   * prefix is prepended to paths (e.g. 'settings' for a client profile).
   */
  checkSettingEntry(key, value, scope, { prefix = '', assets = this.assets } = {}) {
    const path = prefix ? `${prefix}.${key}` : key;
    const def = this.defs.get(key);
    if (!def) return [issue(path, 'unknown_key', `${path}: unknown setting`)];
    if (def.replacedBy) return [issue(path, 'deprecated_key', `${path}: deprecated, set ${def.replacedBy} instead`, { replacedBy: def.replacedBy })];
    if (!def.scopes.includes(scope)) return [issue(path, 'scope_not_allowed', `${path}: not settable at scope ${scope}`, { scopes: def.scopes })];
    if (value === null) return [];
    const errors = checkSettingValue(def, value, prefix);
    return errors.length ? errors : this.checkAssetRef(def, value, assets, prefix);
  }
  /** For settings of type asset: the id must exist and be of an allowed kind. Returns ValidationIssue[]. */
  checkAssetRef(def, value, assets = this.assets, prefix = '') {
    if (def.type !== 'asset' || value === null) return [];
    const path = prefix ? `${prefix}.${def.key}` : def.key;
    const a = assets.get(value);
    if (!a) return [issue(path, 'asset_not_found', `${path}: unknown asset ${value}`)];
    if (!def.assetKinds.includes(a.kind)) return [issue(path, 'asset_kind', `${path}: asset ${value} is a ${a.kind}, expected ${def.assetKinds.join(' or ')}`, { allowed: def.assetKinds })];
    if (def.assetLanguage && a.language !== def.assetLanguage) return [issue(path, 'asset_language', `${path}: asset ${value} speaks ${a.language}, expected ${def.assetLanguage}`, { expected: def.assetLanguage })];
    return [];
  }

  // ------------------------------------------------------------------ UI texts
  /** Effective text: catalog default ← global override ← branch override, per language */
  text(key, branchId = null) {
    const def = this.textDefs.get(key);
    const out = { ...def.default };
    for (const [scope, id] of [['global', null], ['branch', branchId]]) {
      if (scope === 'branch' && !branchId) continue;
      Object.assign(out, this.textValues.get(this.settingKey(scope, id, key))?.value);
    }
    return out;
  }
  effectiveTexts(audience, branchId = null) {
    const out = {};
    for (const def of this.textDefs.values()) if (audience === 'all' || def.audience.includes(audience)) out[def.key] = this.text(def.key, branchId);
    return out;
  }
  textsAt(scope, scopeId) {
    const values = [];
    for (const [k, v] of this.textValues) {
      const [s, id, key] = k.split('|');
      if (s === scope && (id || null) === (scopeId ?? null)) values.push({ key, scope, scopeId: scopeId ?? null, value: v.value, updatedAt: iso(v.updatedAt), updatedBy: v.updatedBy });
    }
    return values;
  }
  patchTexts({ scope, scopeId = null, values }, userId) {
    this.checkScope(scope, scopeId, ['global', 'branch']);
    if (scope === 'global') scopeId = null;
    if (!values || typeof values !== 'object' || Array.isArray(values)) throw bad('values', 'invalid_type', 'values must be an object', { expected: 'object' });
    const errors = [];
    for (const [key, value] of Object.entries(values)) {
      const def = this.textDefs.get(key);
      if (!def) errors.push(issue(key, 'unknown_key', `${key}: unknown text`));
      else if (value !== null) errors.push(...checkTextValue(def, value));
    }
    if (errors.length) throw invalid('invalid texts', errors);
    const before = Object.fromEntries(Object.keys(values).map((k) => [k, this.textValues.get(this.settingKey(scope, scopeId, k))?.value ?? null]));
    for (const [key, value] of Object.entries(values)) {
      const k = this.settingKey(scope, scopeId, key);
      if (value === null) this.textValues.delete(k);
      else this.textValues.set(k, { value, updatedAt: Date.now(), updatedBy: userId ?? null });
    }
    this.addAudit(userId, scopeId, 'texts.update', 'texts', scopeId, before, values);
    const targets = scope === 'branch' ? [this.branch(scopeId)] : [...this.branches.values()];
    for (const b of targets) this.emitEvent(b.id, 'texts.changed', { keys: Object.keys(values), effective: null });
    return { values: this.textsAt(scope, scopeId), effective: this.effectiveTexts('all', scopeId) };
  }

  // ------------------------------------------------------------------ assets
  /** Validate an asset file for a kind. Throws ApiError; returns { mimeType, language }. */
  checkAsset(kind, buffer, language = null) {
    if (!ASSET_MIME[kind]) throw bad('kind', kind ? 'not_in_options' : 'required', `unknown asset kind ${kind}`, kind ? { allowed: Object.keys(ASSET_MIME) } : undefined);
    if (buffer.length > MAX_ASSET) throw new ApiError(413, 'too_large', 'file exceeds 20 MB');
    const mimeType = sniffMime(buffer);
    if (!ASSET_MIME[kind].includes(mimeType)) throw new ApiError(415, 'unsupported_media', `${kind} must be ${ASSET_MIME[kind].join(' or ')}`);
    if (kind !== 'voicePack') return { mimeType, language: null };
    if (!['fr', 'en', 'ar'].includes(language)) throw bad('language', language ? 'not_in_options' : 'required', 'language (fr, en or ar) is required for a voice pack', language ? { allowed: ['fr', 'en', 'ar'] } : undefined);
    const errors = checkVoicePack(buffer, language);
    if (errors.length) throw invalid('invalid voice pack', errors);
    return { mimeType, language };
  }
  /** Validate and store an asset. Pure data in, no HTTP. Returns the Asset. */
  addAsset({ id = newId('ast'), kind, name, buffer, language = null }) {
    const checked = this.checkAsset(kind, buffer, language);
    const asset = {
      id, kind, name: (name || kind).slice(0, 120), mimeType: checked.mimeType, sizeBytes: buffer.length,
      sha256: createHash('sha256').update(buffer).digest('hex'), language: checked.language,
      url: `/api/v1/assets/${id}/file`, createdAt: iso(Date.now()),
    };
    this.assets.set(id, asset);
    this.assetFiles.set(id, buffer);
    return asset;
  }
  /** Where an asset is used: settings at any scope, and service icons (AssetReference[]) */
  assetRefs(id) {
    const refs = [];
    for (const [k, v] of this.settingValues) {
      const [scope, scopeId, key] = k.split('|');
      if (this.defs.get(key)?.type === 'asset' && v.value === id) refs.push({ kind: 'setting', key, scope, scopeId: scopeId || null });
    }
    for (const s of this.services.values()) if (s.icon === id) refs.push({ kind: 'service', serviceId: s.id });
    return refs;
  }
  deleteAsset(id, userId) {
    const a = this.assets.get(id);
    if (!a) throw notFound('asset');
    const refs = this.assetRefs(id);
    if (refs.length) throw new ApiError(409, 'asset_in_use', 'asset is still referenced', refs);
    this.assets.delete(id);
    this.assetFiles.delete(id);
    this.addAudit(userId, null, 'asset.delete', 'asset', id, a, null);
    this.emitAssets();
  }
  emitAssets() {
    const assets = [...this.assets.values()];
    for (const b of this.branches.values()) this.emitEvent(b.id, 'assets.changed', { assets });
  }

  /** Display settings with the display's own overrides applied */
  displaySettings(branchId, display) {
    const out = this.effectiveSettings('display', branchId);
    for (const [k, v] of Object.entries(display?.layoutOverrides ?? {})) if (k in out) out[k] = v;
    return out;
  }

  // ------------------------------------------------------------------ audit
  addAudit(userId, branchId, action, entity, entityId, before, after) {
    const u = userId ? this.users.get(userId) : null;
    this.audit.unshift({ id: newId('aud'), at: iso(Date.now()), userId: userId ?? null, username: u?.username ?? 'system', branchId: branchId ?? null, action, entity, entityId: entityId ?? null, before: before ?? null, after: after ?? null });
  }

  // ------------------------------------------------------------------ stats (across branches)
  statsTickets({ from, to, branchIds, serviceId, counterId }) {
    const f = Date.parse(from);
    const tt = Date.parse(to);
    const dates = [['from', f], ['to', tt]].filter(([, v]) => Number.isNaN(v)).map(([k]) => issue(k, 'invalid_format', `${k} must be date-time`, { format: 'date-time' }));
    if (dates.length) throw invalid('from/to must be date-time', dates);
    const out = [];
    for (const b of this.branches.values()) {
      if (branchIds && !branchIds.includes(b.id)) continue;
      for (const t of [...b.history, ...b.tickets.values()]) {
        if (t.issuedAt >= f && t.issuedAt < tt && (!serviceId || t.serviceId === serviceId) && (!counterId || t.counterId === counterId)) out.push(t);
      }
    }
    return out;
  }
  static kpis(list) {
    const waits = list.filter((t) => t.calledAt).map((t) => (t.calledAt - t.issuedAt) / 1000).sort((a, b) => a - b);
    const svc = list.filter((t) => t.status === 'done' && t.servingAt && t.finishedAt).map((t) => (t.finishedAt - t.servingAt) / 1000);
    const avg = (a) => (a.length ? Math.round(a.reduce((s, x) => s + x, 0) / a.length) : null);
    return {
      issued: list.length,
      served: list.filter((t) => t.status === 'done').length,
      missed: list.filter((t) => t.status === 'missed' || (t.status === 'cancelled' && t.missCount > 0)).length,
      cancelled: list.filter((t) => t.status === 'cancelled').length,
      transferred: list.filter((t) => t.transferredFromServiceId).length,
      avgWaitSec: avg(waits),
      p90WaitSec: waits.length ? Math.round(waits[Math.min(waits.length - 1, Math.floor(waits.length * 0.9))]) : null,
      maxWaitSec: waits.length ? Math.round(waits.at(-1)) : null,
      avgServiceSec: avg(svc),
    };
  }
  statsSummary(q) {
    return { from: iso(Date.parse(q.from)), to: iso(Date.parse(q.to)), branchId: q.branchId ?? null, ...Store.kpis(this.statsTickets(q)) };
  }
  statsTimeseries(q) {
    const metrics = ['issued', 'served', 'missed', 'avgWaitSec', 'avgServiceSec'];
    if (!metrics.includes(q.metric)) throw bad('metric', 'not_in_options', 'invalid metric', { allowed: metrics });
    if (!['hour', 'day'].includes(q.interval)) throw bad('interval', 'not_in_options', 'invalid interval', { allowed: ['hour', 'day'] });
    const step = q.interval === 'hour' ? 3_600_000 : 86_400_000;
    const list = this.statsTickets(q);
    const start = Math.floor(Date.parse(q.from) / step) * step;
    const end = Date.parse(q.to);
    if ((end - start) / step > 2000) throw bad('interval', 'range_too_large', 'range too large for interval', { maxPoints: 2000 });
    const points = [];
    for (let t = start; t < end; t += step) {
      points.push({ t: iso(t), value: Store.kpis(list.filter((x) => x.issuedAt >= t && x.issuedAt < t + step))[q.metric] });
    }
    return { metric: q.metric, interval: q.interval, points };
  }
  counterName(id) {
    for (const b of this.branches.values()) if (b.counters.has(id)) return `${b.code} · ${b.counters.get(id).name.fr}`;
    return id;
  }
  statsBreakdown(q) {
    const list = this.statsTickets(q);
    const keyOf = {
      branch: (t) => [t.branchId, this.branches.get(t.branchId)?.name.fr ?? t.branchId],
      service: (t) => [t.serviceId, this.services.get(t.serviceId)?.name.fr ?? t.serviceId],
      counter: (t) => (t.counterId ? [t.counterId, this.counterName(t.counterId)] : null),
      agent: (t) => (t.agentUserId ? [t.agentUserId, this.users.get(t.agentUserId)?.displayName ?? t.agentUserId] : null),
      hourOfDay: (t) => {
        const h = String(new Date(t.issuedAt).getHours()).padStart(2, '0');
        return [h, `${h}:00`];
      },
    }[q.by];
    if (!keyOf) throw bad('by', 'not_in_options', 'invalid by', { allowed: ['branch', 'service', 'counter', 'agent', 'hourOfDay'] });
    const groups = new Map();
    for (const t of list) {
      const k = keyOf(t);
      if (!k) continue;
      if (!groups.has(k[0])) groups.set(k[0], { label: k[1], items: [] });
      groups.get(k[0]).items.push(t);
    }
    const items = [...groups.entries()]
      .map(([key, g]) => {
        const k = Store.kpis(g.items);
        return { key, label: g.label, issued: k.issued, served: k.served, missed: k.missed, avgWaitSec: k.avgWaitSec, avgServiceSec: k.avgServiceSec };
      })
      .sort((a, b) => a.key.localeCompare(b.key));
    return { by: q.by, items };
  }
  /** Rows for CSV/XLSX export. includeAgent=false hides agent names (non-admins). */
  exportRows(q, { includeAgent }) {
    const cols = ['branch', 'number', 'service', 'status', 'issuedAt', 'calledAt', 'servingAt', 'finishedAt', 'counter', ...(includeAgent ? ['agent'] : []), 'waitSec', 'serviceSec', 'recallCount', 'missCount', 'priority', 'transferredFrom'];
    const rows = this.statsTickets(q)
      .sort((a, b) => a.issuedAt - b.issuedAt)
      .map((t) => {
        const b = this.branches.get(t.branchId);
        return [
          b?.code, t.number, this.services.get(t.serviceId)?.code, t.status,
          isoOrNull(t.issuedAt), isoOrNull(t.calledAt), isoOrNull(t.servingAt), isoOrNull(t.finishedAt),
          b?.counters.get(t.counterId)?.number ?? null,
          ...(includeAgent ? [this.users.get(t.agentUserId)?.username ?? null] : []),
          t.calledAt ? Math.round((t.calledAt - t.issuedAt) / 1000) : null,
          t.servingAt && t.finishedAt && t.status === 'done' ? Math.round((t.finishedAt - t.servingAt) / 1000) : null,
          t.recallCount, t.missCount, t.priorityCategoryId, this.services.get(t.transferredFromServiceId)?.code ?? null,
        ];
      });
    return { cols, rows };
  }
}

// ====================================================================== Branch
export class Branch {
  constructor(store, { id, code, name, timezone = 'Africa/Algiers', active = true }) {
    this.store = store;
    Object.assign(this, { id, code, name, timezone, active });
    this.orderSeq = 0;
    this.tickets = new Map(); // today, id → internal ticket (ms timestamps)
    this.history = []; // previous days
    this.dailySeq = new Map(); // serviceId → last seq
    this.recentCalls = [];
    this.lastCallByService = new Map();
    this.normalsSincePriority = 0;
    this.counters = new Map();
    this.displays = new Map();
    this.ads = new Map();
    this.adFiles = new Map();
    this.playlists = new Map();
  }

  info() {
    return { id: this.id, code: this.code, name: this.name, timezone: this.timezone, active: this.active };
  }
  setting(key, serviceId = null) {
    return this.store.setting(key, this.id, serviceId);
  }
  emitEvent(type, data) {
    this.store.emitEvent(this.id, type, data);
  }
  emitTargeted(type, data, to) {
    this.store.emitTargeted(this.id, type, data, to);
  }
  audit(userId, action, entity, entityId, before, after) {
    this.store.addAudit(userId, this.id, action, entity, entityId, before, after);
  }

  // ------------------------------------------------------------------ opening hours
  /** Local wall-clock parts in the branch timezone */
  localParts(ms = Date.now()) {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone: this.timezone, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
        .formatToParts(ms)
        .map((p) => [p.type, p.value]),
    );
    return { weekday: WEEKDAY[parts.weekday], date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
  }
  openState(ms = Date.now()) {
    const { weekday, date, time } = this.localParts(ms);
    if (this.setting('hours.holidays').some((h) => h.date === date)) return { open: false, reason: 'holiday' };
    const margin = this.setting('hours.lastTicketMinutesBeforeClose');
    const minus = (hhmm, m) => {
      const t = Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)) - m;
      return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
    };
    const ranges = this.setting('hours.weekly')[String(weekday)] ?? [];
    return ranges.some((r) => time >= r.from && time < minus(r.to, margin)) ? { open: true, reason: null } : { open: false, reason: 'outsideHours' };
  }

  // ------------------------------------------------------------------ serialization
  ticketOut(t) {
    const waiting = t.status === 'waiting';
    const pos = waiting ? this.positionOf(t) : null;
    return {
      id: t.id,
      branchId: this.id,
      number: t.number,
      serviceId: t.serviceId,
      seq: t.seq,
      priorityCategoryId: t.priorityCategoryId,
      status: t.status,
      issuedAt: iso(t.issuedAt),
      calledAt: isoOrNull(t.calledAt),
      servingAt: isoOrNull(t.servingAt),
      finishedAt: isoOrNull(t.finishedAt),
      counterId: t.counterId,
      agentUserId: t.agentUserId,
      recallCount: t.recallCount,
      missCount: t.missCount,
      graceUntil: t.status === 'missed' ? isoOrNull(t.graceUntil) : null,
      transferredFromServiceId: t.transferredFromServiceId,
      position: pos,
      estimatedWaitSec: waiting ? this.estimateWaitSec(t.serviceId, pos) : null,
    };
  }
  counterRef(c) {
    return { id: c.id, number: c.number };
  }

  // ------------------------------------------------------------------ queue helpers
  priorityRank(t) {
    if (this.setting('priority.mode') !== 'categories' || !t.priorityCategoryId) return 0;
    return this.store.priorityCategories.get(t.priorityCategoryId)?.weight ?? 0;
  }
  sortForDispatch(list) {
    return list.sort((a, b) => this.priorityRank(b) - this.priorityRank(a) || a.order - b.order);
  }
  waitingIn(serviceId) {
    return this.sortForDispatch([...this.tickets.values()].filter((t) => t.status === 'waiting' && t.serviceId === serviceId));
  }
  positionOf(t) {
    return this.waitingIn(t.serviceId).indexOf(t) + 1;
  }
  avgServiceSec(serviceId) {
    const done = [...this.history, ...this.tickets.values()]
      .filter((t) => t.serviceId === serviceId && t.status === 'done' && t.servingAt && t.finishedAt)
      .slice(-50);
    if (!done.length) return DEFAULT_SERVICE_SEC;
    return done.reduce((s, t) => s + (t.finishedAt - t.servingAt) / 1000, 0) / done.length;
  }
  estimateWaitSec(serviceId, position) {
    const open = [...this.counters.values()].filter((c) => c.status === 'open' && c.serviceIds.includes(serviceId)).length;
    if (!open) return null;
    return Math.round((this.avgServiceSec(serviceId) * position) / open);
  }
  queueSummary(serviceId) {
    const waiting = this.waitingIn(serviceId);
    return {
      branchId: this.id,
      serviceId,
      waitingCount: waiting.length,
      estimatedWaitSec: this.estimateWaitSec(serviceId, waiting.length + 1),
      nextTickets: waiting.slice(0, 10).map((t) => this.ticketOut(t)),
      lastCall: this.lastCallByService.get(serviceId) ?? null,
    };
  }
  activeServiceIds() {
    return [...this.store.services.values()].filter((s) => s.active).map((s) => s.id);
  }
  emitQueue(...serviceIds) {
    for (const id of new Set(serviceIds)) if (this.store.services.has(id)) this.emitEvent('queue.updated', { queue: this.queueSummary(id) });
  }
  emitCounter(c) {
    this.emitEvent('counter.updated', { counter: { ...c } });
  }
  getCounter(id) {
    const c = this.counters.get(id);
    if (!c) throw notFound('counter');
    return c;
  }
  getTicket(id) {
    const t = this.tickets.get(id);
    if (!t) throw notFound('ticket');
    return t;
  }
  currentTicket(c) {
    return c.currentTicketId ? this.tickets.get(c.currentTicketId) ?? null : null;
  }
  finalize(t, status) {
    this.store.cancelTimer(t.timer);
    t.timer = null;
    t.status = status;
    t.finishedAt = Date.now();
  }
  releaseCounter(t) {
    const c = t.counterId ? this.counters.get(t.counterId) : null;
    if (c && c.currentTicketId === t.id) {
      c.currentTicketId = null;
      this.emitCounter(c);
    }
  }

  // ------------------------------------------------------------------ ticket lifecycle
  issue({ serviceId, priorityCategoryId = null }) {
    const s = this.store.services.get(serviceId);
    if (!s) throw notFound('service');
    if (!s.active) throw conflict('service_inactive', 'service is inactive');
    if (!this.active) throw conflict('branch_inactive', 'branch is inactive');
    if (priorityCategoryId && !this.store.priorityCategories.get(priorityCategoryId)?.active) throw bad('priorityCategoryId', 'unknown_reference', 'unknown priority category', { entity: 'priorityCategory' });
    if (this.setting('hours.enforce')) {
      const st = this.openState();
      if (!st.open) throw new ApiError(409, 'branch_closed', 'branch is closed', { reason: st.reason });
    }
    const max = this.setting('numbering.maxPerDay', serviceId);
    const seq = (this.dailySeq.get(serviceId) ?? 0) + 1;
    if (max > 0 && seq > max) throw conflict('daily_limit_reached', 'daily ticket limit reached for this service');
    this.dailySeq.set(serviceId, seq);
    const n = this.setting('numbering.startNumber', serviceId) - 1 + seq;
    const t = {
      id: newId('tk'),
      branchId: this.id,
      number: `${s.code}${String(n).padStart(this.setting('numbering.digits'), '0')}`,
      serviceId, seq, priorityCategoryId,
      status: 'waiting',
      issuedAt: Date.now(), calledAt: null, servingAt: null, finishedAt: null,
      counterId: null, agentUserId: null,
      recallCount: 0, missCount: 0, graceUntil: null, transferredFromServiceId: null,
      order: ++this.orderSeq, timer: null,
    };
    this.tickets.set(t.id, t);
    this.emitEvent('ticket.created', { ticket: this.ticketOut(t) });
    this.emitQueue(serviceId);
    return this.ticketOut(t);
  }

  pickNext(c) {
    const candidates = this.sortForDispatch([...this.tickets.values()].filter((t) => t.status === 'waiting' && c.serviceIds.includes(t.serviceId)));
    if (!candidates.length) return null;
    if (this.setting('priority.mode') === 'ratio') {
      const prio = candidates.filter((t) => t.priorityCategoryId);
      const normal = candidates.filter((t) => !t.priorityCategoryId);
      const due = this.normalsSincePriority >= this.setting('priority.ratioNormalPerPriority');
      const pick = (due && prio[0]) || normal[0] || prio[0];
      this.normalsSincePriority = pick.priorityCategoryId ? 0 : this.normalsSincePriority + 1;
      return pick;
    }
    return candidates[0];
  }

  assertCanCall(c) {
    if (c.status !== 'open') throw conflict('counter_not_open', 'counter is not open');
    const cur = this.currentTicket(c);
    if (cur?.status === 'called') throw conflict('current_ticket_active', 'current ticket is still called: start, miss or transfer it first');
    if (cur?.status === 'serving') this.complete(c.id);
  }

  callNext(counterId) {
    const c = this.getCounter(counterId);
    this.assertCanCall(c);
    const t = this.pickNext(c);
    if (!t) throw conflict('queue_empty', 'no waiting ticket for this counter');
    return this.doCall(c, t);
  }

  callTicket(counterId, ticketId) {
    const c = this.getCounter(counterId);
    const t = this.getTicket(ticketId);
    const inGrace = t.status === 'missed' && t.graceUntil && t.graceUntil > Date.now();
    if (t.status !== 'waiting' && !inGrace) throw conflict('ticket_not_callable', `ticket is ${t.status}${t.status === 'missed' ? ' (grace period over)' : ''}`);
    this.assertCanCall(c);
    return this.doCall(c, t);
  }

  doCall(c, t) {
    this.store.cancelTimer(t.timer);
    t.status = 'called';
    t.calledAt = Date.now();
    t.finishedAt = null;
    t.graceUntil = null;
    t.counterId = c.id;
    t.agentUserId = c.agentUserId;
    t.recallCount = 0;
    c.currentTicketId = t.id;
    this.pushRecent(t, c, false);
    this.emitEvent('ticket.called', { ticket: this.ticketOut(t), counter: this.counterRef(c) });
    this.emitCounter(c);
    this.emitQueue(t.serviceId);
    if (this.setting('missedCall.policy', t.serviceId) === 'autoRecall') this.scheduleAutoRecall(t, c);
    return this.ticketOut(t);
  }

  scheduleAutoRecall(t, c) {
    t.timer = this.store.later(this.setting('missedCall.autoRecallIntervalSec', t.serviceId) * 1000, () => {
      t.timer = null;
      if (t.status !== 'called' || c.currentTicketId !== t.id) return;
      if (t.recallCount < this.setting('missedCall.autoRecallCount', t.serviceId)) {
        t.recallCount += 1;
        this.pushRecent(t, c, true);
        this.emitEvent('ticket.recalled', { ticket: this.ticketOut(t), counter: this.counterRef(c), auto: true });
        this.scheduleAutoRecall(t, c);
      } else {
        this.applyMiss(t, 'autoRecallExhausted');
      }
    });
  }

  pushRecent(t, c, recall) {
    const call = { ticketId: t.id, number: t.number, serviceId: t.serviceId, counterId: c.id, counterNumber: c.number, calledAt: iso(Date.now()), recall };
    this.recentCalls.unshift(call);
    this.recentCalls.length = Math.min(this.recentCalls.length, 20);
    this.lastCallByService.set(t.serviceId, call);
  }

  requireCurrent(counterId, allowed) {
    const c = this.getCounter(counterId);
    const t = this.currentTicket(c);
    if (!t || !allowed.includes(t.status)) throw conflict('no_current_ticket', `counter has no ${allowed.join('/')} ticket`);
    return [c, t];
  }

  recall(counterId) {
    const [c, t] = this.requireCurrent(counterId, ['called']);
    t.recallCount += 1;
    t.calledAt = Date.now();
    this.pushRecent(t, c, true);
    this.emitEvent('ticket.recalled', { ticket: this.ticketOut(t), counter: this.counterRef(c), auto: false });
    return this.ticketOut(t);
  }

  start(counterId) {
    const [, t] = this.requireCurrent(counterId, ['called']);
    this.store.cancelTimer(t.timer);
    t.timer = null;
    t.status = 'serving';
    t.servingAt = Date.now();
    this.emitEvent('ticket.serving', { ticket: this.ticketOut(t) });
    return this.ticketOut(t);
  }

  complete(counterId) {
    const [, t] = this.requireCurrent(counterId, ['called', 'serving']);
    if (!t.servingAt) t.servingAt = Date.now();
    this.finalize(t, 'done');
    this.emitEvent('ticket.done', { ticket: this.ticketOut(t) });
    this.releaseCounter(t);
    return this.ticketOut(t);
  }

  miss(counterId) {
    const [, t] = this.requireCurrent(counterId, ['called']);
    return this.applyMiss(t, 'manual');
  }

  applyMiss(t, reason) {
    this.store.cancelTimer(t.timer);
    t.timer = null;
    const policy = this.setting('missedCall.policy', t.serviceId);
    t.missCount += 1;
    const c = t.counterId ? this.counters.get(t.counterId) : null;
    if (c?.currentTicketId === t.id) c.currentTicketId = null;
    let requeued = false;
    let cancelAfter = null;

    if ((policy === 'reinsert' || policy === 'moveToEnd') && reason === 'manual') {
      if (t.missCount > this.setting('missedCall.maxRequeues', t.serviceId)) {
        t.status = 'missed';
        cancelAfter = 'maxRequeuesReached';
      } else {
        t.status = 'waiting';
        t.order = policy === 'moveToEnd' ? ++this.orderSeq : this.orderAfter(t, this.setting('missedCall.reinsertAfter', t.serviceId));
        t.counterId = null;
        requeued = true;
      }
    } else if (policy === 'grace' && reason === 'manual') {
      const ms = this.setting('missedCall.graceMinutes', t.serviceId) * 60_000;
      t.status = 'missed';
      t.graceUntil = Date.now() + ms / this.store.speed;
      t.timer = this.store.later(ms, () => {
        t.timer = null;
        if (t.status === 'missed') this.cancelTicket(t, 'graceExpired');
      });
    } else {
      this.finalize(t, 'missed'); // cancel, autoRecall (manual or exhausted)
    }

    this.emitEvent('ticket.missed', { ticket: this.ticketOut(t), policy, requeued, reason });
    if (c) this.emitCounter(c);
    if (requeued) this.emitQueue(t.serviceId);
    if (cancelAfter) this.cancelTicket(t, cancelAfter);
    return this.ticketOut(t);
  }

  /** Order value that places t right after the n-th waiting ticket of its service */
  orderAfter(t, n) {
    const others = this.waitingIn(t.serviceId).filter((x) => x !== t);
    if (n >= others.length) return ++this.orderSeq;
    if (n === 0) return (others[0]?.order ?? this.orderSeq) - 0.5;
    return (others[n - 1].order + others[n].order) / 2;
  }

  transfer(counterId, toServiceId, position) {
    if (!this.setting('transfer.enabled')) throw new ApiError(403, 'transfer_disabled', 'transfers are disabled');
    if (!this.store.services.get(toServiceId)?.active) throw bad('toServiceId', 'unknown_reference', 'unknown or inactive target service', { entity: 'service' });
    const [c, t] = this.requireCurrent(counterId, ['called', 'serving']);
    const from = t.serviceId;
    this.store.cancelTimer(t.timer);
    t.timer = null;
    const pos = position ?? this.setting('transfer.position');
    const targetWaiting = this.waitingIn(toServiceId);
    t.order = pos === 'front' ? (targetWaiting[0]?.order ?? this.orderSeq) - 0.5 : ++this.orderSeq;
    t.serviceId = toServiceId;
    t.transferredFromServiceId = from;
    t.status = 'waiting';
    t.counterId = null;
    t.calledAt = null;
    t.servingAt = null;
    c.currentTicketId = null;
    this.emitEvent('ticket.transferred', { ticket: this.ticketOut(t), fromServiceId: from, toServiceId });
    this.emitCounter(c);
    this.emitQueue(from, toServiceId);
    return this.ticketOut(t);
  }

  cancel(ticketId) {
    const t = this.getTicket(ticketId);
    if (!['waiting', 'called', 'missed'].includes(t.status)) throw conflict('ticket_not_cancellable', `ticket is ${t.status}`);
    this.cancelTicket(t, 'manual');
    return this.ticketOut(t);
  }

  cancelTicket(t, reason, { emitQueue = true } = {}) {
    const wasWaiting = t.status === 'waiting';
    this.finalize(t, 'cancelled');
    this.emitEvent('ticket.cancelled', { ticket: this.ticketOut(t), reason });
    this.releaseCounter(t);
    if (wasWaiting && emitQueue) this.emitQueue(t.serviceId);
  }

  resetQueue(serviceId, userId) {
    if (!this.store.services.has(serviceId)) throw notFound('service');
    const waiting = this.waitingIn(serviceId);
    for (const t of waiting) this.cancelTicket(t, 'queueReset', { emitQueue: false });
    this.emitQueue(serviceId);
    this.audit(userId, 'queue.reset', 'service', serviceId, { waiting: waiting.length }, null);
    return { cancelled: waiting.length };
  }

  closeDay(userId) {
    if (this.setting('dayClose.unservedAction') === 'cancel') {
      for (const t of [...this.tickets.values()]) {
        if (['waiting', 'called', 'missed'].includes(t.status)) this.cancelTicket(t, 'dayClose', { emitQueue: false });
      }
    }
    const keep = [];
    for (const t of this.tickets.values()) {
      if (['done', 'missed', 'cancelled'].includes(t.status)) this.history.push(t);
      else keep.push(t);
    }
    this.tickets = new Map(keep.map((t) => [t.id, t]));
    if (this.setting('numbering.dailyReset')) this.dailySeq.clear();
    this.recentCalls = [];
    this.lastCallByService.clear();
    for (const s of this.activeServiceIds()) this.emitQueue(s);
    this.audit(userId, 'day.close', 'branch', this.id, null, null);
    this.emitEvent('day.closed', { date: this.localParts().date });
  }

  // ------------------------------------------------------------------ counters
  setCounterStatus(counterId, status, agentUserId) {
    const c = this.getCounter(counterId);
    const cur = this.currentTicket(c);
    if (status === 'closed' && cur && ['called', 'serving'].includes(cur.status)) throw conflict('current_ticket_active', 'finish the current ticket before closing');
    c.status = status;
    if (status === 'open' && agentUserId !== undefined) c.agentUserId = agentUserId;
    if (status === 'closed') c.agentUserId = null;
    this.emitCounter(c);
    for (const s of c.serviceIds) this.emitQueue(s); // estimates depend on open counters
    return { ...c };
  }

  // ------------------------------------------------------------------ snapshot
  snapshot(client, displayId = null) {
    const display = displayId ? this.displays.get(displayId) : null;
    const snap = {
      lastEventId: this.store.eventId,
      serverTime: iso(Date.now()),
      branch: this.info(),
      services: [...this.store.services.values()],
      priorityCategories: [...this.store.priorityCategories.values()],
      counters: [...this.counters.values()].map((c) => ({ ...c })),
      queues: this.activeServiceIds().map((s) => this.queueSummary(s)),
      recentCalls: this.recentCalls,
      settings: client === 'display' ? this.store.displaySettings(this.id, display) : this.store.effectiveSettings(client, this.id),
      texts: this.store.effectiveTexts(client, this.id),
      assets: [...this.store.assets.values()],
    };
    if (client === 'dashboard') snap.displays = [...this.displays.values()];
    if (client === 'display' && display) {
      snap.display = display;
      snap.playlist = display.playlistId ? this.resolvePlaylist(display.playlistId) : null;
    }
    return snap;
  }

  // ------------------------------------------------------------------ ads / playlists / displays
  resolvePlaylist(playlistId) {
    const p = this.playlists.get(playlistId);
    if (!p) return null;
    return {
      id: p.id,
      name: p.name,
      updatedAt: p.updatedAt,
      items: p.items
        .filter((i) => this.ads.has(i.adId))
        .map((i) => ({ ad: this.ads.get(i.adId), durationSec: i.durationSec ?? this.ads.get(i.adId).durationSec ?? 10, weight: i.weight ?? 1, schedule: i.schedule ?? null })),
    };
  }
  notifyPlaylist(displayId) {
    const d = this.displays.get(displayId);
    if (!d) return;
    this.emitTargeted('playlist.changed', { displayId, playlist: d.playlistId ? this.resolvePlaylist(d.playlistId) : null }, { client: 'display', displayId });
  }
  /** Displays are not authenticated: they identify with a stable key and are auto-registered. */
  registerDisplay({ key, name, appVersion }) {
    let d = [...this.displays.values()].find((x) => x.key === key);
    if (!d) {
      d = {
        id: newId('dsp'), branchId: this.id, key, name: name || 'Nouvel écran', location: '',
        status: 'offline', lastSeenAt: null, playlistId: this.playlists.keys().next().value ?? null, layoutOverrides: {}, appVersion: appVersion ?? null, isNew: true,
      };
      this.displays.set(d.id, d);
      this.audit(null, 'display.register', 'display', d.id, null, { key, name: d.name });
    }
    return d;
  }
  setDisplayStatus(displayId, status, appVersion) {
    const d = this.displays.get(displayId);
    if (!d) return;
    d.status = status;
    d.lastSeenAt = iso(Date.now());
    if (appVersion) d.appVersion = appVersion;
    this.emitTargeted('display.status', { displayId, status, lastSeenAt: d.lastSeenAt }, { client: 'dashboard' });
  }
}
