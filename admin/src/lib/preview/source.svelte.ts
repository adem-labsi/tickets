// What a page with previews loads around its settings form (research R11): the bank's files,
// the services, the selected branch's counters and effective texts, and the bank's fonts as
// chosen now. Kept current when others change them. Call during component init (it uses $effect).
import { api, call } from '$lib/api/client';
import type { asset, counter, effective_texts, service } from '$lib/api/types';
import { session } from '$lib/auth/session.svelte';
import { load_preview_font } from '$lib/branding/fonts';
import { branch_store } from '$lib/live/branch_store.svelte';
import type { settings_form } from '$lib/settings/form.svelte';
import type { preview_data, preview_fonts } from './model';

export interface preview_source {
  readonly assets: asset[];
  readonly services: service[];
  /** Settings as the user sees them now, with everything the previews draw. */
  readonly data: preview_data;
  /** Read the files again (after an upload). */
  reload_assets(): void;
}

export function preview_source(form: settings_form): preview_source {
  let assets = $state<asset[]>([]);
  let services = $state<service[]>([]);
  let counters = $state<counter[]>([]);
  let texts = $state<effective_texts>({});
  let fonts = $state<preview_fonts>({ latin: null, arabic: null });
  const branch_id = $derived(session.selected_branch_id);

  function load_assets() {
    call(api.GET('/assets'))
      .then((r) => {
        assets = r.items;
        form.context = { assets: r.items };
      })
      .catch(() => {});
  }
  function load_texts(id: number | null) {
    call(api.GET('/texts', { params: { query: id ? { scope: 'branch', scope_id: id } : { scope: 'global' } } }))
      .then((r) => (texts = r.effective))
      .catch(() => {});
  }

  $effect(load_assets);
  $effect(() => {
    call(api.GET('/services'))
      .then((r) => (services = r.items))
      .catch(() => {});
  });
  $effect(() => {
    const id = branch_id;
    load_texts(id);
    if (!id) return;
    call(api.GET('/counters', { params: { query: { branch_id: id } } }))
      .then((r) => (counters = r.items))
      .catch(() => (counters = []));
  });

  // Changes by others: settings (R9), files, texts.
  $effect(() => branch_store.on('settings', () => void form.changed()));
  $effect(() => branch_store.on('assets', () => load_assets()));
  $effect(() => branch_store.on('texts', () => load_texts(branch_id)));

  // The bank's fonts, as chosen now (unsaved choice included).
  const font_ids = $derived([form.value('brand.font_latin'), form.value('brand.font_arabic')]);
  $effect(() => {
    const [latin, arabic] = font_ids.map((id) => assets.find((a) => a.id === id));
    let stale = false;
    void Promise.all([load_preview_font(latin), load_preview_font(arabic)]).then(([l, a]) => {
      if (!stale) fonts = { latin: l, arabic: a };
    });
    return () => (stale = true);
  });

  const data = $derived<preview_data>({
    value: (k) => form.value(k),
    texts,
    services,
    counters,
    assets,
    branch_name: session.selected_branch?.name ?? null,
    branch_code: session.selected_branch?.code ?? null,
    fonts,
  });

  return {
    get assets() {
      return assets;
    },
    get services() {
      return services;
    },
    get data() {
      return data;
    },
    reload_assets: load_assets,
  };
}
