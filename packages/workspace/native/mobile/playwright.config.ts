import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: 'tests', testMatch: '**/*.spec.ts',
  use: { baseURL: 'http://127.0.0.1:4179' },
  projects: [
    { name: 'android-chromium', use: { ...devices['Pixel 7'] } },
    { name: 'ios-webkit', use: { ...devices['iPhone 15'] } },
  ],
  webServer: { command: 'npm run build && npm exec -- vite preview --host 127.0.0.1 --port 4179 --strictPort', url: 'http://127.0.0.1:4179' },
})
