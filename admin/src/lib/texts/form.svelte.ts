// State of the texts editor (data-model §7, research R9/R10): the catalog (read once per
// session), the overrides of the bank and of the selected branch, the unsaved edits of the
// level being edited, errors by path `key.<lang>`, and the texts someone else changed while
// they were being edited.
import { api, call } from '$lib/api/client';
import { api_error } from '$lib/api/errors';
import { field_errors } from '$lib/api/field_errors';
import type { text_definition, text_override } from '$lib/api/types';
import { issue_message, type message } from '$lib/i18n/errors';
import { changed_keys } from '$lib/live/changed_keys';
import * as R from './rows';
import type { text_edits, text_level, text_row } from './rows';
import type { lang } from './validate';

/** The three texts calls of the contract, injectable for tests. */
export interface texts_api {
  catalog(): Promise<text_definition[]>;
  read(scope: text_level, scope_id: number | null): Promise<text_override[]>;
  patch(scope: text_level, scope_id: number | null, values: text_edits): Promise<text_override[]>;
}

export const http_texts_api: texts_api = {
  catalog: async () => (await call(api.GET('/texts/catalog'))).items,
  read: async (scope, scope_id) => (await call(api.GET('/texts', { params: { query: { scope, ...(scope_id && { scope_id }) } } }))).values,
  patch: async (scope, scope_id, values) => (await call(api.PATCH('/texts', { body: { scope, scope_id, values } }))).values,
};

let catalog_cache: { api: texts_api; items: Promise<text_definition[]> } | null = null;

/** The text catalog, read once per session (a failed read is tried again next time). */
export function load_catalog(texts_api: texts_api = http_texts_api): Promise<text_definition[]> {
  if (!catalog_cache || catalog_cache.api !== texts_api) {
    const items = texts_api.catalog();
    catalog_cache = { api: texts_api, items };
    items.catch(() => {
      if (catalog_cache?.items === items) catalog_cache = null;
    });
  }
  return catalog_cache.items;
}

export function forget_catalog(): void {
  catalog_cache = null;
}

export type save_result = 'saved' | 'invalid' | 'failed' | 'nothing';

export class texts_form {
  level = $state<text_level>('global');
  branch_id = $state<number | null>(null);
  catalog = $state<text_definition[]>([]);
  stored = $state<R.stored_texts>({ global: {} });
  edits = $state<text_edits>({});
  /** Errors the server gave on the last save, by path; dropped when that text is edited. */
  server_errors = $state<Record<string, message>>({});
  /** Edited texts someone else changed meanwhile (R9). */
  conflicts = $state<string[]>([]);
  form_error = $state<message | null>(null);
  load_error = $state<message | null>(null);
  loaded = $state(false);
  saving = $state(false);

  readonly #api: texts_api;
  #token = 0;
  #reread_after_save = false;

  constructor(texts_api: texts_api = http_texts_api) {
    this.#api = texts_api;
  }

  rows = $derived(R.build_rows(this.catalog, this.stored));
  dirty = $derived(Object.keys(this.edits).length > 0);
  /** Errors of the edits as typed, then the server's: path → message. */
  errors = $derived.by(() => {
    const out: Record<string, message> = { ...this.server_errors };
    for (const [path, issues] of Object.entries(R.edit_issues(this.rows, this.edits))) if (issues[0]) out[path] = issue_message(issues[0]);
    return out;
  });
  invalid = $derived(Object.keys(this.errors).length > 0);

  /** Read the catalog and the overrides of the bank (and of the branch at branch level). Drops edits. */
  async load(level: text_level, branch_id: number | null): Promise<void> {
    const token = ++this.#token;
    try {
      const [catalog, stored] = await Promise.all([load_catalog(this.#api), this.#read_levels(level, branch_id)]);
      if (token !== this.#token) return;
      this.level = level;
      this.branch_id = branch_id;
      this.catalog = catalog;
      this.stored = stored;
      this.edits = {};
      this.server_errors = {};
      this.conflicts = [];
      this.form_error = null;
      this.load_error = null;
      this.loaded = true;
    } catch (e) {
      if (token === this.#token) this.load_error = field_errors(e).form;
    }
  }

  async #read_levels(level: text_level, branch_id: number | null): Promise<R.stored_texts> {
    const [global, branch] = await Promise.all([
      this.#api.read('global', null),
      level === 'branch' && branch_id ? this.#api.read('branch', branch_id) : Promise.resolve(null),
    ]);
    return { global: R.level_texts(global), ...(branch && { branch: R.level_texts(branch) }) };
  }

  /** Read the overrides again, keeping edits (after someone else's change). */
  async reread(): Promise<void> {
    const token = this.#token;
    try {
      const stored = await this.#read_levels(this.level, this.branch_id);
      if (token === this.#token) this.stored = stored;
    } catch {
      /* the next change or a reload reads them again */
    }
  }

  get scope_id(): number | null {
    return this.level === 'branch' ? this.branch_id : null;
  }

  // ------------------------------------------------------------------ edits

  #edit(key: string, next: text_edits): void {
    this.edits = next;
    const prefix = `${key}.`;
    if (Object.keys(this.server_errors).some((p) => p.startsWith(prefix) || p === key)) {
      this.server_errors = Object.fromEntries(Object.entries(this.server_errors).filter(([p]) => !(p.startsWith(prefix) || p === key)));
    }
  }

  set(row: text_row, lang: lang, value: string): void {
    this.#edit(row.key, R.set_lang(this.edits, row, this.level, lang, value));
  }

  reset_lang(row: text_row, lang: lang): void {
    this.#edit(row.key, R.reset_lang(this.edits, row, this.level, lang));
  }

  reset_all(row: text_row): void {
    this.#edit(row.key, R.reset_all(this.edits, row, this.level));
  }

  revert(key: string): void {
    this.#edit(key, R.revert(this.edits, key));
    this.conflicts = this.conflicts.filter((k) => k !== key);
  }

  cancel(): void {
    this.edits = {};
    this.server_errors = {};
    this.conflicts = [];
    this.form_error = null;
  }

  /** Save every edit in one PATCH (all or nothing on the server). Edits are kept on failure. */
  async save(): Promise<save_result> {
    this.form_error = null;
    if (!this.dirty) return 'nothing';
    if (this.invalid) return 'invalid';
    this.saving = true;
    try {
      const values = await this.#api.patch(this.level, this.scope_id, this.edits);
      this.stored = { ...this.stored, [this.level]: R.level_texts(values) };
      this.edits = {};
      this.conflicts = [];
      return 'saved';
    } catch (e) {
      const r = field_errors(e);
      this.server_errors = r.fields;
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

  /** `texts` was named on /events: re-read; edited texts whose saved value moved become conflicts. */
  async changed(): Promise<void> {
    if (this.saving) {
      this.#reread_after_save = true;
      return;
    }
    const before = this.stored;
    await this.reread();
    const mine = changed_keys(before, this.stored).filter((k) => R.is_edited(this.edits, k) && !this.conflicts.includes(k));
    if (mine.length) this.conflicts = [...this.conflicts, ...mine];
  }

  keep_mine(key: string): void {
    this.conflicts = this.conflicts.filter((k) => k !== key);
  }

  take_theirs(key: string): void {
    this.revert(key);
  }
}
