import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const workspace = fileURLToPath(new URL('../../', import.meta.url))
export default defineConfig({
  base: './',
  resolve: { dedupe: ['react', 'react-dom'] },
  plugins: [react()],
  worker: { format: 'es' },
  server: { fs: { allow: [workspace] } },
})
