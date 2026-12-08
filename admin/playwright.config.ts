import { defineConfig, devices } from '@playwright/test';

// One spec per user story, run against contracts/mock-server (research R19).
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false, // one shared mock: tests reset it, so they run one at a time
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
      command: 'node ../contracts/mock-server/src/server.mjs --no-sim --quiet',
      url: 'http://localhost:8080/api/v1/health',
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'npm run dev -- --port 5173 --strictPort',
      url: 'http://localhost:5173/admin/',
      reuseExistingServer: !process.env.CI,
    },
  ],
});
