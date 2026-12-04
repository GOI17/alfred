import { transcriptionRoutes } from './transcription.js'
import { StateStream } from './state-stream.js'
import type { SessionAdapterFactory } from './session-adapter.js'
import { notificationRoutes } from './notifications.js'
import { pwaRoutes } from './pwa.js'
import { copilotRoutes } from './copilot.js'
import { revealFileRoutes } from './reveal-file.js'
import { subagentRoutes } from './subagents.js'
import { harnessRoutes } from './harness-routes.js'
import { codexHistoryRoutes } from './codex-history-routes.js'
import { HarnessRegistry } from './harness-runtime.js'
import type { HarnessEnvironment } from './harness-discovery.js'
import { viewerDirectory, viewerFile } from './file-viewer.js'
import { externalFileRoutes } from './external-file-routes.js'
import Fastify from 'fastify'
import { ManagedRemote } from './managed-remote.js'
import { cloudflareRoutes, type TunnelConfig } from './cloudflare.js'
import websocket from '@fastify/websocket'
import staticFiles from '@fastify/static'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { workspaceClientRoot, workspacePackageRoot } from './package-paths.js'
import { networkInterfaces } from 'node:os'
import { z, ZodError } from 'zod'
import {
  apiProviderId,
  layoutSchema,
  panes,
  permissionModeSchema,
  providerId,
  type QueueResumeResult,
} from '../shared/contracts.js'
import { deliveryInbox, deliveryState } from '../shared/delegated-work.js'
import { attachmentsSchema } from '../shared/attachments.js'
import { authentication } from './auth.js'
import { WorkspaceService } from './service.js'
import { chatgptRoutes } from './chatgpt-routes.js'
import { projectSelection } from './project-selection.js'
import { reasoningHapticsRoutes } from './reasoning-haptics.js'
import { configureAgentAccess } from './agent-access.js'
import { activePullRequest, reviewDiff, reviewItems, submitReview } from './pull-request.js'
import * as git from './git.js'
import { gitActionRoutes } from './git-actions.js'
import type { LanguageModel } from 'ai'

export async function createApp(options: {
  directory: string
  token?: string
  persistSessions?: boolean
  tunnel?: TunnelConfig
  managedRemote?: boolean
  dev?: boolean
  tls?: { key: Buffer; cert: Buffer }
  model?: LanguageModel
  serve?: boolean
  pickFolder?: (signal: AbortSignal) => Promise<string | null>
  sessionAdapter?: SessionAdapterFactory
  harnessEnvironment?: HarnessEnvironment
}) {
  const service = await WorkspaceService.open(options.directory, options.model, options.sessionAdapter)
  const harnesses = new HarnessRegistry(options.harnessEnvironment)
  if (service.adapter.legacyBindings) service.adapter.legacyBindings.harnesses = harnesses
  const app = Fastify({
    logger: false,
    bodyLimit: 250_000,
    forceCloseConnections: true,
    ...(options.tls ? { https: options.tls } : {}),
  })
  await app.register(websocket, { options: { maxPayload: 250_000 } })
  const managed = !options.tunnel && options.managedRemote ? new ManagedRemote(options.directory) : undefined
  const savedOrigin = (await managed?.persisted())?.origin
  let getPublicOrigin = () => options.tunnel?.origin
  const auth = await authentication(app, options.token, () => getPublicOrigin(),
    options.persistSessions ? join(options.directory, 'browser-sessions.json') : undefined, Boolean(managed))
  transcriptionRoutes(app, () => {
    const provider = service.store.get().providers.find(item => item.id === 'openai')
    return provider ? service.vault.decrypt(provider.encryptedKey) : process.env.OPENAI_API_KEY
  })
  subagentRoutes(app, service)
  codexHistoryRoutes(app, options.directory, () => service.store.get().projects, options.harnessEnvironment)
  if (service.adapter.legacyBindings) harnessRoutes(app, service, harnesses)
  app.get('/api/runtime', async () => service.adapter.describe())
  await notificationRoutes(app, service)
  pwaRoutes(app)
  getPublicOrigin = cloudflareRoutes(app, options.tunnel, managed, savedOrigin)
  chatgptRoutes(app, service)
  copilotRoutes(app, service)
  gitActionRoutes(app, service)
  revealFileRoutes(app, service)
  projectSelection(app, service, options.pickFolder)
  reasoningHapticsRoutes(app)
  await configureAgentAccess(app, service, options.directory, harnesses)
  app.addHook('onReady', async () => { await service.adapter.legacyBindings?.recover() })
  app.setErrorHandler((error, _request, reply) => {
    const message =
      error instanceof ZodError
        ? 'Check the input: some fields are incomplete or invalid.'
        : error instanceof Error
          ? error.message
          : 'Could not complete the operation.'
    reply
      .code(
        error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number'
          ? error.statusCode
          : 400,
      )
      .send({ error: message })
  })
  const id = (params: unknown) => z.object({ id: z.string().uuid() }).parse(params).id
  externalFileRoutes(app, service, options.pickFolder)
  for (const kind of ['tree', 'content'] as const) {
    app.get(`/api/conversations/:id/viewer/${kind}`, async (request, reply) => {
      const { path } = z.object({ path: z.string().max(4096).default('.') }).parse(request.query)
      const chat = service.conversation(id(request.params))
      reply.header('Cache-Control', 'no-store')
      if (chat.workspaceGroupId) {
        const members = service.workspaceMembers(chat)
        if (kind === 'tree' && (path === '.' || path === '@projects' || path === '@projects/')) {
          return { entries: members.map(project => ({ name: project.name, directory: true, path: `@projects/${project.id}` })), truncated: false }
        }
        if (path.startsWith('@projects/')) {
          const [, projectId, ...parts] = path.split('/')
          const project = members.find(item => item.id === projectId)
          if (!project) throw new Error('Project is not part of the workspace.')
          const root = await git.verifyWorkspace(project, project.path)
          const scopedPath = parts.join('/') || '.'
          return kind === 'tree' ? viewerDirectory(root, scopedPath) : viewerFile(root, scopedPath)
        }
      }
      const root = await service.workspace(chat)
      return kind === 'tree' ? viewerDirectory(root, path) : viewerFile(root, path)
    })
  }
  app.get('/api/conversations/:id/directories', async (request) => {
    const { query } = z.object({ query: z.string().max(4096).default('') }).parse(request.query)
    return service.directorySuggestions(id(request.params), query)
  })
  app.get('/api/state', async () => service.state())
  app.get('/api/connection', async (request) => {
    const address = app.server.address()
    const shared =
      address !== null && typeof address !== 'string' && ['0.0.0.0', '::'].includes(address.address)
    const urls =
      shared && typeof address !== 'string' && address
        ? Object.values(networkInterfaces()).flatMap((items) =>
            (items || [])
              .filter((item) => item.family === 'IPv4' && !item.internal)
              .map((item) => `${request.protocol}://${item.address}:${address.port}`),
          )
        : []
    return { shared, urls }
  })
  const stateStream = new StateStream(() => service.streamState(), true)
  const invalidateStream = () => stateStream.invalidate()
  service.events.on('change', invalidateStream)
  app.addHook('onClose', async () => { service.events.off('change', invalidateStream) })
  app.get('/api/events', (request, reply) => {
    const incremental = (request.query as { incremental?: string }).incremental === '1'
    let revision: number | undefined
    reply.hijack()
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    })
    // Coalesce updates for slow clients instead of dropping their connection.
    let blocked = false
    let pending = false
    const send = () => {
      if (reply.raw.destroyed) return
      if (blocked) { pending = true; return }
      pending = false
      const frame = stateStream.frame(incremental ? revision : undefined)
      revision = frame.revision
      blocked = !reply.raw.write(frame.data)
    }
    const drained = () => {
      blocked = false
      if (pending) send()
    }
    reply.raw.on('drain', drained)
    service.events.on('change', send)
    const heartbeat = setInterval(() => {
      if (!blocked && !reply.raw.destroyed)
        blocked = !reply.raw.write(': heartbeat\n\n')
    }, 20_000)
    send()
    reply.raw.on('close', () => {
      clearInterval(heartbeat)
      service.events.off('change', send)
      reply.raw.off('drain', drained)
    })
  })
  app.post('/api/projects', async (request) => {
    const body = z.object({ path: z.string().min(1).max(4000) }).parse(request.body)
    return service.addProject(body.path)
  })
  app.delete('/api/projects/:id', async (request) => {
    await service.removeProject(id(request.params))
    return { ok: true }
  })
  app.get('/api/projects/:id/worktrees', async (request) =>
    git.listWorktrees(service.project(id(request.params))),
  )
  app.get('/api/projects/:id/pull-request', async (request) => {
    const project = service.project(id(request.params))
    const { path } = z.object({ path: z.string().min(1).max(4000) }).parse(request.query)
    const tree = project.kind === 'git' && (await git.listWorktrees(project)).find(item => item.path === path)
    return { pr: tree ? await activePullRequest(tree.path) : null }
  })
  async function reviewTarget(projectId: string, query: unknown) {
    const { path, url } = z.object({ path: z.string().min(1).max(4000), url: z.string().max(4000) }).parse(query)
    const project = service.project(projectId)
    const tree = project.kind === 'git' && (await git.listWorktrees(project)).find(item => item.path === path)
    const pr = tree && await activePullRequest(tree.path)
    if (!tree || !pr || pr.url !== url) throw new Error('The pull request is no longer available for this worktree.')
    return { cwd: tree.path, pr }
  }
  app.get('/api/projects/:id/review', async request => {
    const { cwd, pr } = await reviewTarget(id(request.params), request.query)
    const { section } = z.object({ section: z.enum(['files', 'commits', 'checks']).default('files') }).parse(request.query)
    return section === 'files' ? { diff: await reviewDiff(cwd, pr) } : { items: await reviewItems(cwd, pr, section) }
  })
  app.post('/api/projects/:id/review/ai', async request => {
    const { provider, language } = z.object({ provider: providerId, language: z.enum(['en', 'es']) }).parse(request.body)
    if (!service.chat.reviewPullRequest) throw new Error('This runtime does not support AI reviews.')
    const { cwd, pr } = await reviewTarget(id(request.params), request.query)
    return service.chat.reviewPullRequest(provider, await reviewDiff(cwd, pr), language)
  })
  app.post('/api/projects/:id/review', async request => {
    const { action, body } = z.object({ action: z.enum(['approve', 'comment', 'changes']), body: z.string().trim().max(10000) }).parse(request.body)
    const { cwd, pr } = await reviewTarget(id(request.params), request.query)
    await submitReview(cwd, pr, action, body)
    return { ok: true }
  })
  app.get('/api/projects/:id/worktrees/location', async (request) => ({
    path: git.defaultWorktreePath(service.project(id(request.params)), service.worktreeDirectory()),
  }))
  app.post('/api/projects/:id/worktrees', async (request) => {
    const { branch, path } = z.object({
      branch: z.string().min(1).max(150),
      path: z.string().min(1).max(4000).optional(),
    }).parse(request.body)
    return service.createTree(id(request.params), branch, path)
  })
  app.delete('/api/projects/:id/worktrees', async (request) => {
    const { path } = z.object({ path: z.string().min(1).max(4000) }).parse(request.body)
    await service.removeTree(id(request.params), path)
    return { ok: true }
  })
  const workspaceMembers = z.array(z.string().uuid())
  app.post('/api/conversations', async (request) => {
    const body = z.union([
      z.object({ workspaceGroupId: z.string().uuid(), projectIds: workspaceMembers.min(1), workingDirectory: z.object({ projectId: z.string().uuid(), path: z.string().min(1).max(4000) }).strict().optional() }).strict(),
      z.object({ projectId: z.string().uuid(), workspacePath: z.string().max(4000), workspaceGroupId: z.string().uuid().optional() }).strict(),
    ]).parse(request.body)
    return 'projectIds' in body
      ? service.addWorkspaceConversation(body.workspaceGroupId, body.projectIds, body.workingDirectory)
      : service.addConversation(body.projectId, body.workspacePath, body.workspaceGroupId)
  })
  app.put('/api/workspace-groups/:id/projects', async (request) => {
    const { projectIds, legacyOnly } = z.object({ projectIds: workspaceMembers, legacyOnly: z.boolean().optional() }).parse(request.body)
    await service.setWorkspaceProjects(id(request.params), projectIds, legacyOnly)
    return { ok: true }
  })
  app.delete('/api/conversations/:id', async (request) => {
    await service.removeConversation(id(request.params))
    return { ok: true }
  })
  app.patch('/api/conversations/:id', async (request) => {
    const body = z.object({ title: z.string().trim().min(1).max(100) }).parse(request.body)
    await service.store.update((db) => {
      const current = db.conversations.find((item) => item.id === id(request.params))
      if (!current) throw new Error('Conversation not found.')
      current.title = body.title
    })
    service.changed()
    return { ok: true }
  })
  app.put('/api/conversations/:id/permissions', async (request) => {
    const { mode, confirmed } = z
      .object({ mode: permissionModeSchema, confirmed: z.boolean().default(false) })
      .parse(request.body)
    if (mode === 'full-access' && !confirmed)
      throw new Error(
        'Confirm the risk of automatic writes before enabling Full access / YOLO.',
      )
    await service.chat.setPermission(id(request.params), mode)
    return { ok: true }
  })
  app.put('/api/conversations/:id/layout', async (request) => {
    await service.setLayout(id(request.params), layoutSchema.parse(request.body))
    return { ok: true }
  })
  app.post('/api/conversations/:id/messages', { bodyLimit: 6_000_000 }, async (request) => {
    const body = z
      .object({
        text: z.string().trim().max(32000),
        provider: providerId,
        attachments: attachmentsSchema.default([]),
        mode: z.enum(['queue', 'interrupt']).default('queue'),
      })
      .refine((body) => body.text.length > 0 || body.attachments.length > 0)
      .parse(request.body)
    const conversation = service.conversation(id(request.params))
    if (/^\/cd(?:\s|$)/.test(body.text)) {
      if (body.attachments.length) throw new Error('/cd does not accept attachments.')
      await service.changeDirectory(conversation.id, body.text.slice(3))
      return { ok: true }
    }
    await service.mutate(async () => {
      await service.workspace(service.conversation(conversation.id))
      await service.chat.start(conversation.id, body.text, body.provider, body.attachments, body.mode)
    })
    return { ok: true }
  })
  app.put('/api/conversations/:id/deliveries/:deliveryId/review', async request => {
    const { id, deliveryId } = z.object({ id: z.string().uuid(), deliveryId: z.string().uuid() }).parse(request.params)
    await service.store.updateConversation(id, current => {
      const delivery = current && deliveryState(current, deliveryId)
      if (!current || !delivery || deliveryInbox(current).adjustments.has(deliveryId)) throw new Error('This delivery is no longer awaiting review.')
      delivery.reviewedAt ??= new Date().toISOString()
    })
    service.changed()
    return { ok: true }
  })
  app.post('/api/conversations/:id/deliveries/:deliveryId/adjustments', async request => {
    const { id, deliveryId } = z.object({ id: z.string().uuid(), deliveryId: z.string().uuid() }).parse(request.params)
    const { text, provider } = z.object({ text: z.string().trim().min(1).max(4000), provider: providerId }).parse(request.body)
    await service.mutate(async () => {
      if (!service.chat.requestDeliveryChanges) throw new Error('This runtime does not support delivery adjustments.')
      await service.workspace(service.conversation(id))
      await service.chat.requestDeliveryChanges(id, deliveryId, text, provider)
    })
    return { ok: true }
  })
  app.post('/api/conversations/:id/queue/remove', async (request) => {
    const { messageId } = z.object({ messageId: z.string().uuid() }).parse(request.body)
    await service.chat.removeQueued(id(request.params), messageId)
    return { ok: true }
  })
  app.post('/api/conversations/:id/queue/resume', async (request): Promise<QueueResumeResult> => {
    const conversationId = id(request.params)
    return service.mutate(async () => {
      await service.workspace(service.conversation(conversationId))
      // Adapters returning void acknowledge the request, not execution.
      return await service.chat.resume(conversationId) ?? { ok: true, status: 'accepted' }
    })
  })
  app.post('/api/conversations/:id/queue/discard-recovery', async (request) => {
    const conversationId = id(request.params)
    const { attemptId } = z.object({ attemptId: z.string().uuid() }).parse(request.body)
    return service.mutate(async () => {
      service.conversation(conversationId)
      const discarded = await service.chat.discardRecovery?.(conversationId, attemptId)
      return { ok: discarded === true }
    })
  })
  app.post('/api/conversations/:id/title/regenerate', async (request) => {
    if (!service.chat.regenerateTitle) throw new Error('This runtime does not support title regeneration.')
    await service.chat.regenerateTitle(id(request.params))
    return { ok: true }
  })
  app.post('/api/conversations/:id/compact', async (request) => {
    const body = z.object({ provider: providerId, reduction: z.union([z.literal(30), z.literal(50), z.literal(70)]) }).parse(request.body)
    await service.chat.compact(id(request.params), body.provider, body.reduction)
    return { ok: true }
  })
  app.post('/api/conversations/:id/stop', async (request) => {
    await service.chat.stop(id(request.params))
    return { ok: true }
  })
  app.post('/api/conversations/:id/approval', async (request) => {
    const body = z
      .object({ approvalId: z.string().uuid(), accepted: z.boolean() })
      .parse(request.body)
    service.chat.decide(id(request.params), body.approvalId, body.accepted)
    return { ok: true }
  })
  app.put('/api/providers/:provider', async (request) => {
    const { provider } = z.object({ provider: apiProviderId }).parse(request.params)
    if (provider === 'copilot') throw new Error('Use GitHub authorization to connect Copilot.')
    const body = z
      .object({
        apiKey: z.string().trim().min(1).max(1000),
        model: z.string().trim().min(1).max(150),
      })
      .parse(request.body)
    await service.store.update((db) => {
      db.providers = [
        ...db.providers.filter((item) => item.id !== provider),
        { id: provider, model: body.model, encryptedKey: service.vault.encrypt(body.apiKey), catalogRevision: randomUUID() },
      ]
    })
    service.changed()
    return { ok: true }
  })
  app.delete('/api/providers/:provider', async (request) => {
    const { provider } = z.object({ provider: apiProviderId }).parse(request.params)
    await service.chat.stopProvider(provider)
    await service.store.update((db) => {
      db.providers = db.providers.filter((item) => item.id !== provider)
    })
    service.changed()
    return { ok: true }
  })
  app.get('/api/conversations/:id/git', async (request) => {
    const { skip } = z
      .object({ skip: z.coerce.number().int().min(0).max(100000).default(0) })
      .parse(request.query)
    return git.history(await service.workspace(service.conversation(id(request.params))), skip)
  })
  app.post('/api/conversations/:id/git/commit-message', async (request) => {
    const { language } = z.object({ language: z.enum(['en', 'es']) }).parse(request.body)
    const conversation = service.conversation(id(request.params))
    if (!service.chat.generateCommitMessage) throw new Error('This runtime does not support commit message generation.')
    const staged = await git.diff(await service.workspace(conversation), 'staged')
    return { message: await service.chat.generateCommitMessage(conversation.id, staged.stdout, language) }
  })
  app.get('/api/conversations/:id/git/overview', async request => {
    const conversation = service.conversation(id(request.params))
    if (conversation.workspaceGroupId || service.project(conversation.projectId).kind !== 'git')
      throw new Error('Select a Git workspace.')
    return git.overview(await service.workspace(conversation))
  })
  app.get('/api/conversations/:id/git/totals', async request => git.changeTotals(await service.workspace(service.conversation(id(request.params)))))
  app.get('/api/conversations/:id/diff', async (request) => {
    const { revision, path, context } = z.object({ context: z.literal('full').optional(), revision: z.string().max(64), path: z.string().min(1).max(4000).optional() }).parse(request.query)
    const result = await git.diff(
      await service.workspace(service.conversation(id(request.params))),
      revision,
      path,
      context === 'full',
    )
    return { text: result.stdout, truncated: result.truncated }
  })
  app.post('/api/conversations/:id/browser-tabs', async (request) => {
    const { url } = z.object({ url: z.string().trim().min(1).max(4000).optional() }).parse(request.body)
    return service.mutate(async () => service.openBrowserTab(id(request.params), url))
  })
  app.delete('/api/conversations/:id/browser-tabs/:tabId', async request => {
    const { id, tabId } = z.object({ id: z.string().uuid(), tabId: z.string().uuid() }).parse(request.params)
    await service.closeBrowserTab(id, tabId)
    return { ok: true }
  })
  for (const kind of ['terminal', 'browser'] as const) {
    app.get(`/api/conversations/:id/${kind}/:paneId`, { websocket: true }, (socket, request) => {
      socket.on('error', () => {})
      void (async () => {
        const { id: conversationId, paneId } = z
          .object({ id: z.string().uuid(), paneId: z.string().uuid() })
          .parse(request.params)
        const conversation = service.conversation(conversationId)
        const legacy = panes(conversation.layout).some((pane) => pane.id === paneId && pane.kind === kind)
        const tab = kind === 'browser' ? service.browserTab(conversationId, paneId) : undefined
        if (!legacy && !tab) throw new Error('Panel not found.')
        const cwd = await service.workspace(conversation)
        if (socket.readyState !== socket.OPEN) return
        if (kind === 'terminal') service.terminals.attach(paneId, cwd, socket)
        else {
          if (tab && service.browserTab(conversationId, paneId) !== tab) throw new Error('Browser tab not found.')
          await service.browsers.attach(paneId, socket, tab?.url)
        }
      })().catch((error) => {
        if (socket.readyState === socket.OPEN) {
          socket.send(
            JSON.stringify({
              type: 'error',
              message: error instanceof Error ? error.message : 'Could not open the panel.',
            }),
          )
          socket.close(1011)
        }
      })
    })
  }
  app.addHook('onClose', async () => service.close())
  if (options.serve !== false) {
    if (options.dev) {
      const { createServer } = await import('vite')
      const vite = await createServer({
        configFile: join(workspacePackageRoot, 'vite.config.ts'),
        configLoader: 'runner',
        root: join(workspacePackageRoot, 'src', 'renderer'),
        server: { middlewareMode: true, hmr: false },
        appType: 'spa',
      })
      app.setNotFoundHandler((request, reply) => {
        if (request.url.startsWith('/api/'))
          return reply.code(404).send({ error: 'Ruta no encontrada.' })
        reply.hijack()
        vite.middlewares(request.raw, reply.raw, () => {
          reply.raw.statusCode = 404
          reply.raw.end()
        })
      })
      app.addHook('onClose', () => vite.close())
    } else {
      await app.register(staticFiles, { root: workspaceClientRoot })
      app.setNotFoundHandler((request, reply) =>
        request.url.startsWith('/api/')
          ? reply.code(404).send({ error: 'Ruta no encontrada.' })
          : reply.sendFile('index.html'),
      )
    }
  }
  return { app, service, ...auth }
}
