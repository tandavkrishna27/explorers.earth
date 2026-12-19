import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.pw.ts',
  outputDir: '../../test-results/admin',
  reporter: 'line',
  workers: 2,
  timeout: 45_000,
  use: { browserName: 'chromium', headless: true, serviceWorkers: 'block' },
});
