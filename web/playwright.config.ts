// End-to-end tests (M8). They run against a production build served on its own port, each test
// in a fresh browser context with empty storage: never against the dev server's database.
// WebKit is the closest stand-in for iPhone Safari; "chrome" reuses the installed Google Chrome.
import { defineConfig, devices } from '@playwright/test'

const PORT = 5299

export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}/`,
    viewport: { width: 390, height: 844 },
    acceptDownloads: true,
    trace: 'retain-on-failure',
    serviceWorkers: 'block',
  },
  projects: [
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport: { width: 390, height: 844 } } },
    { name: 'chrome', use: { ...devices['Desktop Chrome'], channel: 'chrome', viewport: { width: 390, height: 844 } } },
  ],
  webServer: {
    command: `npm run build && npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: process.env.E2E_REUSE === '1',
    timeout: 180_000,
  },
})
