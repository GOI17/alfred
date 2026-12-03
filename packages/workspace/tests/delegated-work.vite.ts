import { fileURLToPath } from 'node:url'
import { defineConfig, mergeConfig, type Plugin } from 'vite'
import { approval, conversationId, details, head, history, installationPatch, projectId, state, workspacePatches, worktree } from './delegated-work-data'
import base from '../vite.config'

// This API serves only fixture data; no Workspace server, providers or Git operations.
function fixtureApi(): Plugin {
  const endpoint = `/api/conversations/${conversationId}`
  return { name: 'delegated-work-fixture', configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const path = url.pathname
      if (!path.startsWith('/api/')) return next()
      function json(data: unknown, status = 200) {
        res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        res.end(JSON.stringify(data))
      }
      if (req.method === 'GET') {
        if (path === '/api/events') {
          res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
          res.write(`id: 1\nevent: state\ndata: ${JSON.stringify(state)}\n\n`)
          return
        }
        if (path === '/api/state') return json(state)
        if (path === '/api/connection/tunnel') return json({ state: 'disabled' })
        if (path === `/api/projects/${projectId}/worktrees`) return json([worktree])
        if (path === `/api/projects/${projectId}/pull-request`) return json({ pr: null })
        if (path === `${endpoint}/git`) return json(history)
        if (path === `${endpoint}/git/totals`) return json({ added: 7, removed: 1 })
        if (path === `${endpoint}/git/details`) return json(details)
        if (path === `${endpoint}/diff`) {
          const file = url.searchParams.get('path')
          const revision = url.searchParams.get('revision')
          const text = revision === 'working' ? (file ? workspacePatches.get(file) ?? '' : Array.from(workspacePatches.values()).join('\n'))
            : revision === head && (!file || file === 'docs/instalacion.md') ? installationPatch : ''
          return json({ text, truncated: false })
        }
      }
      if (req.method === 'POST' && path === `${endpoint}/approval`) {
        let body = ''
        try {
          for await (const chunk of req) {
            body += chunk
            if (body.length > 1024) return json({ error: 'Solicitud demasiado grande.' }, 413)
          }
          const decision = JSON.parse(body)
          if (decision?.approvalId === approval.id && typeof decision.accepted === 'boolean') return json({ ok: true })
        } catch { /* Reject malformed requests. */ }
        return json({ error: 'La decisión no coincide con la propuesta ficticia.' }, 400)
      }
      return json({ error: 'Esta acción no está disponible en la vista previa.' }, 405)
    })
  } }
}

export default defineConfig(mergeConfig(base, {
  root: fileURLToPath(new URL('..', import.meta.url)),
  plugins: [fixtureApi()],
  server: { host: '127.0.0.1', port: 4328, strictPort: true },
}))
