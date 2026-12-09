// State of one settings form (data-model §5, research R8/R9): the definitions (read once per
// session), the stored values of the level being edited and of the levels above it, the unsaved
// edits (`null` = "use the level above"), errors by path, and the settings someone else changed
// while they were being edited.
import { api, call } from '$lib/api/client';
import { api_error } from '$lib/api/errors';
import { field_errors } from '$lib/api/field_errors';
import type { effective_settings, setting_definition, setting_value } from '$lib/api/types';
import type { message } from '$lib/i18n/errors';
import { is_visible, shown_definitions } from './depends_on';
import { chain, inherited, is_set_at, level_values, resolve, same, type resolved, type scope_t, type source, type stored } from './resolve';
import { changed_keys } from '$lib/live/changed_keys';
import { validate_edits, validate_setting, without_errors_of, type field_errors_t, type validate_context } from './validate';

export interface scope_read {
  values: setting_value[];
  effective: effective_settings;
}

/** The three settings calls of the contract, injectable for tests. */
export interface settings_api {
  schema(): Promise<setting_definition[]>;
  /** Stored values at one level; `branch_id` resolves the effective values of a service for a branch. */
  read(scope: scope_t, scope_id: number | null, branch_id?: number | null): Promise<scope_read>;
  patch(scope: scope_t, scope_id: number | null, values: Record<string, unknown>): Promise<scope_read>;
}

export const http_settings_api: settings_api = {
  schema: async () => (await call(api.GET('/settings/schema'))).items,
  read: (scope, scope_id, branch_id) =>
    call(api.GET('/settings', { params: { query: { scope, ...(scope_id && { scope_id }), ...(branch_id && { branch_id }) } } })),
  patch: (scope, scope_id, values) => call(api.PATCH('/settings', { body: { scope, scope_id, values } })),
};

let schema_cache: { api: settings_api; items: Promise<setting_definition[]> } | null = null;

/** Every setting definition, read once per session (a failed read is tried again next time). */
export function load_schema(settings_api: settings_api = http_settings_api): Promise<setting_definition[]> {
  if (!schema_cache || schema_cache.api !== settings_api) {
    const items = settings_api.schema();
    schema_cache = { api: settings_api, items };
    items.catch(() => {
      if (schema_cache?.items === items) schema_cache = null;
    });
  }
  return schema_cache.items;
}

/** Forget the definitions (sign-out). */
export function forget_schema(): void {
  schema_cache = null;
}

export interface target {
  scope: scope_t;
  /** Branch or service id; null at bank level. */
  scope_id: number | null;
  /** The selected branch: the level above a service, and the branch its effective values are for. */
  branch_id: number | null;
}

export type save_result = 'saved' | 'invalid' | 'failed' | 'nothing';

export class settings_form {
  scope = $state<scope_t>('global');
  scope_id = $state<number | null>(null);
  branch_id = $state<number | null>(null);
  /** Definitions a dashboard shows (deprecated aliases removed). */
  definitions = $state<setting_definition[]>([]);
  stored = $state<stored>({ global: {} });
  effective = $state<effective_settings>({});
  /** key → new value, or null = use the level above. */
  edits = $state<Record<string, unknown>>({});
  /** Edited keys that someone else changed meanwhile (R9). */
  conflicts = $state<string[]>([]);
  errors = $state<field_errors_t>({});
  /** Message for the whole form (server unreachable, not allowed…). */
  form_error = $state<message | null>(null);
  loading = $state(false);
  loaded = $state(false);
  saving = $state(false);
  /** Message when the values could not be read. */
  load_error = $state<message | null>(null);
  /** Assets for asset settings and their checks. */
  context = $state<validate_context>({});

  readonly #api: settings_api;
  #load_token = 0;
  #reread_after_save = false;

  constructor(settings_api: settings_api = http_settings_api) {
    this.#api = settings_api;
  }

  by_key = $derived(new Map(this.definitions.map((d) => [d.key, d])));
  dirty = $derived(Object.keys(this.edits).length > 0);

  /** Read the definitions and the stored values of `target` and the levels above it. Drops edits. */
  async load(target: target): Promise<void> {
    const token = ++this.#load_token;
    this.loading = true;
    try {
      const [defs, read] = await Promise.all([load_schema(this.#api), this.#read_levels(target)]);
      if (token !== this.#load_token) return;
      this.scope = target.scope;
      this.scope_id = target.scope === 'global' ? null : target.scope_id;
      this.branch_id = target.branch_id;
      this.definitions = shown_definitions(defs);
      this.stored = read.stored;
      this.effective = read.effective;
      this.edits = {};
      this.conflicts = [];
      this.errors = {};
      this.form_error = null;
      this.load_error = null;
      this.loaded = true;
    } catch (e) {
      if (token !== this.#load_token) return;
      this.load_error = field_errors(e).form;
    } finally {
      if (token === this.#load_token) this.loading = false;
    }
  }

  async #read_levels(target: target): Promise<{ stored: stored; effective: effective_settings }> {
    const { scope, scope_id, branch_id } = target;
    const id_of = (level: scope_t) => (level === 'global' ? null : level === 'branch' ? (scope === 'branch' ? scope_id : branch_id) : scope_id);
    // A service's branch level needs a branch; without one, the bank level is the one above.
    const levels = chain(scope).filter((l) => l === 'global' || !!id_of(l));
    const reads = await Promise.all(levels.map((l) => this.#api.read(l, id_of(l), l === 'service' ? branch_id : null)));
    const stored: stored = { global: {} };
    levels.forEach((l, i) => (stored[l] = level_values(reads[i]?.values ?? [])));
    return { stored, effective: reads[0]?.effective ?? {} };
  }

  /** Read the stored values again, keeping edits (after someone else's change). */
  async reread(): Promise<void> {
    const token = this.#load_token;
    try {
      const read = await this.#read_levels({ scope: this.scope, scope_id: this.scope_id, branch_id: this.branch_id });
      if (token !== this.#load_token) return;
      this.stored = read.stored;
      this.effective = read.effective;
    } catch {
      /* the next change or a reload reads them again */
    }
  }

  // ------------------------------------------------------------------ values

  #def(key: string): setting_definition | undefined {
    return this.by_key.get(key);
  }

  /** Is there an unsaved edit for this key? */
  edited(key: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.edits, key);
  }

  /** What the levels above give (shown when the value is put back to the level above). */
  above(key: string): resolved {
    const def = this.#def(key);
    return def ? inherited(def, this.scope, this.stored) : { value: undefined, source: 'default' };
  }

  /** The value as saved, and its level. */
  saved(key: string): resolved {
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
  source(key: string): source {
    if (this.edited(key)) return this.edits[key] === null ? this.above(key).source : this.scope;
    return this.saved(key).source;
  }

  /** Is a value set at this very level (saved or about to be)? "Use the level above" then applies. */
  set_here(key: string): boolean {
    if (this.edited(key)) return this.edits[key] !== null;
    const def = this.#def(key);
    return !!def && is_set_at(def, this.scope, this.stored);
  }

  /** Is the setting shown at this level, given the other values (edits first)? */
  visible(def: setting_definition): boolean {
    return is_visible(def, this.scope, (k) => this.value(k), this.by_key);
  }

  // ------------------------------------------------------------------ edits

  /** Change a value; checked at once. Going back to the saved value drops the edit. */
  set(key: string, value: unknown): void {
    const def = this.#def(key);
    const saved_here = def && is_set_at(def, this.scope, this.stored);
    const next = { ...this.edits };
    if (saved_here && same(this.stored[this.scope]![key], value)) delete next[key];
    else next[key] = value;
    this.edits = next;
    this.#check(key);
  }

  /** "Use the level above": clear the value at this level on save. */
  use_above(key: string): void {
    const def = this.#def(key);
    const next = { ...this.edits };
    if (def && is_set_at(def, this.scope, this.stored)) next[key] = null;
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
    this.form_error = null;
  }

  #check(key: string): void {
    const def = this.#def(key);
    let errors = without_errors_of(this.errors, key);
    if (def && this.edited(key)) errors = { ...errors, ...validate_setting(def, this.edits[key], this.context) };
    this.errors = errors;
  }

  /** Edits that apply: those of settings shown at this level. */
  #applicable_edits(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(this.edits)) {
      const def = this.#def(key);
      if (def && this.visible(def)) out[key] = value;
    }
    return out;
  }

  /** Save every edit in one PATCH (all or nothing on the server). Edits are kept on failure. */
  async save(): Promise<save_result> {
    const values = this.#applicable_edits();
    this.form_error = null;
    if (!Object.keys(values).length) {
      this.cancel();
      return 'nothing';
    }
    this.errors = validate_edits(this.definitions, values, this.context);
    if (Object.keys(this.errors).length) return 'invalid';
    this.saving = true;
    try {
      const res = await this.#api.patch(this.scope, this.scope_id, values);
      this.stored = { ...this.stored, [this.scope]: level_values(res.values) };
      this.effective = res.effective;
      this.edits = {};
      this.conflicts = [];
      return 'saved';
    } catch (e) {
      const r = field_errors(e);
      this.errors = r.fields;
      this.form_error = r.form;
      return e instanceof api_error && e.status === 400 ? 'invalid' : 'failed';
    } finally {
      this.saving = false;
      if (this.#reread_after_save) {
        this.#reread_after_save = false;
        void this.reread();
      }
    }
  }

  // ------------------------------------------------------------------ changes by others (R9)

  /** `settings` was named on /events: re-read; edited keys whose saved value moved become conflicts. */
  async changed(): Promise<void> {
    if (this.saving) {
      // Most likely our own save; read again once it is done.
      this.#reread_after_save = true;
      return;
    }
    const before = this.stored;
    await this.reread();
    const mine = changed_keys(before, this.stored).filter((k) => this.edited(k) && !this.conflicts.includes(k));
    if (mine.length) this.conflicts = [...this.conflicts, ...mine];
  }

  /** Conflict: keep the local edit (it wins when saved). */
  keep_mine(key: string): void {
    this.conflicts = this.conflicts.filter((k) => k !== key);
  }

  /** Conflict: drop the local edit and show the new saved value. */
  take_theirs(key: string): void {
    this.revert(key);
  }
}
