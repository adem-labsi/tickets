// State of the texts editor (data-model §7, research R9/R10): the catalog (read once per
// session), the overrides of the bank and of the selected branch, the unsaved edits of the
// level being edited, errors by path `key.<lang>`, and the texts someone else changed while
// they were being edited.
import { api, call } from '$lib/api/client';
import { ApiError } from '$lib/api/errors';
import { fieldErrors } from '$lib/api/fieldErrors';
import type { TextDefinition, TextOverride } from '$lib/api/types';
import { issueMessage, type Message } from '$lib/i18n/errors';
import { changedKeys } from '$lib/live/changedKeys';
import * as R from './rows';
import type { TextEdits, TextLevel, TextRow } from './rows';
import type { Lang } from './validate';

/** The three texts calls of the contract, injectable for tests. */
export interface TextsApi {
  catalog(): Promise<TextDefinition[]>;
  read(scope: TextLevel, scopeId: string | null): Promise<TextOverride[]>;
  patch(scope: TextLevel, scopeId: string | null, values: TextEdits): Promise<TextOverride[]>;
}

export const httpTextsApi: TextsApi = {
  catalog: async () => (await call(api.GET('/texts/catalog'))).items,
  read: async (scope, scopeId) => (await call(api.GET('/texts', { params: { query: { scope, ...(scopeId && { scopeId }) } } }))).values,
  patch: async (scope, scopeId, values) => (await call(api.PATCH('/texts', { body: { scope, scopeId, values } }))).values,
};

let catalogCache: { api: TextsApi; items: Promise<TextDefinition[]> } | null = null;

/** The text catalog, read once per session (a failed read is tried again next time). */
export function loadCatalog(textsApi: TextsApi = httpTextsApi): Promise<TextDefinition[]> {
  if (!catalogCache || catalogCache.api !== textsApi) {
    const items = textsApi.catalog();
    catalogCache = { api: textsApi, items };
    items.catch(() => {
      if (catalogCache?.items === items) catalogCache = null;
    });
  }
  return catalogCache.items;
}

export function forgetCatalog(): void {
  catalogCache = null;
}

export type SaveResult = 'saved' | 'invalid' | 'failed' | 'nothing';

export class TextsForm {
  level = $state<TextLevel>('global');
  branchId = $state<string | null>(null);
  catalog = $state<TextDefinition[]>([]);
  stored = $state<R.StoredTexts>({ global: {} });
  edits = $state<TextEdits>({});
  /** Errors the server gave on the last save, by path; dropped when that text is edited. */
  serverErrors = $state<Record<string, Message>>({});
  /** Edited texts someone else changed meanwhile (R9). */
  conflicts = $state<string[]>([]);
  formError = $state<Message | null>(null);
  loadError = $state<Message | null>(null);
  loaded = $state(false);
  saving = $state(false);

  readonly #api: TextsApi;
  #token = 0;
  #rereadAfterSave = false;

  constructor(textsApi: TextsApi = httpTextsApi) {
    this.#api = textsApi;
  }

  rows = $derived(R.buildRows(this.catalog, this.stored));
  dirty = $derived(Object.keys(this.edits).length > 0);
  /** Errors of the edits as typed, then the server's: path → message. */
  errors = $derived.by(() => {
    const out: Record<string, Message> = { ...this.serverErrors };
    for (const [path, issues] of Object.entries(R.editIssues(this.rows, this.edits))) if (issues[0]) out[path] = issueMessage(issues[0]);
    return out;
  });
  invalid = $derived(Object.keys(this.errors).length > 0);

  /** Read the catalog and the overrides of the bank (and of the branch at branch level). Drops edits. */
  async load(level: TextLevel, branchId: string | null): Promise<void> {
    const token = ++this.#token;
    try {
      const [catalog, stored] = await Promise.all([loadCatalog(this.#api), this.#readLevels(level, branchId)]);
      if (token !== this.#token) return;
      this.level = level;
      this.branchId = branchId;
      this.catalog = catalog;
      this.stored = stored;
      this.edits = {};
      this.serverErrors = {};
      this.conflicts = [];
      this.formError = null;
      this.loadError = null;
      this.loaded = true;
    } catch (e) {
      if (token === this.#token) this.loadError = fieldErrors(e).form;
    }
  }

  async #readLevels(level: TextLevel, branchId: string | null): Promise<R.StoredTexts> {
    const [global, branch] = await Promise.all([
      this.#api.read('global', null),
      level === 'branch' && branchId ? this.#api.read('branch', branchId) : Promise.resolve(null),
    ]);
    return { global: R.levelTexts(global), ...(branch && { branch: R.levelTexts(branch) }) };
  }

  /** Read the overrides again, keeping edits (after someone else's change). */
  async reread(): Promise<void> {
    const token = this.#token;
    try {
      const stored = await this.#readLevels(this.level, this.branchId);
      if (token === this.#token) this.stored = stored;
    } catch {
      /* the next change or a reload reads them again */
    }
  }

  get scopeId(): string | null {
    return this.level === 'branch' ? this.branchId : null;
  }

  // ------------------------------------------------------------------ edits

  #edit(key: string, next: TextEdits): void {
    this.edits = next;
    const prefix = `${key}.`;
    if (Object.keys(this.serverErrors).some((p) => p.startsWith(prefix) || p === key)) {
      this.serverErrors = Object.fromEntries(Object.entries(this.serverErrors).filter(([p]) => !(p.startsWith(prefix) || p === key)));
    }
  }

  set(row: TextRow, lang: Lang, value: string): void {
    this.#edit(row.key, R.setLang(this.edits, row, this.level, lang, value));
  }

  resetLang(row: TextRow, lang: Lang): void {
    this.#edit(row.key, R.resetLang(this.edits, row, this.level, lang));
  }

  resetAll(row: TextRow): void {
    this.#edit(row.key, R.resetAll(this.edits, row, this.level));
  }

  revert(key: string): void {
    this.#edit(key, R.revert(this.edits, key));
    this.conflicts = this.conflicts.filter((k) => k !== key);
  }

  cancel(): void {
    this.edits = {};
    this.serverErrors = {};
    this.conflicts = [];
    this.formError = null;
  }

  /** Save every edit in one PATCH (all or nothing on the server). Edits are kept on failure. */
  async save(): Promise<SaveResult> {
    this.formError = null;
    if (!this.dirty) return 'nothing';
    if (this.invalid) return 'invalid';
    this.saving = true;
    try {
      const values = await this.#api.patch(this.level, this.scopeId, this.edits);
      this.stored = { ...this.stored, [this.level]: R.levelTexts(values) };
      this.edits = {};
      this.conflicts = [];
      return 'saved';
    } catch (e) {
      const r = fieldErrors(e);
      this.serverErrors = r.fields;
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

  /** `texts` was named on /events: re-read; edited texts whose saved value moved become conflicts. */
  async changed(): Promise<void> {
    if (this.saving) {
      this.#rereadAfterSave = true;
      return;
    }
    const before = this.stored;
    await this.reread();
    const mine = changedKeys(before, this.stored).filter((k) => R.isEdited(this.edits, k) && !this.conflicts.includes(k));
    if (mine.length) this.conflicts = [...this.conflicts, ...mine];
  }

  keepMine(key: string): void {
    this.conflicts = this.conflicts.filter((k) => k !== key);
  }

  takeTheirs(key: string): void {
    this.revert(key);
  }
}
