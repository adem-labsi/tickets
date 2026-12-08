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

function check(ref, data) {
  const fn = getValidator(ref);
  if (fn(data)) return { ok: true, errors: null };
  return { ok: false, errors: ajv.errorsText(fn.errors, { dataVar: ref.split('/').pop() }) };
}

/** Validate a domain object, e.g. validateModel('Ticket', t) */
export const validateModel = (name, data) => check(`models.schema.json#/$defs/${name}`, data);
/** Validate a server→client WebSocket message */
export const validateServerMessage = (msg) => check('ws-events.schema.json#/$defs/ServerMessage', msg);
/** Validate a client→server WebSocket message */
export const validateClientMessage = (msg) => check('ws-events.schema.json#/$defs/ClientMessage', msg);
/** Validate the settings registry file itself */
export const validateSettingsRegistry = () => check('settings.schema.json', settingsRegistry);

/** Validate the UI text catalog file itself */
export const validateStringsCatalog = () => check('strings.schema.json', stringsCatalog);

/** {placeholders} used in a text, sorted */
export const placeholders = (text) => [...new Set(text.match(/\{[a-zA-Z]+\}/g) ?? [])].sort();

/** Validate a text override against its definition. Returns a list of errors. */
export function checkTextValue(def, value) {
  const r = validateModel('I18nTextPartial', value);
  if (!r.ok) return [`${def.key}: ${r.errors}`];
  const errors = [];
  for (const [lang, text] of Object.entries(value)) {
    if (!(lang in def.default)) errors.push(`${def.key}: no ${lang} text (printed tickets are never in Arabic)`);
    if (text.length > def.maxLength) errors.push(`${def.key}.${lang}: longer than ${def.maxLength} characters`);
    const want = placeholders(def.default.fr).join(' ');
    if (placeholders(text).join(' ') !== want) errors.push(`${def.key}.${lang}: must use exactly these placeholders: ${want || 'none'}`);
  }
  return errors;
}

/** Validate a single setting value against its definition. Returns an error string or null. */
export function checkSettingValue(def, value) {
  const fail = (m) => `${def.key}: ${m}`;
  switch (def.type) {
    case 'boolean':
      return typeof value === 'boolean' ? null : fail('expected boolean');
    case 'integer':
    case 'number': {
      if (typeof value !== 'number' || Number.isNaN(value)) return fail('expected number');
      if (def.type === 'integer' && !Number.isInteger(value)) return fail('expected integer');
      if (def.min !== undefined && value < def.min) return fail(`must be >= ${def.min}`);
      if (def.max !== undefined && value > def.max) return fail(`must be <= ${def.max}`);
      return null;
    }
    case 'string':
      return typeof value === 'string' ? null : fail('expected string');
    case 'enum':
      return def.options.some((o) => o.value === value) ? null : fail(`must be one of ${def.options.map((o) => o.value).join(', ')}`);
    case 'enumList':
      if (!Array.isArray(value) || value.length === 0) return fail('expected non-empty array');
      if (new Set(value).size !== value.length) return fail('duplicate values');
      return value.every((v) => def.options.some((o) => o.value === v)) ? null : fail('contains unknown value');
    case 'i18nText':
      return validateModel('I18nText', value).ok ? null : fail('expected { fr, en?, ar? }');
    case 'color':
      return typeof value === 'string' && /^#[0-9A-Fa-f]{6}$/.test(value) ? null : fail('expected #RRGGBB');
    case 'time':
      return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? null : fail('expected HH:MM');
    case 'weeklyHours': {
      const r = validateModel('WeeklyHours', value);
      if (!r.ok) return fail(r.errors);
      for (const [day, ranges] of Object.entries(value)) {
        const sorted = [...ranges].sort((a, b) => a.from.localeCompare(b.from));
        for (let i = 0; i < sorted.length; i++) {
          if (sorted[i].from >= sorted[i].to) return fail(`day ${day}: "from" must be before "to"`);
          if (i && sorted[i].from < sorted[i - 1].to) return fail(`day ${day}: overlapping ranges`);
        }
      }
      return null;
    }
    case 'asset':
      // Existence and kind are checked by the store, which knows the assets.
      return value === null || (typeof value === 'string' && value.length > 0) ? null : fail('expected an asset id or null');
    case 'holidays': {
      const r = validateModel('Holidays', value);
      return r.ok ? null : fail(r.errors);
    }
    default:
      return fail(`unknown type ${def.type}`);
  }
}
