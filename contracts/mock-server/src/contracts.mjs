// Loads the shared contract files and exposes validators.
// The mock validates every WebSocket message it sends, so a drift between
// the mock and the contract is caught immediately.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const here = dirname(fileURLToPath(import.meta.url));
export const CONTRACTS_DIR = join(here, '..', '..');

const readJson = (name) => JSON.parse(readFileSync(join(CONTRACTS_DIR, name), 'utf8'));

export const modelsSchema = readJson('models.schema.json');
export const wsSchema = readJson('ws-events.schema.json');
export const settingsSchema = readJson('settings.schema.json');
export const settingsRegistry = readJson('settings.json');
export const stringsSchema = readJson('strings.schema.json');
export const stringsCatalog = readJson('strings.json');

const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false, allowUnionTypes: true, discriminator: true });
addFormats(ajv);
ajv.addSchema(modelsSchema);
ajv.addSchema(wsSchema);
ajv.addSchema(settingsSchema);
ajv.addSchema(stringsSchema);

const BASE = 'https://bank-queue.local/contracts/';
const cache = new Map();
function getValidator(ref) {
  if (!cache.has(ref)) {
    const fn = ajv.getSchema(BASE + ref);
    if (!fn) throw new Error(`Unknown schema ref ${ref}`);
    cache.set(ref, fn);
  }
  return cache.get(ref);
}

function check(ref, data, prefix = '') {
  const fn = getValidator(ref);
  if (fn(data)) return { ok: true, errors: null, issues: [] };
  return { ok: false, errors: ajv.errorsText(fn.errors, { dataVar: ref.split('/').pop() }), issues: ajvIssues(fn.errors, prefix) };
}

/** A ValidationIssue (models.schema.json), for error.details of validation_failed */
export function issue(path, code, message, params) {
  return { path, code, ...(params && { params }), message: message ?? (path ? `${path}: ${code}` : code) };
}
const joinPath = (...parts) => parts.filter((p) => p !== '' && p !== undefined && p !== null).join('.');

/** Ajv errors → ValidationIssue[]. prefix is prepended to every path. */
export function ajvIssues(errors, prefix = '') {
  const COMBINERS = ['oneOf', 'anyOf', 'if', 'not'];
  const specific = errors.filter((e) => !COMBINERS.includes(e.keyword));
  const list = specific.length ? specific : errors;
  const out = [];
  const seen = new Set();
  for (const e of list) {
    const at = joinPath(prefix, ...e.instancePath.split('/').slice(1));
    const p = e.params;
    let item;
    switch (e.keyword) {
      case 'required': item = issue(joinPath(at, p.missingProperty), 'required', e.message); break;
      case 'type': item = issue(at, 'invalid_type', e.message, { expected: p.type }); break;
      case 'minimum': case 'exclusiveMinimum': item = issue(at, 'out_of_range', e.message, { min: p.limit }); break;
      case 'maximum': case 'exclusiveMaximum': item = issue(at, 'out_of_range', e.message, { max: p.limit }); break;
      case 'enum': item = issue(at, 'not_in_options', e.message, { allowed: p.allowedValues }); break;
      case 'const': item = issue(at, 'not_in_options', e.message, { allowed: [p.allowedValue] }); break;
      case 'pattern': item = issue(at, 'invalid_format', e.message, { format: p.pattern }); break;
      case 'format': item = issue(at, 'invalid_format', e.message, { format: p.format }); break;
      case 'minLength': item = p.limit <= 1 ? issue(at, 'required', e.message) : issue(at, 'too_short', e.message, { minLength: p.limit }); break;
      case 'maxLength': item = issue(at, 'too_long', e.message, { maxLength: p.limit }); break;
      case 'minItems': item = p.limit <= 1 ? issue(at, 'required', e.message) : issue(at, 'too_short', e.message, { minItems: p.limit }); break;
      case 'maxItems': item = issue(at, 'too_long', e.message, { maxItems: p.limit }); break;
      case 'uniqueItems': item = issue(at, 'duplicate_item', e.message); break;
      case 'additionalProperties': item = issue(joinPath(at, p.additionalProperty), 'unknown_key', e.message); break;
      default: item = issue(at, 'invalid_value', e.message);
    }
    const k = `${item.path}|${item.code}`;
    if (!seen.has(k)) (seen.add(k), out.push(item));
  }
  return out;
}

/** Validate a domain object, e.g. validateModel('Ticket', t) */
export const validateModel = (name, data, prefix = '') => check(`models.schema.json#/$defs/${name}`, data, prefix);
/** Validate a server→client WebSocket message */
export const validateServerMessage = (msg) => check('ws-events.schema.json#/$defs/ServerMessage', msg);
/** Validate a client→server WebSocket message */
export const validateClientMessage = (msg) => check('ws-events.schema.json#/$defs/ClientMessage', msg);
/** Validate the settings registry file itself */
export const validateSettingsRegistry = () => check('settings.schema.json', settingsRegistry);

// ---- who may change what (SettingDefinition.editRole)
export const RANK = { viewer: 0, agent: 1, branch_manager: 2, bank_admin: 3, superadmin: 4 };
const editRoles = new Map(settingsRegistry.settings.map((d) => [d.key, d.editRole ?? 'bank_admin']));
/** Asset kinds that only superadmin-only settings accept (the bank's look): logo, logoMono, background, font, ticketLogo */
const assetKindRoles = new Map();
for (const d of settingsRegistry.settings) {
  for (const kind of d.assetKinds ?? []) {
    const role = editRoles.get(d.key);
    const prev = assetKindRoles.get(kind);
    assetKindRoles.set(kind, prev === undefined || RANK[role] < RANK[prev] ? role : prev);
  }
}
/** Lowest role that may set or clear a setting (unknown keys: bank_admin, validation reports them) */
export const settingEditRole = (key) => editRoles.get(key) ?? 'bank_admin';
/** Lowest role that may upload or delete an asset of this kind */
export const assetEditRole = (kind) => assetKindRoles.get(kind) ?? 'bank_admin';
export const mayEdit = (userRole, role) => RANK[userRole] >= RANK[role];

/** Validate the UI text catalog file itself */
export const validateStringsCatalog = () => check('strings.schema.json', stringsCatalog);

/** {name} tokens of a string, without braces, in order of appearance */
const tokens = (text) => [...text.matchAll(/\{([a-zA-Z]+)\}/g)].map((m) => m[1]);
/** ValidationIssue[] for {tokens} not listed in def.variables (string / i18nText settings) */
function checkVariables(def, value, path) {
  if (!def.variables) return [];
  const texts = typeof value === 'string' ? [['', value]] : Object.entries(value);
  const out = [];
  for (const [lang, text] of texts) {
    const unknown = [...new Set(tokens(text).filter((t) => !def.variables.includes(t)))];
    const at = lang ? `${path}.${lang}` : path;
    if (unknown.length) out.push(issue(at, 'unknown_variable', `${at}: unknown variable(s) ${unknown.map((u) => `{${u}}`).join(' ')}`, { unknown, allowed: def.variables }));
  }
  return out;
}

/** {placeholders} used in a text, sorted */
export const placeholders = (text) => [...new Set(text.match(/\{[a-zA-Z]+\}/g) ?? [])].sort();

/** Validate a text override against its definition. Returns ValidationIssue[] (empty = valid). */
export function checkTextValue(def, value, prefix = '') {
  const base = joinPath(prefix, def.key);
  const r = validateModel('I18nTextPartial', value, base);
  if (!r.ok) return r.issues;
  const out = [];
  const allowed = Object.keys(def.default);
  const want = placeholders(def.default.fr);
  for (const [lang, text] of Object.entries(value)) {
    const path = `${base}.${lang}`;
    if (!allowed.includes(lang)) out.push(issue(path, 'language_not_allowed', `${path}: no ${lang} text (printed tickets are never in Arabic)`, { allowed }));
    if (text.length > def.maxLength) out.push(issue(path, 'too_long', `${path}: longer than ${def.maxLength} characters`, { maxLength: def.maxLength }));
    if (placeholders(text).join(' ') !== want.join(' ')) out.push(issue(path, 'placeholders_mismatch', `${path}: must use exactly these placeholders: ${want.join(' ') || 'none'}`, { expected: want }));
  }
  return out;
}

/**
 * Validate a single setting value against its definition.
 * Returns ValidationIssue[] (empty = valid). prefix is prepended to the key in paths.
 */
export function checkSettingValue(def, value, prefix = '') {
  const path = joinPath(prefix, def.key);
  const one = (code, message, params) => [issue(path, code, `${path}: ${message}`, params)];
  switch (def.type) {
    case 'boolean':
      return typeof value === 'boolean' ? [] : one('invalid_type', 'expected boolean', { expected: 'boolean' });
    case 'integer':
    case 'number': {
      if (typeof value !== 'number' || Number.isNaN(value)) return one('invalid_type', 'expected number', { expected: 'number' });
      if (def.type === 'integer' && !Number.isInteger(value)) return one('invalid_type', 'expected integer', { expected: 'integer' });
      const range = { ...(def.min !== undefined && { min: def.min }), ...(def.max !== undefined && { max: def.max }) };
      if (def.min !== undefined && value < def.min) return one('out_of_range', `must be >= ${def.min}`, range);
      if (def.max !== undefined && value > def.max) return one('out_of_range', `must be <= ${def.max}`, range);
      return [];
    }
    case 'string':
      return typeof value === 'string' ? checkVariables(def, value, path) : one('invalid_type', 'expected string', { expected: 'string' });
    case 'enum': {
      const allowed = def.options.map((o) => o.value);
      return allowed.includes(value) ? [] : one('not_in_options', `must be one of ${allowed.join(', ')}`, { allowed });
    }
    case 'enumList': {
      const allowed = def.options.map((o) => o.value);
      if (!Array.isArray(value)) return one('invalid_type', 'expected array', { expected: 'array' });
      if (value.length === 0) return one('required', 'expected non-empty array');
      if (new Set(value).size !== value.length) return one('duplicate_item', 'duplicate values');
      return value.every((v) => allowed.includes(v)) ? [] : one('not_in_options', 'contains unknown value', { allowed });
    }
    case 'i18nText': {
      const r = validateModel('I18nText', value, path);
      return r.ok ? checkVariables(def, value, path) : r.issues;
    }
    case 'color':
      return typeof value === 'string' && /^#[0-9A-Fa-f]{6}$/.test(value) ? [] : one('invalid_format', 'expected #RRGGBB', { format: 'color' });
    case 'time':
      return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? [] : one('invalid_format', 'expected HH:MM', { format: 'time' });
    case 'weeklyHours': {
      const r = validateModel('WeeklyHours', value, path);
      if (!r.ok) return r.issues;
      const out = [];
      for (const [day, ranges] of Object.entries(value)) {
        const sorted = ranges.map((x, i) => ({ ...x, i })).sort((a, b) => a.from.localeCompare(b.from));
        for (let n = 0; n < sorted.length; n++) {
          const at = `${path}.${day}.${sorted[n].i}`;
          if (sorted[n].from >= sorted[n].to) out.push(issue(at, 'range_order', `${at}: "from" must be before "to"`));
          else if (n && sorted[n].from < sorted[n - 1].to) out.push(issue(at, 'range_overlap', `${at}: overlaps another range of ${day}`));
        }
      }
      return out;
    }
    case 'asset':
      // Existence and kind are checked by the store, which knows the assets.
      return value === null || (typeof value === 'string' && value.length > 0) ? [] : one('invalid_type', 'expected an asset id or null', { expected: 'string' });
    case 'holidays':
      return validateModel('Holidays', value, path).issues;
    default:
      return one('invalid_value', `unknown type ${def.type}`);
  }
}
