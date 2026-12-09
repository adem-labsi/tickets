<script lang="ts">
  // Playlists of the selected branch (US8 AS4–AS6, FR-033): each item is an ad with a duration
  // (required for images), a weight (how often it plays per cycle) and an optional schedule
  // (dates, weekdays, hours). TVs using a playlist get its changes from the server
  // (`playlist.changed`). A playlist assigned to a TV cannot be deleted (`409 playlist_in_use`).
  import { api, call } from '$lib/api/client';
  import { api_error } from '$lib/api/errors';
  import { field_errors } from '$lib/api/field_errors';
  import type { ad, display, playlist, playlist_item } from '$lib/api/types';
  import { can } from '$lib/auth/permissions';
  import { session } from '$lib/auth/session.svelte';
  import { i18n, localized, t } from '$lib/i18n/index.svelte';
  import { branch_store } from '$lib/live/branch_store.svelte';
  import { clean_draft, draft_of, empty_schedule, new_item, validate_playlist, WEEKDAYS, WEIGHT_MAX, WEIGHT_MIN } from '$lib/playlists/validate';
  import { describe_error, field_text, say } from '$lib/setup/text';
  import { has_errors, type field_errors_t } from '$lib/setup/validate';
  import { format_date_time, format_duration, locale } from '$lib/time/format';
  import Button from '$lib/ui/Button.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import Field from '$lib/ui/Field.svelte';
  import FormDialog from '$lib/ui/FormDialog.svelte';
  import SortableList from '$lib/ui/SortableList.svelte';
  import Table, { type column } from '$lib/ui/Table.svelte';
  import { toasts } from '$lib/ui/toast.svelte';

  const may_edit = $derived(can(session.user?.role, 'ads.edit'));
  const branch_id = $derived(session.selected_branch_id);
  const time_zone = $derived(session.selected_branch?.timezone ?? 'UTC');

  let playlists = $state<playlist[]>([]);
  let ads = $state<ad[]>([]);
  /** Displays from GET /displays (the live store has them too, but may not be connected yet). */
  let display_list = $state<display[]>([]);
  let loaded = $state(false);
  let load_error = $state('');

  async function load(id: number | null = branch_id) {
    if (!id) return;
    try {
      const q = { params: { query: { branch_id: id } } };
      const [p, a, d] = await Promise.all([call(api.GET('/playlists', q)), call(api.GET('/ads', q)), call(api.GET('/displays', q))]);
      if (id !== branch_id) return;
      playlists = p.items;
      ads = a.items;
      display_list = d.items;
      load_error = '';
    } catch (e) {
      load_error = describe_error(e);
    }
    loaded = true;
  }
  $effect(() => {
    loaded = false;
    void load(branch_id);
  });

  const displays = $derived(branch_store.branch_id === branch_id && branch_store.data ? branch_store.data.displays : display_list);
  const ad_by_id = $derived(new Map(ads.map((a) => [a.id, a])));
  const used_by = (p: playlist) => displays.filter((d) => d.playlist_id === p.id);

  /** Short weekday names, Sunday first (0 = Sunday), in the interface language. */
  const weekday_names = $derived.by(() => {
    const f = new Intl.DateTimeFormat(locale(i18n.lang), { weekday: 'short', timeZone: 'UTC' });
    return WEEKDAYS.map((d) => f.format(new Date(Date.UTC(2023, 0, 1 + d)))); // 2023-01-01 was a Sunday
  });
  /** Monday first in the form, as staff read a week. */
  const FORM_DAYS = [1, 2, 3, 4, 5, 6, 0] as const;

  // ------------------------------------------------------------------ edit
  interface row {
    key: number;
    item: playlist_item;
  }
  let open = $state(false);
  let editing = $state<playlist | null>(null);
  let name = $state('');
  let rows = $state<row[]>([]);
  let add_ad_id = $state<number | null>(null);
  let errors = $state<field_errors_t>({});
  let form_error = $state('');
  let next_key = 0;

  function open_form(p: playlist | null) {
    editing = p;
    const d = draft_of(p);
    name = d.name;
    rows = d.items.map((item) => ({ key: next_key++, item }));
    add_ad_id = null;
    errors = {};
    form_error = '';
    open = true;
  }

  function add_item() {
    const ad = add_ad_id !== null ? ad_by_id.get(add_ad_id) : undefined;
    if (!ad) return;
    rows = [...rows, { key: next_key++, item: new_item(ad) }];
    add_ad_id = null;
  }
  function remove_row(key: number) {
    rows = rows.filter((r) => r.key !== key);
    errors = {};
  }
  function toggle_day(row: row, day: number, on: boolean) {
    const s = row.item.schedule ?? empty_schedule();
    s.days_of_week = on ? [...s.days_of_week.filter((d) => d !== day), day] : s.days_of_week.filter((d) => d !== day);
    row.item.schedule = s;
  }
  /** Number inputs bound to a nullable integer: empty → null. */
  const num = (v: string): number | null => (v.trim() === '' ? null : Number(v));

  async function save(): Promise<boolean> {
    const id = branch_id;
    if (!id) return false;
    const draft = clean_draft({ name, items: rows.map((r) => r.item) });
    errors = validate_playlist(draft, ads);
    form_error = '';
    if (has_errors(errors)) return false;
    let saved: playlist;
    try {
      saved = editing
        ? await call(api.PATCH('/playlists/{playlist_id}', { params: { path: { playlist_id: editing.id } }, body: draft }))
        : await call(api.POST('/playlists', { body: { branch_id: id, ...draft } }));
    } catch (e) {
      const r = field_errors(e);
      errors = r.fields;
      form_error = say(r.form);
      return false;
    }
    playlists = editing ? playlists.map((p) => (p.id === saved.id ? saved : p)) : [...playlists, saved];
    toasts.push('success', t(editing ? 'setup.saved' : 'setup.created', { name: saved.name }));
    return true;
  }

  // ------------------------------------------------------------------ delete
  let target = $state<playlist | null>(null);
  let delete_open = $state(false);
  async function confirm_delete() {
    const p = target!;
    await call(api.DELETE('/playlists/{playlist_id}', { params: { path: { playlist_id: p.id } } }));
    playlists = playlists.filter((x) => x.id !== p.id);
    toasts.push('success', t('setup.deleted', { name: p.name }));
  }
  function delete_error(e: unknown): string {
    if (e instanceof api_error && e.code === 'playlist_in_use') {
      const names = (e.display_ids ?? []).map((id) => displays.find((d) => d.id === id)?.name ?? String(id));
      return t('error.playlist_in_use', { displays: names.join(', ') });
    }
    return describe_error(e);
  }

  /** "Mon, Tue · 08:00–12:00 · from 01/12/2026", or "always". */
  function describe_schedule(item: playlist_item): string {
    const s = item.schedule;
    if (!s) return t('playlists.always');
    const parts: string[] = [];
    if (s.days_of_week.length) parts.push([...s.days_of_week].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => weekday_names[d]).join(', '));
    if (s.start_time || s.end_time) parts.push(`${s.start_time ?? '00:00'}–${s.end_time ?? '24:00'}`);
    if (s.start_date && s.end_date) parts.push(t('playlists.between', { from: s.start_date, to: s.end_date }));
    else if (s.start_date) parts.push(t('playlists.from', { date: s.start_date }));
    else if (s.end_date) parts.push(t('playlists.until', { date: s.end_date }));
    return parts.join(' · ') || t('playlists.always');
  }

  const columns: column<playlist>[] = $derived([
    { key: 'name', label: t('setup.name'), sort_value: (r) => r.name, cell: name_cell },
    { key: 'items', label: t('playlists.items'), cell: items_cell },
    { key: 'displays', label: t('playlists.displays'), cell: displays_cell },
    { key: 'updated', label: t('playlists.updated'), sort_value: (r) => r.updated_at, cell: updated_cell },
    ...(may_edit ? [{ key: 'actions', label: t('setup.actions'), cell: actions_cell, align: 'end' as const }] : []),
  ]);
</script>

{#snippet name_cell(r: playlist)}<strong data-playlist={r.id}><bdi>{r.name}</bdi></strong>{/snippet}
{#snippet items_cell(r: playlist)}
  {#if r.items.length === 0}
    <span class="muted">{t('playlists.empty')}</span>
  {:else}
    <ol class="summary" data-testid="playlist-items">
      {#each r.items as it, i (i)}
        <li data-ad={it.ad_id}>
          <bdi>{ad_by_id.get(it.ad_id)?.title ?? String(it.ad_id)}</bdi>
          <span class="muted">
            · {it.duration_sec ? format_duration(it.duration_sec, i18n.lang) : t('playlists.full_video')} · {t('playlists.weight_short', { weight: it.weight })} · {describe_schedule(it)}
          </span>
        </li>
      {/each}
    </ol>
  {/if}
{/snippet}
{#snippet displays_cell(r: playlist)}
  {@const ds = used_by(r)}
  {#if ds.length}<bdi>{ds.map((d) => d.name).join(', ')}</bdi>{:else}<span class="muted">{t('playlists.no_display')}</span>{/if}
{/snippet}
{#snippet updated_cell(r: playlist)}<span class="num">{format_date_time(r.updated_at, time_zone, i18n.lang)}</span>{/snippet}
{#snippet actions_cell(r: playlist)}
  <Button variant="ghost" data-testid="edit" aria-label={t('setup.edit_named', { name: r.name })} onclick={() => open_form(r)}>{t('common.edit')}</Button>
  <Button
    variant="ghost"
    data-testid="delete"
    aria-label={t('setup.delete_named', { name: r.name })}
    onclick={() => {
      target = r;
      delete_open = true;
    }}>{t('common.delete')}</Button
  >
{/snippet}

<h1>{t('nav.playlists')}</h1>
<div class="page-bar">
  <p class="muted">{t('playlists.intro', { branch: localized(session.selected_branch?.name) })}</p>
  {#if may_edit}<Button variant="primary" data-testid="playlist-new" onclick={() => open_form(null)}>{t('playlists.new')}</Button>{/if}
</div>

{#if load_error}
  <p class="alert-error" role="alert">{load_error} <Button onclick={() => load()}>{t('common.retry')}</Button></p>
{:else if !loaded}
  <p class="muted">{t('common.loading')}</p>
{:else}
  <Table rows={playlists} {columns} row_key={(r) => r.id} caption={t('nav.playlists')} empty={t('playlists.none')} initial_sort={{ key: 'name', dir: 1 }} />
{/if}

<FormDialog bind:open title={editing ? t('playlists.edit', { name: editing.name }) : t('playlists.new')} onsubmit={save} {form_error} wide testid="playlist-form">
  <Field label={t('setup.name')} required error={field_text(errors, 'name')}>
    {#snippet children(a)}<input {...a} name="name" bind:value={name} maxlength="80" />{/snippet}
  </Field>

  <h3 class="items-title">{t('playlists.items')}</h3>
  <p class="muted">{t('playlists.items_help')}</p>
  {#if rows.length === 0}
    <p class="muted" data-testid="playlist-no-items">{t('playlists.empty')}</p>
  {:else}
    <SortableList
      items={rows}
      key={(r) => String(r.key)}
      name={(r) => ad_by_id.get(r.item.ad_id)?.title ?? String(r.item.ad_id)}
      label={t('playlists.items')}
      onreorder={(next) => {
        rows = next;
        errors = {};
      }}
    >
      {#snippet item(row, i)}
        {@const ad = ad_by_id.get(row.item.ad_id)}
        {@const at = `items.${i}`}
        {@const custom = !!row.item.schedule}
        <div class="item" data-testid="playlist-item" data-ad={row.item.ad_id}>
          <div class="item-head">
            <span class="thumb" aria-hidden="true">
              {#if ad?.kind === 'image'}<img src={ad.url} alt="" />{:else}<span>▶</span>{/if}
            </span>
            <strong><bdi>{ad?.title ?? String(row.item.ad_id)}</bdi></strong>
            <span class="muted">{ad ? t(`ads.kind.${ad.kind}`) : ''}</span>
            {#if field_text(errors, `${at}.ad_id`)}<small class="error" role="alert">{field_text(errors, `${at}.ad_id`)}</small>{/if}
            <span class="spacer"></span>
            <Button variant="ghost" data-testid="item-remove" aria-label={t('playlists.remove_named', { name: ad?.title ?? String(row.item.ad_id) })} onclick={() => remove_row(row.key)}>{t('playlists.remove')}</Button>
          </div>
          <div class="item-fields">
            <Field label={t('playlists.duration')} error={field_text(errors, `${at}.duration_sec`)} help={ad?.kind === 'video' ? t('playlists.duration_video_help') : t('playlists.duration_image_help')}>
              {#snippet children(a)}
                <input
                  {...a}
                  name="duration_sec"
                  type="number"
                  min="1"
                  step="1"
                  dir="ltr"
                  required={ad?.kind === 'image'}
                  placeholder={ad?.kind === 'video' ? t('playlists.full_video') : ''}
                  value={row.item.duration_sec ?? ''}
                  oninput={(e) => (row.item.duration_sec = num(e.currentTarget.value))}
                />
              {/snippet}
            </Field>
            <Field label={t('playlists.weight')} error={field_text(errors, `${at}.weight`)} help={t('playlists.weight_help', { min: WEIGHT_MIN, max: WEIGHT_MAX })}>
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
              <input type="radio" name="when-{row.key}" value="custom" checked={custom} onchange={() => (row.item.schedule = empty_schedule())} />
              {t('playlists.custom')}
            </label>
            {#if row.item.schedule}
              {@const s = row.item.schedule}
              <div class="days" role="group" aria-label={t('playlists.days')}>
                <span class="sub">{t('playlists.days')}</span>
                {#each FORM_DAYS as d (d)}
                  <label class="day"><input type="checkbox" name="day" value={d} checked={s.days_of_week.includes(d)} onchange={(e) => toggle_day(row, d, e.currentTarget.checked)} /> {weekday_names[d]}</label>
                {/each}
                <small class="muted">{t('playlists.days_help')}</small>
                {#if field_text(errors, `${at}.schedule.days_of_week`)}<small class="error" role="alert">{field_text(errors, `${at}.schedule.days_of_week`)}</small>{/if}
              </div>
              <div class="range">
                <Field label={t('playlists.start_time')} error={field_text(errors, `${at}.schedule.start_time`)}>
                  {#snippet children(a)}<input {...a} name="start_time" type="time" dir="ltr" value={s.start_time ?? ''} oninput={(e) => (s.start_time = e.currentTarget.value || null)} />{/snippet}
                </Field>
                <Field label={t('playlists.end_time')} error={field_text(errors, `${at}.schedule.end_time`)}>
                  {#snippet children(a)}<input {...a} name="end_time" type="time" dir="ltr" value={s.end_time ?? ''} oninput={(e) => (s.end_time = e.currentTarget.value || null)} />{/snippet}
                </Field>
                <Field label={t('playlists.start_date')} error={field_text(errors, `${at}.schedule.start_date`)}>
                  {#snippet children(a)}<input {...a} name="start_date" type="date" dir="ltr" value={s.start_date ?? ''} oninput={(e) => (s.start_date = e.currentTarget.value || null)} />{/snippet}
                </Field>
                <Field label={t('playlists.end_date')} error={field_text(errors, `${at}.schedule.end_date`)}>
                  {#snippet children(a)}<input {...a} name="end_date" type="date" dir="ltr" value={s.end_date ?? ''} oninput={(e) => (s.end_date = e.currentTarget.value || null)} />{/snippet}
                </Field>
              </div>
            {/if}
          </fieldset>
        </div>
      {/snippet}
    </SortableList>
  {/if}

  <div class="add">
    <label for="pl-add">{t('playlists.add_ad')}</label>
    <select id="pl-add" name="add-ad" value={add_ad_id ?? ''} onchange={(e) => (add_ad_id = e.currentTarget.value ? Number(e.currentTarget.value) : null)}>
      <option value="">{ads.length ? t('playlists.pick_ad') : t('playlists.no_ads')}</option>
      {#each ads as a (a.id)}<option value={a.id}>{a.title} ({t(`ads.kind.${a.kind}`)})</option>{/each}
    </select>
    <Button data-testid="item-add" disabled={add_ad_id === null} onclick={add_item}>{t('playlists.add')}</Button>
  </div>
</FormDialog>

<ConfirmDialog
  bind:open={delete_open}
  title={t('playlists.delete_title')}
  message={t('playlists.delete_message')}
  affected={target ? [target.name] : []}
  confirm_label={t('common.delete')}
  danger
  irreversible
  onconfirm={confirm_delete}
  describe_error={delete_error}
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
