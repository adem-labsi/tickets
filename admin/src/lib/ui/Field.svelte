<script lang="ts" module>
  export interface field_attrs {
    id: string;
    'aria-describedby': string | undefined;
    'aria-invalid': 'true' | undefined;
    dir: 'auto' | 'rtl' | 'ltr';
  }
</script>

<script lang="ts">
  // Label, help and error around one input. The input gets `id`, `aria-describedby` and
  // `aria-invalid` from the snippet arguments. User text uses dir="auto" (research R6).
  import type { Snippet } from 'svelte';

  interface props {
    label: string;
    help?: string;
    error?: string;
    required?: boolean;
    id?: string;
    dir?: 'auto' | 'rtl' | 'ltr';
    children: Snippet<[field_attrs]>;
  }
  let { label, help, error, required = false, id: given_id, dir = 'auto', children }: props = $props();
  const auto = `f-${Math.random().toString(36).slice(2, 9)}`;
  const id = $derived(given_id ?? auto);
  const described_by = $derived([help ? `${id}-help` : '', error ? `${id}-err` : ''].filter(Boolean).join(' ') || undefined);
</script>

<div class="field" class:invalid={!!error}>
  <label for={id}>{label}{#if required}<span aria-hidden="true"> *</span>{/if}</label>
  {@render children({ id, 'aria-describedby': described_by, 'aria-invalid': error ? 'true' : undefined, dir })}
  {#if help}<small id="{id}-help" class="muted">{help}</small>{/if}
  {#if error}<small id="{id}-err" class="error" role="alert">{error}</small>{/if}
</div>

<style>
  .field {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    margin-block-end: 0.85rem;
  }
  label {
    font-weight: 600;
  }
  .error {
    color: var(--danger);
  }
</style>
