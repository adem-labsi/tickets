// Client profile: the bank's whole configuration (global settings, global text
// overrides, services, assets) as one zip, so a new installation is set up
// without touching code (Constitution Principle VI).
import { createHash } from 'node:crypto';
import { ApiError, newId } from './state.mjs';
import { validateModel, checkSettingValue, checkTextValue } from './contracts.mjs';
import { zip, unzip } from './zip.mjs';

const bad = (message, details) => new ApiError(400, 'validation_failed', message, details);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const SERVICE_FIELDS = ['code', 'name', 'active', 'sortOrder', 'color', 'icon'];

/** Global-scope stored values of a key/value map (settings or texts) */
function globals(map) {
  const out = {};
  for (const [k, v] of map) {
    const [scope, , key] = k.split('|');
    if (scope === 'global') out[key] = v.value;
  }
  return out;
}

export function exportProfile(store) {
  const assets = [...store.assets.values()];
  const profile = {
    format: 1,
    exportedAt: new Date().toISOString(),
    settings: globals(store.settingValues),
    texts: globals(store.textValues),
    services: [...store.services.values()].sort((a, b) => a.sortOrder - b.sortOrder).map((s) => Object.fromEntries(SERVICE_FIELDS.filter((f) => s[f] !== undefined).map((f) => [f, s[f]]))),
    assets,
  };
  return zip([['profile.json', JSON.stringify(profile, null, 2)], ...assets.map((a) => [`assets/${a.id}`, store.assetFiles.get(a.id)])]);
}

/**
 * Validate a profile zip completely, then apply it unless dryRun.
 * Returns ClientProfileImportResult. Throws 400 with every problem in details.
 */
export function importProfile(store, buffer, { dryRun = false, userId = null } = {}) {
  let files;
  try {
    files = unzip(buffer);
  } catch (e) {
    throw bad(`not a readable zip: ${e.message}`);
  }
  let profile;
  try {
    profile = JSON.parse(files.get('profile.json')?.toString('utf8'));
  } catch {
    throw bad('profile.json missing or not valid JSON');
  }
  const shape = validateModel('ClientProfile', profile);
  if (!shape.ok) throw bad('invalid profile.json', [shape.errors]);

  const errors = [];
  const changes = [];

  // ---- assets: reuse identical ones, validate the others
  const idMap = new Map(); // profile asset id → server asset id
  const lookup = new Map(store.assets); // what references may point to after import
  const toAdd = [];
  for (const meta of profile.assets) {
    const buf = files.get(`assets/${meta.id}`);
    if (!buf) {
      errors.push(`asset ${meta.id}: file assets/${meta.id} missing`);
      continue;
    }
    const sha256 = createHash('sha256').update(buf).digest('hex');
    if (sha256 !== meta.sha256) {
      errors.push(`asset ${meta.id}: sha256 does not match the file`);
      continue;
    }
    const existing = [...store.assets.values()].find((a) => a.sha256 === sha256 && a.kind === meta.kind && a.language === meta.language);
    if (existing) {
      idMap.set(meta.id, existing.id);
      changes.push({ type: 'asset', key: meta.name, action: 'reuse' });
      continue;
    }
    try {
      store.checkAsset(meta.kind, buf, meta.language);
    } catch (e) {
      errors.push(`asset ${meta.id}: ${e.message}${e.details ? ` (${[].concat(e.details).join('; ')})` : ''}`);
      continue;
    }
    const id = store.assets.has(meta.id) ? newId('ast') : meta.id;
    idMap.set(meta.id, id);
    lookup.set(id, { ...meta, id });
    toAdd.push({ id, kind: meta.kind, name: meta.name, buffer: buf, language: meta.language });
    changes.push({ type: 'asset', key: meta.name, action: 'add' });
  }
  const remap = (v) => (typeof v === 'string' && idMap.has(v) ? idMap.get(v) : v);

  // ---- settings (global scope, replaced as a whole)
  const settings = {};
  for (const [key, raw] of Object.entries(profile.settings)) {
    const def = store.defs.get(key);
    if (!def) errors.push(`${key}: unknown setting`);
    else if (def.replacedBy) errors.push(`${key}: deprecated, use ${def.replacedBy}`);
    else if (!def.scopes.includes('global')) errors.push(`${key}: not a bank-wide setting`);
    else {
      const value = def.type === 'asset' ? remap(raw) : raw;
      const e = checkSettingValue(def, value) ?? (value === null ? null : store.checkAssetRef(def, value, lookup));
      if (e) errors.push(e);
      else settings[key] = value;
    }
  }
  const currentSettings = globals(store.settingValues);
  diff('setting', currentSettings, settings, changes);

  // ---- texts (global overrides, replaced as a whole)
  for (const [key, value] of Object.entries(profile.texts)) {
    const def = store.textDefs.get(key);
    if (!def) errors.push(`${key}: unknown text`);
    else errors.push(...checkTextValue(def, value));
  }
  diff('text', globals(store.textValues), profile.texts, changes);

  // ---- services (upsert by code)
  const services = profile.services.map((s) => ({ ...s, icon: remap(s.icon ?? null) }));
  const codes = new Set();
  for (const s of services) {
    if (codes.has(s.code)) errors.push(`service ${s.code}: listed twice`);
    codes.add(s.code);
    if (s.icon != null && lookup.get(s.icon)?.kind !== 'icon') errors.push(`service ${s.code}: icon is not an asset of kind icon`);
    const cur = [...store.services.values()].find((x) => x.code === s.code);
    if (!cur) changes.push({ type: 'service', key: s.code, action: 'add' });
    else if (SERVICE_FIELDS.some((f) => f in s && !same(cur[f] ?? null, s[f]))) changes.push({ type: 'service', key: s.code, action: 'change' });
  }

  if (errors.length) throw bad('invalid client profile', errors);
  if (dryRun) return { dryRun: true, changes };

  // ---- apply (nothing above can fail any more)
  for (const a of toAdd) store.addAsset(a);
  for (const k of [...store.settingValues.keys()]) if (k.startsWith('global|')) store.settingValues.delete(k);
  for (const k of [...store.textValues.keys()]) if (k.startsWith('global|')) store.textValues.delete(k);
  const now = Date.now();
  for (const [key, value] of Object.entries(settings)) store.settingValues.set(store.settingKey('global', null, key), { value, updatedAt: now, updatedBy: userId });
  for (const [key, value] of Object.entries(profile.texts)) store.textValues.set(store.settingKey('global', null, key), { value, updatedAt: now, updatedBy: userId });
  for (const s of services) {
    const cur = [...store.services.values()].find((x) => x.code === s.code);
    if (cur) Object.assign(cur, s);
    else {
      const created = { id: newId('svc'), active: true, sortOrder: store.services.size, color: null, ...s };
      store.services.set(created.id, created);
    }
  }
  store.addAudit(userId, null, 'clientProfile.import', 'clientProfile', null, null, { changes });
  const settingKeys = changes.filter((c) => c.type === 'setting').map((c) => c.key);
  const textKeys = changes.filter((c) => c.type === 'text').map((c) => c.key);
  for (const b of store.branches.values()) {
    if (toAdd.length) store.emitEvent(b.id, 'assets.changed', { assets: [...store.assets.values()] });
    if (settingKeys.length) store.emitEvent(b.id, 'settings.changed', { keys: settingKeys, effective: null });
    if (textKeys.length) store.emitEvent(b.id, 'texts.changed', { keys: textKeys, effective: null });
    for (const s of store.services.keys()) b.emitQueue(s);
  }
  return { dryRun: false, changes };
}

function diff(type, before, after, changes) {
  for (const [key, value] of Object.entries(after)) {
    if (!(key in before)) changes.push({ type, key, action: 'add' });
    else if (!same(before[key], value)) changes.push({ type, key, action: 'change' });
  }
  for (const key of Object.keys(before)) if (!(key in after)) changes.push({ type, key, action: 'remove' });
}
