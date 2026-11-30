import { defineConfig, devices } from '@playwright/test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Keep the pairing cases separate from the main suite's login rate limit.
const baseURL = 'http://127.0.0.1:4313'
export default defineConfig({
  testDir: './tests',
  testMatch: 'desktop-pairing.spec.ts',
  workers: 1,
  projects: [{ name: 'desktop', use: { ...devices['Desktop Chrome'] } }],
  use: { baseURL },
  webServer: {
    command: 'node scripts/cli.mjs serve --port 4313',
    url: baseURL,
    reuseExistingServer: false,
    env: {
      ORCA_BACKGROUND_LAUNCH: '1',
      ALFRED_WORKSPACE_HOST: '127.0.0.1',
      ALFRED_WORKSPACE_DATA_DIR: join(tmpdir(), `alfred-pairing-e2e-${process.pid}`),
      ALFRED_WORKSPACE_ACCESS_TOKEN: 'alfred-e2e-only',
    },
  },
})
