<script lang="ts">
  // Voice packs (US9, FR-031, data-model §10): per language, upload the bank's recordings,
  // see every problem the server finds, listen to a sample call built in the browser from the
  // pack (research R14), and choose or remove the pack the TVs use
  // (`announcement.voice_pack.<lang>`; null = the voice shipped with the TV).
  import { onDestroy } from 'svelte';
  import { api, call } from '$lib/api/client';
  import { new_upload, upload_asset, type upload } from '$lib/api/upload';
  import type { asset, lang, service, setting_definition } from '$lib/api/types';
  import { can, can_edit_asset_kind, can_edit_setting } from '$lib/auth/permissions';
  import { session } from '$lib/auth/session.svelte';
  import { i18n, localized, t } from '$lib/i18n/index.svelte';
  import { branch_store } from '$lib/live/branch_store.svelte';
  import { http_settings_api, load_schema } from '$lib/settings/form.svelte';
  import { describe_error } from '$lib/setup/text';
  import Button from '$lib/ui/Button.svelte';
  import UploadProgress from '$lib/ui/UploadProgress.svelte';
  import { toasts } from '$lib/ui/toast.svelte';
  import { play_clips, type playing_t, type play_result } from '$lib/voice/player';
  import { load_sample, sample_error, type sample } from '$lib/voice/sample';
  import { sample_call } from '$lib/voice/sequence';

  const LANGS: lang[] = ['ar', 'fr', 'en'];
  const key_of = (lang: lang) => `announcement.voice_pack.${lang}`;

  const role = $derived(session.user?.role);

  let defs = $state<setting_definition[]>([]);
  let assets = $state<asset[]>([]);
  let services = $state<service[]>([]);
  /** Active pack id per language (bank level), null = built-in voice. */
  let active = $state<Record<string, number | null>>({});
  let loaded = $state(false);
  let load_error = $state('');
  let saving = $state<lang | null>(null);

  async function load_assets() {
    assets = (await call(api.GET('/assets'))).items.filter((a) => a.kind === 'voicePack');
  }
  async function load_active() {
    const { effective } = await http_settings_api.read('global', null);
    active = Object.fromEntries(LANGS.map((l) => [l, (effective[key_of(l)] as number | null | undefined) ?? null]));
  }
  async function load() {
    try {
      const [d, s] = await Promise.all([load_schema(), call(api.GET('/services')).then((r) => r.items), load_assets(), load_active()]);
      defs = d;
      services = s;
      load_error = '';
    } catch (e) {
      load_error = describe_error(e);
    }
    loaded = true;
  }
  $effect(() => {
    void load();
  });
  $effect(() => branch_store.on('assets', () => void load_assets().catch(() => {})));
  $effect(() => branch_store.on('settings', () => void load_active().catch(() => {})));

  const def_of = (lang: lang) => defs.find((d) => d.key === key_of(lang));
  const may_upload = $derived(can(role, 'voice.edit') && can_edit_asset_kind(role, 'voicePack', defs));
  const may_choose = (lang: lang) => {
    const d = def_of(lang);
    return !!d && can(role, 'voice.edit') && can_edit_setting(role, d);
  };
  const title = (lang: lang) => localized(def_of(lang)?.label) || t('voice.title', { language: t(`lang.${lang}`) });
  const packs_of = (lang: lang) => assets.filter((a) => a.language === lang).sort((a, b) => b.created_at.localeCompare(a.created_at) || a.name.localeCompare(b.name));
  const active_name = (lang: lang) => {
    const id = active[lang];
    return id !== null && id !== undefined ? (assets.find((a) => a.id === id)?.name ?? String(id)) : null;
  };

  const bytes = (n: number) => {
    const fmt = (v: number, unit: string) => new Intl.NumberFormat(i18n.lang, { style: 'unit', unit, maximumFractionDigits: 1 }).format(v);
    return n >= 1024 * 1024 ? fmt(n / 1024 / 1024, 'megabyte') : fmt(Math.max(1, Math.round(n / 1024)), 'kilobyte');
  };

  // ------------------------------------------------------------------ uploads
  let uploads = $state<{ id: number; lang: lang; upload: upload; cancel: () => void }[]>([]);
  let next_upload = 0;

  function start(lang: lang, input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    // One upload line per language: a new file replaces the last message.
    uploads = [...uploads.filter((u) => u.lang !== lang || u.upload.state === 'checking' || u.upload.state === 'sending'), { id: next_upload++, lang, upload: new_upload(file, 'voicePack', lang), cancel: () => {} }];
    const live = uploads[uploads.length - 1]!;
    const run = upload_asset(live.upload);
    live.cancel = run.cancel;
    void run.done.then((asset) => {
      if (!asset) return;
      if (!assets.some((a) => a.id === asset.id)) assets = [...assets, asset];
      toasts.push('success', t('library.uploaded', { name: asset.name }));
      setTimeout(() => (uploads = uploads.filter((u) => u.id !== live.id)), 2500);
    });
  }

  // ------------------------------------------------------------------ choose / remove
  async function choose(lang: lang, asset: asset | null) {
    saving = lang;
    try {
      const { effective } = await http_settings_api.patch('global', null, { [key_of(lang)]: asset?.id ?? null });
      active = { ...active, [lang]: (effective[key_of(lang)] as number | null | undefined) ?? null };
      toasts.push('success', asset ? t('voice.used', { name: asset.name, voice: title(lang) }) : t('voice.removed', { voice: title(lang) }));
    } catch (e) {
      toasts.push('error', describe_error(e));
    } finally {
      saving = null;
    }
  }

  // ------------------------------------------------------------------ sample
  type sample_state = { asset_id: number; result: 'loading' | play_result | 'playing' | 'error'; sample: sample | null; index: number; error: string };
  let current = $state<sample_state | null>(null);
  let playing: playing_t | null = null;

  function stop() {
    playing?.stop();
    playing = null;
  }
  onDestroy(stop);

  async function play(asset: asset) {
    stop();
    const state: sample_state = { asset_id: asset.id, result: 'loading', sample: null, index: -1, error: '' };
    current = state;
    const mine = () => current?.asset_id === asset.id && current.result !== 'stopped';
    try {
      const sample = await load_sample(asset.id, sample_call(services));
      if (!mine()) return;
      current = { ...current!, sample, result: 'playing' };
      const p = play_clips(sample.files, sample.clips, { onclip: (i) => current?.asset_id === asset.id && (current.index = i) });
      playing = p;
      const result = await p.done;
      if (playing === p) playing = null;
      if (current?.asset_id === asset.id) current = { ...current, result, index: result === 'done' ? sample.clips.length : current.index };
    } catch (e) {
      if (!mine()) return;
      const error = e instanceof sample_error ? t(`voice.sample.${e.reason}`) : describe_error(e);
      current = { ...current!, result: 'error', error };
    }
  }
  function stop_sample() {
    stop();
    if (current) current = { ...current, result: 'stopped' };
  }

  const clip_state = (s: sample_state, i: number) => (i < s.index ? 'played' : i === s.index && s.result === 'playing' ? 'playing' : 'waiting');
</script>

<h1>{t('nav.voice')}</h1>
<p class="muted intro">{t('voice.intro')}</p>

{#if load_error}
  <p class="alert-error" role="alert">{load_error} <Button onclick={load}>{t('common.retry')}</Button></p>
{:else if !loaded}
  <p class="muted">{t('common.loading')}</p>
{:else}
  <div class="langs">
    {#each LANGS as lang (lang)}
      {@const packs = packs_of(lang)}
      {@const name = active_name(lang)}
      <section class="card lang" data-testid="voice-lang" data-lang={lang} aria-labelledby="voice-{lang}">
        <header>
          <h2 id="voice-{lang}">{title(lang)}</h2>
          <p class="status" data-testid="voice-active">
            {#if name}
              <span class="chip on">{t('voice.in_use')}</span> <bdi>{name}</bdi>
            {:else}
              <span class="chip">{t('voice.built_in')}</span>
            {/if}
          </p>
          {#if name && may_choose(lang)}
            <Button data-testid="voice-remove" busy={saving === lang} onclick={() => choose(lang, null)}>{t('voice.remove')}</Button>
          {/if}
        </header>

        {#if packs.length === 0}
          <p class="muted">{t('voice.none')}</p>
        {:else}
          <ul class="packs">
            {#each packs as a (a.id)}
              {@const is_active = active[lang] === a.id}
              {@const s = current?.asset_id === a.id ? current : null}
              <li class="pack" data-testid="voice-pack" data-asset={a.id}>
                <div class="row">
                  <div class="info">
                    <strong><bdi>{a.name}</bdi></strong>
                    <span class="muted meta">{bytes(a.size_bytes)}</span>
                  </div>
                  {#if is_active}<span class="chip on" data-testid="voice-in-use">{t('voice.in_use')}</span>{/if}
                  <div class="actions">
                    {#if s && (s.result === 'loading' || s.result === 'playing')}
                      <Button data-testid="voice-stop" onclick={stop_sample}>{t('voice.stop')}</Button>
                    {:else}
                      <Button data-testid="voice-play" aria-label={t('voice.play_named', { name: a.name })} onclick={() => play(a)}>{t('voice.play')}</Button>
                    {/if}
                    {#if !is_active && may_choose(lang)}
                      <Button variant="primary" data-testid="voice-use" busy={saving === lang} onclick={() => choose(lang, a)}>{t('voice.use')}</Button>
                    {/if}
                  </div>
                </div>
                {#if s}
                  <div class="sample" data-testid="voice-sample" data-result={s.result} aria-live="polite">
                    {#if s.result === 'error'}
                      <p class="alert-error" role="alert">{s.error}</p>
                    {:else if s.result === 'loading'}
                      <p class="muted">{t('common.loading')}</p>
                    {:else if s.sample}
                      <p>
                        {t('voice.sample.call', { ticket: s.sample.ticket, counter: s.sample.counter })}
                        {#if s.result === 'failed'}<span class="err">· {t('voice.sample.failed')}</span>{/if}
                      </p>
                      <ol class="clips" dir="ltr">
                        {#each s.sample.clips as clip, i (i)}
                          <li data-testid="voice-clip" data-state={clip_state(s, i)}>{clip}</li>
                        {/each}
                      </ol>
                      {#if s.sample.missing.length}
                        <p class="warn">{t('voice.sample.missing', { what: s.sample.missing.join(', ') })}</p>
                      {/if}
                    {/if}
                  </div>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}

        {#if may_upload}
          <div class="upload">
            <label class="file">
              <span class="btn">{t('voice.upload')}</span>
              <input type="file" name="voice-file" accept=".zip,application/zip" aria-label={t('voice.upload_for', { voice: title(lang) })} onchange={(e) => start(lang, e.currentTarget)} />
            </label>
            <small class="muted">{t('asset.types.voicePack')} · {t('library.max_size')}</small>
          </div>
          {#each uploads.filter((u) => u.lang === lang) as u (u.id)}
            <UploadProgress upload={u.upload} oncancel={() => u.cancel()} ondismiss={() => (uploads = uploads.filter((x) => x.id !== u.id))} />
          {/each}
        {/if}
      </section>
    {/each}
  </div>
{/if}

<style>
  .intro {
    margin-block: 0 1rem;
  }
  .langs {
    display: grid;
    gap: 1rem;
  }
  .lang {
    display: grid;
    gap: 0.6rem;
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
  }
  h2 {
    font-size: 1.1rem;
    margin: 0;
  }
  .status {
    margin: 0;
    flex: 1;
  }
  .packs {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.5rem;
  }
  .pack {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding-block: 0.5rem;
    padding-inline: 0.75rem;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.75rem;
  }
  .info {
    flex: 1;
    min-inline-size: 12rem;
    display: flex;
    flex-direction: column;
    overflow-wrap: anywhere;
  }
  .meta {
    font-size: 0.85rem;
  }
  .actions {
    display: flex;
    gap: 0.5rem;
  }
  .sample {
    margin-block-start: 0.5rem;
    font-size: 0.9rem;
  }
  .sample p {
    margin-block: 0 0.3rem;
  }
  .clips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
    list-style: none;
    margin: 0;
    padding: 0;
    font-family: var(--mono);
    font-size: 0.85rem;
  }
  .clips li {
    padding-inline: 0.4rem;
    border-radius: var(--radius);
    background: var(--surface-2);
  }
  .clips li[data-state='playing'] {
    background: var(--primary);
    color: var(--on-primary);
  }
  .clips li[data-state='played'] {
    color: var(--text-muted);
  }
  .warn {
    color: var(--warning);
  }
  .err {
    color: var(--danger);
  }
  .upload {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.75rem;
  }
  .file {
    position: relative;
    display: inline-flex;
  }
  .file input {
    position: absolute;
    inset: 0;
    opacity: 0;
    cursor: pointer;
  }
  .file:has(input:focus-visible) .btn {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .btn {
    display: inline-block;
    padding-block: 0.4rem;
    padding-inline: 0.9rem;
    border-radius: var(--radius);
    background: var(--primary);
    color: var(--on-primary);
    font-weight: 600;
  }
</style>
