// ZP-1158: the storefront smoke test. A production build (`npm run build` first) served by `next start`, browsed on a
// phone and on desktop. CI runs it after the build (.github/workflows/checks.yml); the catalogue comes from
// `npm run smoke:fixture`. PLAYWRIGHT_CHROMIUM_PATH points at a Chromium already on the machine, when there is one.
import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.SMOKE_PORT ?? 3200);
const launchOptions = process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {};

export default defineConfig({
  testDir: './tests/smoke',
  timeout: 60 * 1000,
  outputDir: 'test-results/smoke',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'off',
    screenshot: 'only-on-failure',
    launchOptions,
  },
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'], launchOptions } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, launchOptions } },
  ],
  webServer: {
    command: `npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    stdout: 'ignore',
    stderr: 'pipe',
    timeout: 120 * 1000,
  },
});
