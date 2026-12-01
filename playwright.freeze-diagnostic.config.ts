import { defineConfig } from '@playwright/test';
const evidence = 'freeze-evidence/' + (process.env.CHROMAFORGE_TRACE_FREEZE === '1' ? 'traced' : 'untraced');
export default defineConfig({
  testDir: './e2e',
  testMatch: 'track-effects.spec.ts',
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
  },
  webServer: {
    command: 'node .freeze-package/CHROMAFORGE-1.18.1/scripts/play.mjs',
    url: 'http://127.0.0.1:4181',
    env: { PORT: '4181' },
    reuseExistingServer: false,
    timeout: 30000,
  },
});
