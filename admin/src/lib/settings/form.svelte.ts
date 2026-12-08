// State of one settings form (data-model §5, research R8/R9): the definitions (read once per
// session), the stored values of the level being edited and of the levels above it, the unsaved
// edits (`null` = "use the level above"), errors by path, and the settings someone else changed
// while they were being edited.
import { api, call } from '$lib/api/client';
import { ApiError } from '$lib/api/errors';
import { fieldErrors } from '$lib/api/fieldErrors';
import type { EffectiveSettings, SettingDefinition, SettingValue } from '$lib/api/types';
import type { Message } from '$lib/i18n/errors';
import { isVisible, shownDefinitions } from './dependsOn';
import { chain, inherited, isSetAt, levelValues, resolve, same, type Resolved, type Scope, type Source, type Stored } from './resolve';
import { changedKeys } from '$lib/live/changedKeys';
import { validateEdits, validateSetting, withoutErrorsOf, type FieldErrors, type ValidateContext } from './validate';

export interface ScopeRead {
  values: SettingValue[];
  effective: EffectiveSettings;
}

/** The three settings calls of the contract, injectable for tests. */
export interface SettingsApi {
  schema(): Promise<SettingDefinition[]>;
  /** Stored values at one level; `branchId` resolves the effective values of a service for a branch. */
  read(scope: Scope, scopeId: string | null, branchId?: string | null): Promise<ScopeRead>;
  patch(scope: Scope, scopeId: string | null, values: Record<string, unknown>): Promise<ScopeRead>;
}

export const httpSettingsApi: SettingsApi = {
  schema: async () => (await call(api.GET('/settings/schema'))).items,
  read: (scope, scopeId, branchId) =>
    call(api.GET('/settings', { params: { query: { scope, ...(scopeId && { scopeId }), ...(branchId && { branchId }) } } })),
  patch: (scope, scopeId, values) => call(api.PATCH('/settings', { body: { scope, scopeId, values } })),
};

let schemaCache: { api: SettingsApi; items: Promise<SettingDefinition[]> } | null = null;

/** Every setting definition, read once per session (a failed read is tried again next time). */
export function loadSchema(settingsApi: SettingsApi = httpSettingsApi): Promise<SettingDefinition[]> {
  if (!schemaCache || schemaCache.api !== settingsApi) {
    const items = settingsApi.schema();
    schemaCache = { api: settingsApi, items };
    items.catch(() => {
      if (schemaCache?.items === items) schemaCache = null;
    });
  }
  return schemaCache.items;
}

/** Forget the definitions (sign-out). */
export function forgetSchema(): void {
  schemaCache = null;
}

export interface Target {
  scope: Scope;
  /** Branch or service id; null at bank level. */
  scopeId: string | null;
  /** The selected branch: the level above a service, and the branch its effective values are for. */
  branchId: string | null;
}

export type SaveResult = 'saved' | 'invalid' | 'failed' | 'nothing';

export class SettingsForm {
  scope = $state<Scope>('global');
  scopeId = $state<string | null>(null);
  branchId = $state<string | null>(null);
  /** Definitions a dashboard shows (deprecated aliases removed). */
  definitions = $state<SettingDefinition[]>([]);
  stored = $state<Stored>({ global: {} });
  effective = $state<EffectiveSettings>({});
  /** key → new value, or null = use the level above. */
  edits = $state<Record<string, unknown>>({});
  /** Edited keys that someone else changed meanwhile (R9). */
  conflicts = $state<string[]>([]);
  errors = $state<FieldErrors>({});
  /** Message for the whole form (server unreachable, not allowed…). */
  formError = $state<Message | null>(null);
  loading = $state(false);
  loaded = $state(false);
  saving = $state(false);
  /** Message when the values could not be read. */
  loadError = $state<Message | null>(null);
  /** Assets for asset settings and their checks. */
  context = $state<ValidateContext>({});

  readonly #api: SettingsApi;
  #loadToken = 0;
  #rereadAfterSave = false;

  constructor(settingsApi: SettingsApi = httpSettingsApi) {
    this.#api = settingsApi;
  }

  byKey = $derived(new Map(this.definitions.map((d) => [d.key, d])));
  dirty = $derived(Object.keys(this.edits).length > 0);

  /** Read the definitions and the stored values of `target` and the levels above it. Drops edits. */
  async load(target: Target): Promise<void> {
    const token = ++this.#loadToken;
    this.loading = true;
    try {
      const [defs, read] = await Promise.all([loadSchema(this.#api), this.#readLevels(target)]);
      if (token !== this.#loadToken) return;
      this.scope = target.scope;
      this.scopeId = target.scope === 'global' ? null : target.scopeId;
      this.branchId = target.branchId;
      this.definitions = shownDefinitions(defs);
      this.stored = read.stored;
      this.effective = read.effective;
      this.edits = {};
      this.conflicts = [];
      this.errors = {};
      this.formError = null;
      this.loadError = null;
      this.loaded = true;
    } catch (e) {
      if (token !== this.#loadToken) return;
      this.loadError = fieldErrors(e).form;
    } finally {
      if (token === this.#loadToken) this.loading = false;
    }
  }

  async #readLevels(target: Target): Promise<{ stored: Stored; effective: EffectiveSettings }> {
    const { scope, scopeId, branchId } = target;
    const idOf = (level: Scope) => (level === 'global' ? null : level === 'branch' ? (scope === 'branch' ? scopeId : branchId) : scopeId);
    // A service's branch level needs a branch; without one, the bank level is the one above.
    const levels = chain(scope).filter((l) => l === 'global' || !!idOf(l));
    const reads = await Promise.all(levels.map((l) => this.#api.read(l, idOf(l), l === 'service' ? branchId : null)));
    const stored: Stored = { global: {} };
    levels.forEach((l, i) => (stored[l] = levelValues(reads[i]?.values ?? [])));
    return { stored, effective: reads[0]?.effective ?? {} };
  }

  /** Read the stored values again, keeping edits (after someone else's change). */
  async reread(): Promise<void> {
    const token = this.#loadToken;
    try {
      const read = await this.#readLevels({ scope: this.scope, scopeId: this.scopeId, branchId: this.branchId });
      if (token !== this.#loadToken) return;
      this.stored = read.stored;
      this.effective = read.effective;
    } catch {
      /* the next change or a reload reads them again */
    }
  }

  // ------------------------------------------------------------------ values

  #def(key: string): SettingDefinition | undefined {
    return this.byKey.get(key);
  }

  /** Is there an unsaved edit for this key? */
  edited(key: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.edits, key);
  }

  /** What the levels above give (shown when the value is put back to the level above). */
  above(key: string): Resolved {
    const def = this.#def(key);
    return def ? inherited(def, this.scope, this.stored) : { value: undefined, source: 'default' };
  }

  /** The value as saved, and its level. */
  saved(key: string): Resolved {
    const def = this.#def(key);
    if (!def) return { value: this.effective[key], source: 'default' };
    if (!def.scopes.includes(this.scope)) return { value: this.effective[key], source: resolve(def, this.scope, this.stored).source };
    return resolve(def, this.scope, this.stored);
  }

  /** The value the form shows: the edit, else the saved value. */
  value(key: string): unknown {
    if (this.edited(key)) return this.edits[key] === null ? this.above(key).value : this.edits[key];
    return this.saved(key).value;
  }

  /** Level the shown value comes from (an edit counts as this level). */
  source(key: string): Source {
    if (this.edited(key)) return this.edits[key] === null ? this.above(key).source : this.scope;
    return this.saved(key).source;
  }

  /** Is a value set at this very level (saved or about to be)? "Use the level above" then applies. */
  setHere(key: string): boolean {
    if (this.edited(key)) return this.edits[key] !== null;
    const def = this.#def(key);
    return !!def && isSetAt(def, this.scope, this.stored);
  }

  /** Is the setting shown at this level, given the other values (edits first)? */
  visible(def: SettingDefinition): boolean {
    return isVisible(def, this.scope, (k) => this.value(k), this.byKey);
  }

  // ------------------------------------------------------------------ edits

  /** Change a value; checked at once. Going back to the saved value drops the edit. */
  set(key: string, value: unknown): void {
    const def = this.#def(key);
    const savedHere = def && isSetAt(def, this.scope, this.stored);
    const next = { ...this.edits };
    if (savedHere && same(this.stored[this.scope]![key], value)) delete next[key];
    else next[key] = value;
    this.edits = next;
    this.#check(key);
  }

  /** "Use the level above": clear the value at this level on save. */
  useAbove(key: string): void {
    const def = this.#def(key);
    const next = { ...this.edits };
    if (def && isSetAt(def, this.scope, this.stored)) next[key] = null;
    else delete next[key];
    this.edits = next;
    this.#check(key);
  }

  /** Drop the edit of one setting. */
  revert(key: string): void {
    const next = { ...this.edits };
    delete next[key];
    this.edits = next;
    this.conflicts = this.conflicts.filter((k) => k !== key);
    this.#check(key);
  }

  /** Drop every edit. */
  cancel(): void {
    this.edits = {};
    this.conflicts = [];
    this.errors = {};
    this.formError = null;
  }

  #check(key: string): void {
    const def = this.#def(key);
    let errors = withoutErrorsOf(this.errors, key);
    if (def && this.edited(key)) errors = { ...errors, ...validateSetting(def, this.edits[key], this.context) };
    this.errors = errors;
  }

  /** Edits that apply: those of settings shown at this level. */
  #applicableEdits(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(this.edits)) {
      const def = this.#def(key);
      if (def && this.visible(def)) out[key] = value;
    }
    return out;
  }

  /** Save every edit in one PATCH (all or nothing on the server). Edits are kept on failure. */
  async save(): Promise<SaveResult> {
    const values = this.#applicableEdits();
    this.formError = null;
    if (!Object.keys(values).length) {
      this.cancel();
      return 'nothing';
    }
    this.errors = validateEdits(this.definitions, values, this.context);
    if (Object.keys(this.errors).length) return 'invalid';
    this.saving = true;
    try {
      const res = await this.#api.patch(this.scope, this.scopeId, values);
      this.stored = { ...this.stored, [this.scope]: levelValues(res.values) };
      this.effective = res.effective;
      this.edits = {};
      this.conflicts = [];
      return 'saved';
    } catch (e) {
      const r = fieldErrors(e);
      this.errors = r.fields;
      this.formError = r.form;
      return e instanceof ApiError && e.status === 400 ? 'invalid' : 'failed';
    } finally {
      this.saving = false;
      if (this.#rereadAfterSave) {
        this.#rereadAfterSave = false;
        void this.reread();
      }
    }
  }

  // ------------------------------------------------------------------ changes by others (R9)

  /** `settings` was named on /events: re-read; edited keys whose saved value moved become conflicts. */
  async changed(): Promise<void> {
    if (this.saving) {
      // Most likely our own save; read again once it is done.
      this.#rereadAfterSave = true;
      return;
    }
    const before = this.stored;
    await this.reread();
    const mine = changedKeys(before, this.stored).filter((k) => this.edited(k) && !this.conflicts.includes(k));
    if (mine.length) this.conflicts = [...this.conflicts, ...mine];
  }

  /** Conflict: keep the local edit (it wins when saved). */
  keepMine(key: string): void {
    this.conflicts = this.conflicts.filter((k) => k !== key);
  }

  /** Conflict: drop the local edit and show the new saved value. */
  takeTheirs(key: string): void {
    this.revert(key);
  }
}
