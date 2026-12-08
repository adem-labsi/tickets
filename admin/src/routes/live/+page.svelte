<script lang="ts">
  // Home page. The live view itself comes with US2.
  import { session } from '$lib/auth/session.svelte';
  import { localized, t } from '$lib/i18n/index.svelte';
</script>

<h1>{t('live.title')} · <bdi data-testid="branch-name">{localized(session.selectedBranch?.name)}</bdi></h1>
