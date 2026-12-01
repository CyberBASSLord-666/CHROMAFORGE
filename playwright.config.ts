import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './e2e',
  timeout: 45000,
  workers: 1,
  fullyParallel: false,
  retries: 0,
  use: {
    baseURL: process.env.CHROMAFORGE_URL || 'http://127.0.0.1:4173',
    viewport: { width: 1440, height: 960 },
    headless: true,
    screenshot: 'only-on-failure',
    // Keep requests, console, actions and DOM evidence for the original failure.
    // Zero retries remain intentional; a later passing run must not erase it.
    trace: { mode: 'retain-on-failure', screenshots: false, snapshots: true, sources: true },
    launchOptions: { executablePath: process.env.CHROMAFORGE_BROWSER || undefined },
  },
  webServer: process.env.CHROMAFORGE_URL
    ? undefined
    : {
        command: 'node scripts/play.mjs',
        url: 'http://127.0.0.1:4173',
        reuseExistingServer: !process.env.CI,
      },
});
