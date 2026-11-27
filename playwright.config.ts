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
