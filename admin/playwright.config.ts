import { defineConfig, devices } from '@playwright/test';

// One spec per user story, run against the Go API on :8080: start it first with
// `dev/go-api.sh up` (the mock server was removed).
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false, // one shared API and database, so tests run one at a time
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5173/admin/',
    locale: 'fr-FR',
    timezoneId: 'Europe/Paris', // not the branch timezone: times must follow the server
    trace: 'retain-on-failure',
    viewport: { width: 1280, height: 720 },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], locale: 'fr-FR', viewport: { width: 1280, height: 720 } } }],
  webServer: [
    {
      command: 'npm run dev -- --port 5173 --strictPort',
      url: 'http://localhost:5173/admin/',
      reuseExistingServer: !process.env.CI,
    },
  ],
});
