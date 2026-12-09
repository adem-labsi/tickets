<script lang="ts">
  // The bank's look (US5, FR-022..FR-025): name, logos, background, fonts and palette through
  // the settings form, at bank or branch level; previews of the TV, the kiosk and the ticket
  // that follow unsaved edits; contrast warnings. The look is the vendor's (CR-6): bank admins
  // see every value and preview, read only.
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import { page } from '$app/state';
  import type { AssetKind } from '$lib/api/types';
  import { canEditAssetKind, canEditSetting } from '$lib/auth/permissions';
  import { session } from '$lib/auth/session.svelte';
  import AssetUploader from '$lib/branding/AssetUploader.svelte';
  import { contrastWarnings, formatRatio, MIN_RATIO } from '$lib/branding/contrast';
  import { localized, t } from '$lib/i18n/index.svelte';
  import KioskPreview from '$lib/preview/KioskPreview.svelte';
  import { previewSource } from '$lib/preview/source.svelte';
  import TicketPreview from '$lib/preview/TicketPreview.svelte';
  import TvPreview from '$lib/preview/TvPreview.svelte';
  import { SettingsForm as FormState } from '$lib/settings/form.svelte';
  import type { Scope } from '$lib/settings/resolve';
  import ScopePicker from '$lib/settings/ScopePicker.svelte';
  import SettingsForm from '$lib/settings/SettingsForm.svelte';
  import { say } from '$lib/setup/text';
  import Button from '$lib/ui/Button.svelte';

  /** Settings groups that make the look. */
  const LOOK_GROUPS = ['brand', 'theme'];
  /** Kinds of files the look uses, in the order they are offered. */
  const LOOK_KINDS: AssetKind[] = ['logo', 'logoMono', 'background', 'font'];

  const form = new FormState();

  const role = $derived(session.user?.role);
  const scope = $derived<Scope>(page.url.searchParams.get('scope') === 'branch' ? 'branch' : 'global');
  const branchId = $derived(session.selectedBranchId);
  const definitions = $derived(form.definitions.filter((d) => LOOK_GROUPS.includes(d.group)));
  const scopes = $derived((['global', 'branch'] as Scope[]).filter((s) => definitions.some((d) => d.scopes.includes(s))));
  const readOnly = $derived(form.loaded && definitions.length > 0 && !definitions.some((d) => canEditSetting(role, d)));
  const uploadKinds = $derived(LOOK_KINDS.filter((k) => canEditAssetKind(role, k, form.definitions)));

  const target = $derived.by(() => {
    if (scope === 'global') return { scope, scopeId: null, branchId };
    return branchId ? { scope, scopeId: branchId, branchId } : null;
  });

  const source = previewSource(form);
  const assets = $derived(source.assets);

  $effect(() => {
    if (target) void form.load(target);
  });

  const warnings = $derived(form.loaded ? contrastWarnings((k) => form.value(k), form.byKey) : []);
  const label = (key: string) => localized(form.byKey.get(key)?.label) || key;

  function pick(next: Scope) {
    const q = new URLSearchParams(page.url.searchParams);
    if (next === 'global') q.delete('scope');
    else q.set('scope', next);
    const s = q.toString();
    void goto(`${base}/branding${s ? `?${s}` : ''}`, { replaceState: true, keepFocus: true, noScroll: true });
  }

  const libraryHref = $derived(`${base}/branding/library${branchId ? `?branch=${encodeURIComponent(branchId)}` : ''}`);
</script>

<p class="muted">{t('branding.intro')}</p>

{#if form.loadError}
  <p class="alert-error" role="alert">{say(form.loadError)} <Button onclick={() => target && form.load(target)}>{t('common.retry')}</Button></p>
{:else if !form.loaded}
  <p class="muted">{t('common.loading')}</p>
{:else}
  <div class="layout">
    <section class="edit">
      {#if readOnly}
        <p class="note" data-testid="branding-readonly">{t('branding.readOnly')}</p>
      {/if}
      <ScopePicker {scope} serviceId={null} {scopes} branch={session.selectedBranch} services={[]} disabled={form.dirty || form.saving} onchange={(s) => pick(s)} />

      {#if warnings.length}
        <div class="warnings" role="status" data-testid="contrast-warnings">
          <p class="title">{t('branding.contrast.title', { min: MIN_RATIO })}</p>
          <ul>
            {#each warnings as w (w.fg + w.bg)}
              <li data-testid="contrast-warning" data-pair="{w.fg}/{w.bg}">
                {t('branding.contrast.pair', { fg: label(w.fg), bg: label(w.bg), ratio: formatRatio(w.ratio) })}
                <span class="muted">{t('branding.contrast.screens', { screens: w.screens.map((s) => t(`screen.${s}`)).join(', ') })}</span>
              </li>
            {/each}
          </ul>
        </div>
      {/if}

      {#if uploadKinds.length}
        <details class="upload" data-testid="branding-upload">
          <summary>{t('branding.upload')}</summary>
          <AssetUploader kinds={uploadKinds} onuploaded={source.reloadAssets} />
        </details>
      {/if}
      <p class="muted"><a href={libraryHref}>{t('branding.toLibrary')}</a></p>

      {#if target && form.scope === target.scope && form.scopeId === target.scopeId}
        <SettingsForm {form} {definitions} {assets} />
      {:else}
        <p class="muted">{t('common.loading')}</p>
      {/if}
    </section>

    <aside class="previews" aria-label={t('preview.title')}>
      <h2>{t('preview.title')}</h2>
      <p class="muted small">{form.dirty ? t('preview.unsaved') : t('preview.saved')}</p>
      <TvPreview data={source.data} />
      <KioskPreview data={source.data} />
      <TicketPreview data={source.data} />
    </aside>
  </div>
{/if}

<style>
  .layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 30rem);
    gap: 1.5rem;
    align-items: start;
  }
  @media (max-width: 1100px) {
    .layout {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .previews {
    position: sticky;
    inset-block-start: 0.5rem;
    max-block-size: calc(100vh - 1rem);
    overflow-y: auto;
    padding-inline-end: 0.25rem;
    display: grid;
    gap: 1rem;
  }
  .previews h2 {
    margin: 0;
    font-size: 1.1rem;
  }
  .small {
    margin: 0;
    font-size: 0.85rem;
  }
  .note {
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding-block: 0.5rem;
    padding-inline: 0.75rem;
  }
  .warnings {
    border: 1px solid var(--warning);
    background: var(--warning-bg);
    color: var(--text);
    border-radius: var(--radius);
    padding-block: 0.5rem;
    padding-inline: 0.75rem;
    margin-block-end: 1rem;
  }
  .warnings .title {
    font-weight: 600;
    margin-block: 0 0.3rem;
  }
  .warnings ul {
    margin: 0;
    padding-inline-start: 1.1rem;
  }
  .warnings .muted {
    display: block;
  }
  .upload {
    margin-block-end: 0.5rem;
  }
  .upload summary {
    cursor: pointer;
    font-weight: 600;
    margin-block-end: 0.5rem;
  }
</style>
