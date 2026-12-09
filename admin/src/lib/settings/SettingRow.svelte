<script lang="ts">
  // One setting: label and help from its definition (UI language, French fallback), the level
  // its value comes from, the control for its type, and "use the level above".
  import type { asset, setting_definition } from '$lib/api/types';
  import { localized, t } from '$lib/i18n/index.svelte';
  import { say } from '$lib/setup/text';
  import { field_of, GROUPED } from './fields';
  import type { settings_form } from './form.svelte';
  import { parent_scope } from './resolve';

  interface props {
    def: setting_definition;
    form: settings_form;
    /** The user may not change this setting (role, or the bank's look: CR-6). */
    readonly: boolean;
    /** Why it is read-only, when the page should say (superadmin-only settings). */
    locked_reason?: string;
    assets: asset[];
  }
  let { def, form, readonly, locked_reason, assets }: props = $props();

  const id = $derived(`set-${def.key.replace(/\./g, '-')}`);
  const Control = $derived(field_of(def));
  const value = $derived(form.value(def.key));
  const source = $derived(form.source(def.key));
  const edited = $derived(form.edited(def.key));
  const error = $derived(form.errors[def.key] ? say(form.errors[def.key]) : undefined);
  const help = $derived(localized(def.description));
  const describedby = $derived([help ? `${id}-help` : '', error ? `${id}-err` : ''].filter(Boolean).join(' ') || undefined);
  const grouped = $derived(GROUPED.has(def.type));
  const above_label = $derived(t(`settings.use_above.${parent_scope(form.scope) ?? 'default'}`));
  const error_text = (path: string) => (form.errors[path] ? say(form.errors[path]) : undefined);
</script>

<section class="setting" class:edited class:invalid={!!error} data-setting={def.key} aria-labelledby="{id}-label">
  <div class="head">
    {#if grouped}
      <h3 class="label" id="{id}-label">{localized(def.label)}</h3>
    {:else}
      <label class="label" id="{id}-label" for={id}>{localized(def.label)}</label>
    {/if}
    <span class="source" data-testid="setting-source" data-source={source}>{t(`settings.source.${source}`)}</span>
    {#if edited}<span class="pending" data-testid="setting-edited">{t('settings.unsaved')}</span>{/if}
    {#if locked_reason}<span class="lock muted">🔒 {locked_reason}</span>{/if}
  </div>
  {#if help}<p class="help muted" id="{id}-help">{help}</p>{/if}
  <div class="control">
    <Control {def} {value} set={(v: unknown) => form.set(def.key, v)} {readonly} {id} {describedby} invalid={!!error} {error_text} {assets} />
  </div>
  {#if error}<small class="error" id="{id}-err" role="alert">{error}</small>{/if}
  {#if !readonly && (edited || form.set_here(def.key))}
    <div class="actions">
      {#if form.set_here(def.key)}
        <button type="button" class="link" data-testid="use-above" onclick={() => form.use_above(def.key)}>{above_label}</button>
      {/if}
      {#if edited}
        <button type="button" class="link" data-testid="revert" onclick={() => form.revert(def.key)}>{t('settings.revert')}</button>
      {/if}
    </div>
  {/if}
</section>

<style>
  .setting {
    padding-block: 0.8rem;
    border-block-end: 1px solid var(--border);
  }
  .setting.edited {
    border-inline-start: 3px solid var(--primary);
    padding-inline-start: 0.6rem;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.5rem;
  }
  .label {
    font-weight: 600;
    font-size: 1rem;
    margin: 0;
  }
  .source,
  .pending {
    font-size: 0.8rem;
    border-radius: 999px;
    padding-block: 0.05rem;
    padding-inline: 0.5rem;
    background: var(--surface-2);
    border: 1px solid var(--border);
  }
  .source[data-source='default'] {
    color: var(--text-muted);
  }
  .pending {
    border-color: var(--primary);
    color: var(--primary);
  }
  .lock {
    font-size: 0.85rem;
  }
  .help {
    margin-block: 0.2rem 0.4rem;
  }
  .control {
    margin-block-start: 0.3rem;
  }
  .error {
    display: block;
    color: var(--danger);
    margin-block-start: 0.25rem;
  }
  .actions {
    display: flex;
    gap: 1rem;
    margin-block-start: 0.35rem;
  }
  .link {
    border: 0;
    background: none;
    padding: 0;
    color: var(--primary);
    cursor: pointer;
    text-decoration: underline;
  }
</style>
