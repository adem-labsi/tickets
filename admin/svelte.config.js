import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

/** @type {import('@sveltejs/kit').Config} */
export default {
  preprocess: vitePreprocess(),
  kit: {
    // Static SPA served by nginx at /admin/ (research R2): no Node at runtime.
    adapter: adapter({ fallback: 'index.html' }),
    paths: { base: '/admin' },
  },
};
