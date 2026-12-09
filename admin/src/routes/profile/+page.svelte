<script lang="ts">
  // Client profile (US12, FR-037): the bank's whole configuration (bank-wide settings, texts,
  // services and files) out as one zip, and back in on another installation. An import is
  // previewed first, grouped by kind; nothing is applied until the admin confirms. A file with
  // problems lists them all; a file that would change the bank's look is the vendor's (CR-6).
  import { onDestroy } from 'svelte';
  import { api, call } from '$lib/api/client';
  import type { setting_definition } from '$lib/api/types';
  import { can, rank_at_least } from '$lib/auth/permissions';
  import { session } from '$lib/auth/session.svelte';
  import { issue_message } from '$lib/i18n/errors';
  import { i18n, localized, t } from '$lib/i18n/index.svelte';
  import {
    can_confirm,
    count_actions,
    default_export_name,
    file_name_from,
    group_changes,
    group_problems,
    idle,
    next,
    nothing_to_change,
    precheck_profile,
    send_profile,
    type change_action,
    type import_event,
    type profile_change,
  } from '$lib/profile/import';
  import { load_schema } from '$lib/settings/form.svelte';
  import { describe_error, say } from '$lib/setup/text';
  import Button from '$lib/ui/Button.svelte';
  import { toasts } from '$lib/ui/toast.svelte';

  const role = $derived(session.user?.role);
  /** A bank admin may import a file only if it leaves the bank's look as it is. */
  const look_is_vendors = $derived(!!role && !rank_at_least(role, 'superadmin'));
  const collator = $derived(new Intl.Collator(i18n.lang, { sensitivity: 'base', numeric: true }));
  const count = (n: number) => new Intl.NumberFormat(i18n.lang).format(n);

  // Setting names for the preview; the key alone when the schema cannot be read.
  let definitions = $state<setting_definition[]>([]);
  load_schema()
    .then((d) => (definitions = d))
    .catch(() => {});
  const setting_label = (key: string) => localized(definitions.find((d) => d.key === key)?.label);

  // ------------------------------------------------------------------ export

  let exporting = $state(false);
  async function export_profile() {
    exporting = true;
    try {
      const request = api.GET('/client-profile/export', { parseAs: 'blob' });
      const blob = (await call(request)) as unknown as Blob;
      const { response } = await request;
      const name = file_name_from(response.headers.get('content-disposition'), default_export_name(new Date()));
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toasts.push('success', t('profile.exported', { name }));
    } catch (e) {
      toasts.push('error', describe_error(e));
    } finally {
      exporting = false;
    }
  }

  // ------------------------------------------------------------------ import

  let imp = $state(idle());
  const send = (e: import_event) => (imp = next(imp, e));
  let abort: (() => void) | null = null;
  onDestroy(() => abort?.());

  const groups = $derived(imp.preview ? group_changes(imp.preview, collator.compare) : []);
  const totals = $derived(imp.preview ? count_actions(imp.preview) : null);
  const nothing = $derived(!!imp.preview && nothing_to_change(imp.preview));
  const problem_groups = $derived(imp.problems ? group_problems(imp.problems) : []);
  const busy = $derived(imp.state === 'previewing' || imp.state === 'applying');

  async function choose(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file || imp.state === 'applying') return;
    abort?.();
    send({ type: 'choose', file });
    const mine = imp;
    const refused = await precheck_profile(file);
    if (imp.file !== mine.file) return;
    if (refused) return void send({ type: 'failed', error: refused });
    await run(file, true);
  }

  async function confirm() {
    if (!can_confirm(imp) || !imp.file) return;
    send({ type: 'confirm' });
    await run(imp.file, false);
  }

  /** Send the file (dry run or not) and feed the answer to the state machine. */
  async function run(file: File, dry_run: boolean) {
    const sending = send_profile(file, dry_run, (p) => {
      if (imp.file === file) send({ type: 'progress', progress: p });
    });
    abort = sending.abort;
    const outcome = await sending.done;
    if (imp.file !== file) return;
    abort = null;
    if (!outcome.ok) return void send({ type: 'failed', error: outcome.error, problems: outcome.problems });
    send(dry_run ? { type: 'previewed', result: outcome.result } : { type: 'applied', result: outcome.result });
    if (!dry_run) toasts.push('success', t('profile.applied'));
  }

  function cancel() {
    abort?.();
    abort = null;
    send({ type: 'reset' });
  }

  // ------------------------------------------------------------------ labels

  const change_name = (c: profile_change) => (c.type === 'setting' ? setting_label(c.key) : '');
  const action_class: Record<change_action, string> = { add: 'on', change: 'changed', remove: 'off', reuse: '' };
  const summary = (n: Record<change_action, number>) =>
    (['add', 'change', 'remove', 'reuse'] as const)
      .filter((a) => n[a] > 0)
      .map((a) => t(`profile.count.${a}`, { count: n[a], n: count(n[a]) }))
      .join(' · ');
</script>

<h1>{t('nav.profile')}</h1>
<p class="muted">{t('profile.intro')}</p>

<section class="card block" aria-labelledby="export-title">
  <h2 id="export-title">{t('profile.export.title')}</h2>
  <p class="muted">{t('profile.export.body')}</p>
  {#if can(role, 'profile.export')}
    <Button variant="primary" data-testid="profile-export" busy={exporting} onclick={export_profile}>{t('profile.export.action')}</Button>
  {/if}
</section>

<section class="card block" aria-labelledby="import-title" data-testid="profile-import" data-state={imp.state}>
  <h2 id="import-title">{t('profile.import.title')}</h2>
  <p class="muted">{t('profile.import.body')}</p>
  {#if look_is_vendors}<p class="muted note" data-testid="profile-look-note">{t('profile.import.look_note')}</p>{/if}

  {#if can(role, 'profile.import')}
    <div class="pick">
      <label class="btn-file" class:disabled={busy}>
        <span>{imp.state === 'idle' ? t('profile.import.choose') : t('profile.import.choose_other')}</span>
        <input type="file" name="profile-file" accept=".zip,application/zip" disabled={busy} onchange={(e) => choose(e.currentTarget)} />
      </label>
      <small class="muted">{t('profile.import.types')}</small>
    </div>
  {/if}

  {#if imp.file && imp.state !== 'idle'}
    <p class="file">
      <span class="muted">{t('profile.import.file')}</span>
      <bdi data-testid="profile-file-name">{imp.file.name}</bdi>
    </p>
  {/if}

  {#if imp.state === 'previewing' || imp.state === 'applying'}
    <div class="progress" role="status" aria-live="polite">
      <progress max="100" value={imp.progress > 0 && imp.progress < 1 ? Math.round(imp.progress * 100) : undefined}></progress>
      <span>{imp.state === 'previewing' ? t('profile.import.reading') : t('profile.import.applying')}</span>
      {#if imp.state === 'previewing'}<Button variant="ghost" data-testid="profile-cancel" onclick={cancel}>{t('common.cancel')}</Button>{/if}
    </div>
  {/if}

  {#if imp.state === 'failed'}
    <div class="alert-error failed" role="alert" data-testid="profile-error">
      {#if imp.problems}
        <p>{t('profile.problems.title', { count: imp.problems.length, n: count(imp.problems.length) })}</p>
        {#each problem_groups as g (g.part)}
          <h3>{t(`profile.part.${g.part}`)}</h3>
          <ul>
            {#each g.problems as p, i (i)}
              <li data-testid="profile-problem" data-path={p.issue.path}>
                {#if p.where}<span class="code" dir="ltr">{p.where}</span>{/if}
                <span>{say(issue_message(p.issue))}</span>
              </li>
            {/each}
          </ul>
        {/each}
      {:else}
        <p>{say(imp.error) || t('error.generic')}</p>
      {/if}
      <p class="nothing-applied">{t('profile.nothing_applied')}</p>
    </div>
  {/if}

  {#if (imp.state === 'ready' || imp.state === 'done') && imp.preview && totals}
    {#if imp.state === 'done'}
      <p class="ok" role="status" data-testid="profile-done">{t('profile.done')} {summary(totals)}</p>
    {:else if nothing}
      <p class="ok" role="status" data-testid="profile-nothing">{t('profile.nothing')}</p>
    {:else}
      <p role="status" data-testid="profile-summary"><strong>{t('profile.preview.title')}</strong> {summary(totals)}</p>
      <p class="muted">{t('profile.preview.not_yet')}</p>
    {/if}

    {#if !nothing}
      <div class="groups" data-testid="profile-preview">
        {#each groups as g (g.type)}
          <section class="group" data-testid="profile-group" data-type={g.type} aria-labelledby="group-{g.type}">
            <h3 id="group-{g.type}">{t(`profile.type.${g.type}`)} <span class="muted counts">{summary(g.counts)}</span></h3>
            <ul>
              {#each g.changes as c (c.action + c.key)}
                <li data-testid="profile-change" data-action={c.action} data-key={c.key}>
                  <span class="chip {action_class[c.action]}">{t(`profile.action.${c.action}`)}</span>
                  {#if change_name(c)}
                    <span>{change_name(c)}</span>
                    <span class="code muted" dir="ltr">{c.key}</span>
                  {:else}
                    <bdi class:code={c.type !== 'asset'}>{c.key}</bdi>
                  {/if}
                </li>
              {/each}
            </ul>
          </section>
        {/each}
      </div>
    {/if}

    {#if imp.state === 'ready'}
      <div class="actions">
        {#if !nothing}
          <Button variant="primary" data-testid="profile-confirm" onclick={confirm}>{t('profile.confirm')}</Button>
          <p class="muted warn">{t('profile.preview.warning')}</p>
        {/if}
        <Button variant="ghost" data-testid="profile-cancel" onclick={cancel}>{nothing ? t('common.close') : t('common.cancel')}</Button>
      </div>
    {/if}
  {/if}
</section>

<style>
  .block {
    margin-block: 1rem;
  }
  .block h2 {
    margin-block: 0 0.4rem;
    font-size: 1.15rem;
  }
  .note {
    border-inline-start: 3px solid var(--border);
    padding-inline-start: 0.6rem;
  }
  .pick {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.75rem;
  }
  .btn-file {
    position: relative;
    display: inline-flex;
    padding-block: 0.4rem;
    padding-inline: 0.9rem;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
    cursor: pointer;
  }
  .btn-file:focus-within {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .btn-file.disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }
  .btn-file input {
    position: absolute;
    inset: 0;
    opacity: 0;
    cursor: inherit;
  }
  .file {
    display: flex;
    gap: 0.5rem;
    margin-block: 0.75rem 0;
    overflow-wrap: anywhere;
  }
  .progress {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.75rem;
    margin-block-start: 0.75rem;
  }
  .failed {
    margin-block-start: 0.75rem;
  }
  .failed p {
    margin-block: 0 0.4rem;
  }
  .failed h3 {
    font-size: 1rem;
    margin-block: 0.6rem 0.2rem;
  }
  .failed ul,
  .group ul {
    margin: 0;
    padding-inline-start: 1.2rem;
  }
  .failed li {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 0.5rem;
  }
  .nothing-applied {
    font-weight: 600;
    margin-block-start: 0.6rem !important;
  }
  .ok {
    color: var(--success);
    background: var(--success-bg);
    padding: 0.5rem 0.75rem;
    border-radius: var(--radius);
  }
  .groups {
    display: grid;
    gap: 0.75rem;
    margin-block: 0.75rem;
  }
  .group h3 {
    font-size: 1rem;
    margin-block: 0 0.3rem;
  }
  .counts {
    font-weight: normal;
    font-size: 0.9rem;
  }
  .group ul {
    list-style: none;
    padding: 0;
    display: grid;
    gap: 0.2rem;
  }
  .group li {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.25rem 0.5rem;
  }
  .chip {
    min-inline-size: 5.5rem;
    text-align: center;
  }
  .chip.changed {
    background: var(--surface-2);
    color: var(--primary);
  }
  .code {
    font-family: var(--mono);
    font-size: 0.9em;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.75rem;
  }
  .warn {
    margin: 0;
    flex: 1 1 16rem;
  }
</style>
