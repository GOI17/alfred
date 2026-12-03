import { defineConfig, devices } from '@playwright/test'
import { fileURLToPath } from 'node:url'

const url = `http://127.0.0.1:${process.env.ALFRED_CHAT_LAB_PORT ?? '4312'}`

export default defineConfig({
  globalSetup: './tests/chat-setup.ts',
  testDir: './tests',
  testMatch: [
    'chat-lab.spec.ts',
    'workspace-browser.spec.ts',
    'react-grab.spec.ts',
    'ui-spaces.spec.ts',
    'notification-preferences.spec.ts',
    'worktree-dialog.spec.ts',
    'git-live.spec.ts',
    'delegated-work.spec.ts',
    'device-connection.spec.ts',
    'harnesses.spec.ts',
    'codex-history.spec.ts',
  ],
  workers: 1,
  timeout: 30_000,
  outputDir: 'test-results/chat-lab',
  reporter: [['list'], ['html', { outputFolder: 'playwright-report/chat-lab', open: 'never' }]],
  use: {
    baseURL: url,
    storageState: fileURLToPath(new URL('./.cache/chat-auth.json', import.meta.url)),
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
    { name: 'iphone', testMatch: 'device-connection.spec.ts', use: { ...devices['iPhone 13'] } },
  ],
  webServer: {
    command: 'node --import tsx tests/chat-lab-server.ts',
    url,
    reuseExistingServer: false,
    env: { ORCA_BACKGROUND_LAUNCH: '1' },
  },
})
