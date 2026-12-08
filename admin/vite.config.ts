import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [sveltekit()],
  server: {
    // The API is at the root of the server, the dashboard at /admin/ (contracts/README.md §7):
    // everything outside /admin goes to the mock, as nginx sends it to the Go API.
    proxy: {
      '^/(?!admin(?:/|$))': {
        target: 'http://localhost:8080',
        // When the server cuts a stream (GET /events), cut the browser's too, as nginx does;
        // otherwise the page would wait on a dead stream.
        configure: (proxy) =>
          proxy.on('proxyRes', (proxyRes, _req, res) => {
            proxyRes.on('close', () => {
              if (!res.writableEnded) res.destroy();
            });
          }),
      },
    },
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    // Tests that need a DOM declare `// @vitest-environment jsdom` at the top.
  },
});
