<script lang="ts">
  // Sign-in (US1 AS1, AS2, AS6). The error never says which field was wrong.
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import { page } from '$app/state';
  import { api_error } from '$lib/api/errors';
  import { branch_for, landing, sign_in } from '$lib/auth/session.svelte';
  import { error_message } from '$lib/i18n/errors';
  import { t } from '$lib/i18n/index.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Field from '$lib/ui/Field.svelte';
  import LanguageSwitch from '$lib/ui/LanguageSwitch.svelte';

  let username = $state('');
  let password = $state('');
  let busy = $state(false);
  let error = $state('');

  const next = $derived(page.url.searchParams.get('next'));

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (!username || !password) return;
    busy = true;
    error = '';
    try {
      const user = await sign_in(username.trim(), password);
      await goto(base + landing(user, next, branch_for(null)), { replaceState: true });
    } catch (err) {
      const m = error_message(err instanceof api_error ? err : { status: 0, code: 'unreachable' });
      error = t(m.key, m.params);
      password = '';
    } finally {
      busy = false;
    }
  }
</script>

<div class="page">
  <div class="lang"><LanguageSwitch /></div>
  <form class="card" onsubmit={submit} novalidate>
    <h1>{t('login.title')}</h1>
    {#if next}<p class="muted">{t('login.session_ended')}</p>{/if}
    <Field label={t('login.username')} required>
      {#snippet children(a)}<input {...a} name="username" autocomplete="username" bind:value={username} required />{/snippet}
    </Field>
    <Field label={t('login.password')} required>
      {#snippet children(a)}<input {...a} dir="ltr" name="password" type="password" autocomplete="current-password" bind:value={password} required />{/snippet}
    </Field>
    {#if error}<p class="error" role="alert" data-testid="login-error">{error}</p>{/if}
    <Button type="submit" variant="primary" {busy}>{t('login.submit')}</Button>
  </form>
</div>

<style>
  .page {
    min-block-size: 100vh;
    display: grid;
    place-items: center;
    position: relative;
  }
  .lang {
    position: absolute;
    inset-block-start: 1rem;
    inset-inline-end: 1rem;
  }
  form {
    inline-size: 22rem;
    padding: 1.5rem;
  }
  .error {
    color: var(--danger);
    background: var(--danger-bg);
    padding-block: 0.5rem;
    padding-inline: 0.75rem;
    border-radius: var(--radius);
  }
</style>
