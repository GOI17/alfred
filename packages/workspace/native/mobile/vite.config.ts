import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { livePreviewAPI, livePreviewURL } from './src/live-preview'

const workspace = fileURLToPath(new URL('../../', import.meta.url))
export default defineConfig({
  base: './',
  resolve: { dedupe: ['react', 'react-dom'] },
  plugins: [
    react(),
    process.env.VITE_ALFRED_IPHONE_LIVE_PREVIEW === '1' && {
      name: 'alfred-iphone-live-preview',
      transformIndexHtml: (html: string) => html.replace("connect-src 'self' https://api.openai.com;", `connect-src 'self' https://api.openai.com ${livePreviewAPI} ${livePreviewURL};`),
    },
  ],
  worker: { format: 'es' },
  server: { fs: { allow: [workspace] } },
})
