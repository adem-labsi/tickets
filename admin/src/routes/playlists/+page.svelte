<script lang="ts">
  // Playlists of the selected branch (US8 AS4–AS6, FR-033): each item is an ad with a duration
  // (required for images), a weight (how often it plays per cycle) and an optional schedule
  // (dates, weekdays, hours). TVs using a playlist get its changes from the server
  // (`playlist.changed`). A playlist assigned to a TV cannot be deleted (`409 playlist_in_use`).
  import { api, call } from '$lib/api/client';
  import { ApiError } from '$lib/api/errors';
  import { fieldErrors } from '$lib/api/fieldErrors';
  import type { Ad, Display, Playlist, PlaylistItem } from '$lib/api/types';
  import { can } from '$lib/auth/permissions';
  import { session } from '$lib/auth/session.svelte';
  import { i18n, localized, t } from '$lib/i18n/index.svelte';
  import { branchStore } from '$lib/live/branchStore.svelte';
  import { cleanDraft, draftOf, emptySchedule, newItem, validatePlaylist, WEEKDAYS, WEIGHT_MAX, WEIGHT_MIN } from '$lib/playlists/validate';
  import { describeError, fieldText, say } from '$lib/setup/text';
  import { hasErrors, type FieldErrors } from '$lib/setup/validate';
  import { formatDateTime, formatDuration, locale } from '$lib/time/format';
  import Button from '$lib/ui/Button.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import Field from '$lib/ui/Field.svelte';
  import FormDialog from '$lib/ui/FormDialog.svelte';
  import SortableList from '$lib/ui/SortableList.svelte';
  import Table, { type Column } from '$lib/ui/Table.svelte';
  import { toasts } from '$lib/ui/toast.svelte';

  const mayEdit = $derived(can(session.user?.role, 'ads.edit'));
  const branchId = $derived(session.selectedBranchId);
  const timeZone = $derived(session.selectedBranch?.timezone ?? 'UTC');

  let playlists = $state<Playlist[]>([]);
  let ads = $state<Ad[]>([]);
  /** Displays from GET /displays (the live store has them too, but may not be connected yet). */
  let displayList = $state<Display[]>([]);
  let loaded = $state(false);
  let loadError = $state('');

  async function load(id = branchId) {
    if (!id) return;
    try {
      const q = { params: { query: { branchId: id } } };
      const [p, a, d] = await Promise.all([call(api.GET('/playlists', q)), call(api.GET('/ads', q)), call(api.GET('/displays', q))]);
      if (id !== branchId) return;
      playlists = p.items;
      ads = a.items;
      displayList = d.items;
      loadError = '';
    } catch (e) {
      loadError = describeError(e);
    }
    loaded = true;
  }
  $effect(() => {
    loaded = false;
    void load(branchId);
  });

  const displays = $derived(branchStore.branchId === branchId && branchStore.data ? branchStore.data.displays : displayList);
  const adById = $derived(new Map(ads.map((a) => [a.id, a])));
  const usedBy = (p: Playlist) => displays.filter((d) => d.playlistId === p.id);

  /** Short weekday names, Sunday first (0 = Sunday), in the interface language. */
  const weekdayNames = $derived.by(() => {
    const f = new Intl.DateTimeFormat(locale(i18n.lang), { weekday: 'short', timeZone: 'UTC' });
    return WEEKDAYS.map((d) => f.format(new Date(Date.UTC(2023, 0, 1 + d)))); // 2023-01-01 was a Sunday
  });
  /** Monday first in the form, as staff read a week. */
  const FORM_DAYS = [1, 2, 3, 4, 5, 6, 0] as const;

  // ------------------------------------------------------------------ edit
  interface Row {
    key: number;
    item: PlaylistItem;
  }
  let open = $state(false);
  let editing = $state<Playlist | null>(null);
  let name = $state('');
  let rows = $state<Row[]>([]);
  let addAdId = $state('');
  let errors = $state<FieldErrors>({});
  let formError = $state('');
  let nextKey = 0;

  function openForm(p: Playlist | null) {
    editing = p;
    const d = draftOf(p);
    name = d.name;
    rows = d.items.map((item) => ({ key: nextKey++, item }));
    addAdId = '';
    errors = {};
    formError = '';
    open = true;
  }

  function addItem() {
    const ad = adById.get(addAdId);
    if (!ad) return;
    rows = [...rows, { key: nextKey++, item: newItem(ad) }];
    addAdId = '';
  }
  function removeRow(key: number) {
    rows = rows.filter((r) => r.key !== key);
    errors = {};
  }
  function toggleDay(row: Row, day: number, on: boolean) {
    const s = row.item.schedule ?? emptySchedule();
    s.daysOfWeek = on ? [...s.daysOfWeek.filter((d) => d !== day), day] : s.daysOfWeek.filter((d) => d !== day);
    row.item.schedule = s;
  }
  /** Number inputs bound to a nullable integer: empty → null. */
  const num = (v: string): number | null => (v.trim() === '' ? null : Number(v));

  async function save(): Promise<boolean> {
    const id = branchId;
    if (!id) return false;
    const draft = cleanDraft({ name, items: rows.map((r) => r.item) });
    errors = validatePlaylist(draft, ads);
    formError = '';
    if (hasErrors(errors)) return false;
    let saved: Playlist;
    try {
      saved = editing
        ? await call(api.PATCH('/playlists/{playlistId}', { params: { path: { playlistId: editing.id } }, body: draft }))
        : await call(api.POST('/playlists', { body: { branchId: id, ...draft } }));
    } catch (e) {
      const r = fieldErrors(e);
      errors = r.fields;
      formError = say(r.form);
      return false;
    }
    playlists = editing ? playlists.map((p) => (p.id === saved.id ? saved : p)) : [...playlists, saved];
    toasts.push('success', t(editing ? 'setup.saved' : 'setup.created', { name: saved.name }));
    return true;
  }

  // ------------------------------------------------------------------ delete
  let target = $state<Playlist | null>(null);
  let deleteOpen = $state(false);
  async function confirmDelete() {
    const p = target!;
    await call(api.DELETE('/playlists/{playlistId}', { params: { path: { playlistId: p.id } } }));
    playlists = playlists.filter((x) => x.id !== p.id);
    toasts.push('success', t('setup.deleted', { name: p.name }));
  }
  function deleteError(e: unknown): string {
    if (e instanceof ApiError && e.code === 'playlist_in_use') {
      const names = e.displayIds.map((id) => displays.find((d) => d.id === id)?.name ?? id);
      return t('error.playlist_in_use', { displays: names.join(', ') });
    }
    return describeError(e);
  }

  /** "Mon, Tue · 08:00–12:00 · from 01/12/2026", or "always". */
  function describeSchedule(item: PlaylistItem): string {
    const s = item.schedule;
    if (!s) return t('playlists.always');
    const parts: string[] = [];
    if (s.daysOfWeek.length) parts.push([...s.daysOfWeek].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => weekdayNames[d]).join(', '));
    if (s.startTime || s.endTime) parts.push(`${s.startTime ?? '00:00'}–${s.endTime ?? '24:00'}`);
    if (s.startDate && s.endDate) parts.push(t('playlists.between', { from: s.startDate, to: s.endDate }));
    else if (s.startDate) parts.push(t('playlists.from', { date: s.startDate }));
    else if (s.endDate) parts.push(t('playlists.until', { date: s.endDate }));
    return parts.join(' · ') || t('playlists.always');
  }

  const columns: Column<Playlist>[] = $derived([
    { key: 'name', label: t('setup.name'), sortValue: (r) => r.name, cell: nameCell },
    { key: 'items', label: t('playlists.items'), cell: itemsCell },
    { key: 'displays', label: t('playlists.displays'), cell: displaysCell },
    { key: 'updated', label: t('playlists.updated'), sortValue: (r) => r.updatedAt, cell: updatedCell },
    ...(mayEdit ? [{ key: 'actions', label: t('setup.actions'), cell: actionsCell, align: 'end' as const }] : []),
  ]);
</script>

{#snippet nameCell(r: Playlist)}<strong data-playlist={r.id}><bdi>{r.name}</bdi></strong>{/snippet}
{#snippet itemsCell(r: Playlist)}
  {#if r.items.length === 0}
    <span class="muted">{t('playlists.empty')}</span>
  {:else}
    <ol class="summary" data-testid="playlist-items">
      {#each r.items as it, i (i)}
        <li data-ad={it.adId}>
          <bdi>{adById.get(it.adId)?.title ?? it.adId}</bdi>
          <span class="muted">
            · {it.durationSec ? formatDuration(it.durationSec, i18n.lang) : t('playlists.fullVideo')} · {t('playlists.weightShort', { weight: it.weight })} · {describeSchedule(it)}
          </span>
        </li>
      {/each}
    </ol>
  {/if}
{/snippet}
{#snippet displaysCell(r: Playlist)}
  {@const ds = usedBy(r)}
  {#if ds.length}<bdi>{ds.map((d) => d.name).join(', ')}</bdi>{:else}<span class="muted">{t('playlists.noDisplay')}</span>{/if}
{/snippet}
{#snippet updatedCell(r: Playlist)}<span class="num">{formatDateTime(r.updatedAt, timeZone, i18n.lang)}</span>{/snippet}
{#snippet actionsCell(r: Playlist)}
  <Button variant="ghost" data-testid="edit" aria-label={t('setup.editNamed', { name: r.name })} onclick={() => openForm(r)}>{t('common.edit')}</Button>
  <Button
    variant="ghost"
    data-testid="delete"
    aria-label={t('setup.deleteNamed', { name: r.name })}
    onclick={() => {
      target = r;
      deleteOpen = true;
    }}>{t('common.delete')}</Button
  >
{/snippet}

<h1>{t('nav.playlists')}</h1>
<div class="page-bar">
  <p class="muted">{t('playlists.intro', { branch: localized(session.selectedBranch?.name) })}</p>
  {#if mayEdit}<Button variant="primary" data-testid="playlist-new" onclick={() => openForm(null)}>{t('playlists.new')}</Button>{/if}
</div>

{#if loadError}
  <p class="alert-error" role="alert">{loadError} <Button onclick={() => load()}>{t('common.retry')}</Button></p>
{:else if !loaded}
  <p class="muted">{t('common.loading')}</p>
{:else}
  <Table rows={playlists} {columns} rowKey={(r) => r.id} caption={t('nav.playlists')} empty={t('playlists.none')} initialSort={{ key: 'name', dir: 1 }} />
{/if}

<FormDialog bind:open title={editing ? t('playlists.edit', { name: editing.name }) : t('playlists.new')} onsubmit={save} {formError} wide testid="playlist-form">
  <Field label={t('setup.name')} required error={fieldText(errors, 'name')}>
    {#snippet children(a)}<input {...a} name="name" bind:value={name} maxlength="80" />{/snippet}
  </Field>

  <h3 class="items-title">{t('playlists.items')}</h3>
  <p class="muted">{t('playlists.itemsHelp')}</p>
  {#if rows.length === 0}
    <p class="muted" data-testid="playlist-no-items">{t('playlists.empty')}</p>
  {:else}
    <SortableList
      items={rows}
      key={(r) => String(r.key)}
      name={(r) => adById.get(r.item.adId)?.title ?? r.item.adId}
      label={t('playlists.items')}
      onreorder={(next) => {
        rows = next;
        errors = {};
      }}
    >
      {#snippet item(row, i)}
        {@const ad = adById.get(row.item.adId)}
        {@const at = `items.${i}`}
        {@const custom = !!row.item.schedule}
        <div class="item" data-testid="playlist-item" data-ad={row.item.adId}>
          <div class="item-head">
            <span class="thumb" aria-hidden="true">
              {#if ad?.kind === 'image'}<img src={ad.url} alt="" />{:else}<span>▶</span>{/if}
            </span>
            <strong><bdi>{ad?.title ?? row.item.adId}</bdi></strong>
            <span class="muted">{ad ? t(`ads.kind.${ad.kind}`) : ''}</span>
            {#if fieldText(errors, `${at}.adId`)}<small class="error" role="alert">{fieldText(errors, `${at}.adId`)}</small>{/if}
            <span class="spacer"></span>
            <Button variant="ghost" data-testid="item-remove" aria-label={t('playlists.removeNamed', { name: ad?.title ?? row.item.adId })} onclick={() => removeRow(row.key)}>{t('playlists.remove')}</Button>
          </div>
          <div class="item-fields">
            <Field label={t('playlists.duration')} error={fieldText(errors, `${at}.durationSec`)} help={ad?.kind === 'video' ? t('playlists.durationVideoHelp') : t('playlists.durationImageHelp')}>
              {#snippet children(a)}
                <input
                  {...a}
                  name="durationSec"
                  type="number"
                  min="1"
                  step="1"
                  dir="ltr"
                  required={ad?.kind === 'image'}
                  placeholder={ad?.kind === 'video' ? t('playlists.fullVideo') : ''}
                  value={row.item.durationSec ?? ''}
                  oninput={(e) => (row.item.durationSec = num(e.currentTarget.value))}
                />
              {/snippet}
            </Field>
            <Field label={t('playlists.weight')} error={fieldText(errors, `${at}.weight`)} help={t('playlists.weightHelp', { min: WEIGHT_MIN, max: WEIGHT_MAX })}>
              {#snippet children(a)}
                <input {...a} name="weight" type="number" min={WEIGHT_MIN} max={WEIGHT_MAX} step="1" dir="ltr" value={row.item.weight} oninput={(e) => (row.item.weight = num(e.currentTarget.value) as number)} />
              {/snippet}
            </Field>
          </div>
          <fieldset class="schedule">
            <legend>{t('playlists.schedule')}</legend>
            <label class="check">
              <input type="radio" name="when-{row.key}" value="always" checked={!custom} onchange={() => (row.item.schedule = null)} />
              {t('playlists.always')}
            </label>
            <label class="check">
              <input type="radio" name="when-{row.key}" value="custom" checked={custom} onchange={() => (row.item.schedule = emptySchedule())} />
              {t('playlists.custom')}
            </label>
            {#if row.item.schedule}
              {@const s = row.item.schedule}
              <div class="days" role="group" aria-label={t('playlists.days')}>
                <span class="sub">{t('playlists.days')}</span>
                {#each FORM_DAYS as d (d)}
                  <label class="day"><input type="checkbox" name="day" value={d} checked={s.daysOfWeek.includes(d)} onchange={(e) => toggleDay(row, d, e.currentTarget.checked)} /> {weekdayNames[d]}</label>
                {/each}
                <small class="muted">{t('playlists.daysHelp')}</small>
                {#if fieldText(errors, `${at}.schedule.daysOfWeek`)}<small class="error" role="alert">{fieldText(errors, `${at}.schedule.daysOfWeek`)}</small>{/if}
              </div>
              <div class="range">
                <Field label={t('playlists.startTime')} error={fieldText(errors, `${at}.schedule.startTime`)}>
                  {#snippet children(a)}<input {...a} name="startTime" type="time" dir="ltr" value={s.startTime ?? ''} oninput={(e) => (s.startTime = e.currentTarget.value || null)} />{/snippet}
                </Field>
                <Field label={t('playlists.endTime')} error={fieldText(errors, `${at}.schedule.endTime`)}>
                  {#snippet children(a)}<input {...a} name="endTime" type="time" dir="ltr" value={s.endTime ?? ''} oninput={(e) => (s.endTime = e.currentTarget.value || null)} />{/snippet}
                </Field>
                <Field label={t('playlists.startDate')} error={fieldText(errors, `${at}.schedule.startDate`)}>
                  {#snippet children(a)}<input {...a} name="startDate" type="date" dir="ltr" value={s.startDate ?? ''} oninput={(e) => (s.startDate = e.currentTarget.value || null)} />{/snippet}
                </Field>
                <Field label={t('playlists.endDate')} error={fieldText(errors, `${at}.schedule.endDate`)}>
                  {#snippet children(a)}<input {...a} name="endDate" type="date" dir="ltr" value={s.endDate ?? ''} oninput={(e) => (s.endDate = e.currentTarget.value || null)} />{/snippet}
                </Field>
              </div>
            {/if}
          </fieldset>
        </div>
      {/snippet}
    </SortableList>
  {/if}

  <div class="add">
    <label for="pl-add">{t('playlists.addAd')}</label>
    <select id="pl-add" name="add-ad" bind:value={addAdId}>
      <option value="">{ads.length ? t('playlists.pickAd') : t('playlists.noAds')}</option>
      {#each ads as a (a.id)}<option value={a.id}>{a.title} ({t(`ads.kind.${a.kind}`)})</option>{/each}
    </select>
    <Button data-testid="item-add" disabled={!addAdId} onclick={addItem}>{t('playlists.add')}</Button>
  </div>
</FormDialog>

<ConfirmDialog
  bind:open={deleteOpen}
  title={t('playlists.deleteTitle')}
  message={t('playlists.deleteMessage')}
  affected={target ? [target.name] : []}
  confirmLabel={t('common.delete')}
  danger
  irreversible
  onconfirm={confirmDelete}
  describeError={deleteError}
/>

<style>
  .summary {
    margin: 0;
    padding-inline-start: 1.1rem;
    font-size: 0.9rem;
  }
  .items-title {
    margin-block: 1rem 0.2rem;
    font-size: 1.05rem;
  }
  .item {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  .item-head {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  .spacer {
    flex: 1;
  }
  .thumb {
    inline-size: 3.5rem;
    aspect-ratio: 16 / 9;
    display: grid;
    place-items: center;
    background: #111;
    color: #fff;
    border-radius: var(--radius);
    overflow: hidden;
  }
  .thumb img {
    max-inline-size: 100%;
    max-block-size: 100%;
    object-fit: contain;
  }
  .item-fields,
  .range {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr));
    gap: 0 0.75rem;
  }
  .schedule {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding-block: 0.4rem;
    padding-inline: 0.75rem;
    margin: 0;
  }
  .schedule legend {
    font-weight: 600;
    padding-inline: 0.25rem;
  }
  .schedule > .check {
    display: inline-flex;
    margin-inline-end: 1rem;
  }
  .days {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem 0.75rem;
    margin-block: 0.3rem 0.6rem;
  }
  .days .sub {
    font-weight: 600;
  }
  .days small {
    flex-basis: 100%;
  }
  .day {
    display: inline-flex;
    gap: 0.25rem;
    align-items: center;
  }
  .add {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin-block-start: 0.75rem;
  }
  .add select {
    inline-size: auto;
    max-inline-size: 22rem;
  }
  .error {
    color: var(--danger);
  }
</style>
