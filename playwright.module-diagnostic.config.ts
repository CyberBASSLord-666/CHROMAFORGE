import { defineConfig } from '@playwright/test';
const evidence = 'module-evidence/repetition-' + (process.env.CHROMAFORGE_MODULE_REPETITION || '1');
export default defineConfig({
  testDir: './e2e',
  testMatch: ['aligned-stems.spec.ts', 'borrowed-daylight.spec.ts', 'cable-calibration.spec.ts'],
  timeout: 90000,
  workers: 1,
  fullyParallel: false,
  retries: 0,
  outputDir: evidence + '/results',
  reporter: [['line'], ['json', { outputFile: evidence + '/report.json' }]],
  use: {
    browserName: 'webkit',
    baseURL: 'http://127.0.0.1:4181',
    viewport: { width: 1440, height: 960 },
    headless: true,
    screenshot: 'only-on-failure',
    trace: { mode: 'on', screenshots: false, snapshots: true, sources: true },
  },
  webServer: {
    command: 'node .freeze-package/CHROMAFORGE-1.18.1/scripts/play.mjs',
    url: 'http://127.0.0.1:4181',
    env: { PORT: '4181' },
    reuseExistingServer: false,
    timeout: 30000,
  },
});
