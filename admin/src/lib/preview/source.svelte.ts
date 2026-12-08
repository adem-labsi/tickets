// What a page with previews loads around its settings form (research R11): the bank's files,
// the services, the selected branch's counters and effective texts, and the bank's fonts as
// chosen now. Kept current when others change them. Call during component init (it uses $effect).
import { api, call } from '$lib/api/client';
import type { Asset, Counter, EffectiveTexts, Service } from '$lib/api/types';
import { session } from '$lib/auth/session.svelte';
import { loadPreviewFont } from '$lib/branding/fonts';
import { branchStore } from '$lib/live/branchStore.svelte';
import type { SettingsForm } from '$lib/settings/form.svelte';
import type { PreviewData, PreviewFonts } from './model';

export interface PreviewSource {
  readonly assets: Asset[];
  readonly services: Service[];
  /** Settings as the user sees them now, with everything the previews draw. */
  readonly data: PreviewData;
  /** Read the files again (after an upload). */
  reloadAssets(): void;
}

export function previewSource(form: SettingsForm): PreviewSource {
  let assets = $state<Asset[]>([]);
  let services = $state<Service[]>([]);
  let counters = $state<Counter[]>([]);
  let texts = $state<EffectiveTexts>({});
  let fonts = $state<PreviewFonts>({ latin: null, arabic: null });
  const branchId = $derived(session.selectedBranchId);

  function loadAssets() {
    call(api.GET('/assets'))
      .then((r) => {
        assets = r.items;
        form.context = { assets: r.items };
      })
      .catch(() => {});
  }
  function loadTexts(id: string | null) {
    call(api.GET('/texts', { params: { query: id ? { scope: 'branch', scopeId: id } : { scope: 'global' } } }))
      .then((r) => (texts = r.effective))
      .catch(() => {});
  }

  $effect(loadAssets);
  $effect(() => {
    call(api.GET('/services'))
      .then((r) => (services = r.items))
      .catch(() => {});
  });
  $effect(() => {
    const id = branchId;
    loadTexts(id);
    if (!id) return;
    call(api.GET('/counters', { params: { query: { branchId: id } } }))
      .then((r) => (counters = r.items))
      .catch(() => (counters = []));
  });

  // Changes by others: settings (R9), files, texts.
  $effect(() => branchStore.on('settings.changed', (keys) => void form.changed(keys)));
  $effect(() => branchStore.on('assets.changed', () => loadAssets()));
  $effect(() => branchStore.on('texts.changed', () => loadTexts(branchId)));

  // The bank's fonts, as chosen now (unsaved choice included).
  const fontIds = $derived([form.value('brand.fontLatin'), form.value('brand.fontArabic')]);
  $effect(() => {
    const [latin, arabic] = fontIds.map((id) => assets.find((a) => a.id === id));
    let stale = false;
    void Promise.all([loadPreviewFont(latin), loadPreviewFont(arabic)]).then(([l, a]) => {
      if (!stale) fonts = { latin: l, arabic: a };
    });
    return () => (stale = true);
  });

  const data = $derived<PreviewData>({
    value: (k) => form.value(k),
    texts,
    services,
    counters,
    assets,
    branchName: session.selectedBranch?.name ?? null,
    branchCode: session.selectedBranch?.code ?? null,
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
    reloadAssets: loadAssets,
  };
}
