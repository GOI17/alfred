import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: 'tests', testMatch: '**/*.spec.ts',
  use: { ...devices['Pixel 7'], baseURL: 'http://127.0.0.1:4179' },
  webServer: { command: 'npm run build && npm exec -- vite preview --host 127.0.0.1 --port 4179 --strictPort', url: 'http://127.0.0.1:4179' },
})
