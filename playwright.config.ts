import { defineConfig, devices } from '@playwright/test';

const PORT = 8790;
/** PW_CHANNEL=chrome or msedge uses an installed browser instead of Playwright's own Chromium. */
const channel = process.env.PW_CHANNEL;

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  workers: 5,
  timeout: 40_000,
  expect: { timeout: 8_000 },
  retries: 0,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${PORT}`, screenshot: 'only-on-failure', trace: 'off', contextOptions: { reducedMotion: 'reduce' }, ...(channel ? { channel } : {}) },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, ...(channel ? { channel } : {}) } },
    { name: 'phone', testMatch: /screens|order/, use: { ...devices['Pixel 7'], ...(channel ? { channel } : {}) } },
  ],
  // The production build, an in-memory database and a kitchen that delivers in 12 seconds.
  webServer: {
    command: 'node dist/server/src/index.js', url: `http://localhost:${PORT}/api/health`, timeout: 40_000, reuseExistingServer: false,
    env: { NODE_ENV: 'test', PORT: String(PORT), PGLITE_DIR: 'memory://', DATABASE_URL: '', LLM_PROVIDER: 'rules', LLM_FALLBACK_PROVIDER: 'none', RATE_LIMIT_ENABLED: 'false', ORDER_STAGE_SECONDS: '3,6,9,12' },
  },
});
