import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { Project } from '../shared/contracts.js'
import { listWorktrees } from './git.js'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { isLoopbackHost } from '../shared/loopback-host.js'
import { isLoopback } from './local-access.js'
import { CodexHistory, codexCursor, codexThreadId } from './codex-history.js'
import type { HarnessEnvironment } from './harness-discovery.js'

const scopeQuery = z.object({ projectId: z.uuid(), workspacePath: z.string().min(1).max(4096) })

async function workspaceScope(projects: readonly Project[], scope: z.infer<typeof scopeQuery>, signal: AbortSignal) {
  const unavailable = () => Object.assign(new Error('Codex history workspace was not found.'), { statusCode: 404 })
  if (!projects.some(project => project.id === scope.projectId) || !isAbsolute(scope.workspacePath)) throw unavailable()
  const roots = projects.map(project => ({ projectId: project.id, path: resolve(project.path), linked: false }))
  const repositories = projects.filter(project => project.kind === 'git').values()
  // Use only registered projects; neither a requested path nor a Codex cwd becomes a command's cwd.
  await Promise.all(Array.from({ length: Math.min(projects.length, 6) }, async () => {
    for (const project of repositories) {
      signal.throwIfAborted()
      const trees = await listWorktrees(project).catch(() => [])
      for (const tree of trees) if (tree.path && resolve(tree.path) !== resolve(project.path)) {
        roots.push({ projectId: project.id, path: resolve(tree.path), linked: true })
      }
    }
  }))
  signal.throwIfAborted()
  roots.sort((a, b) => b.path.length - a.path.length || Number(a.linked) - Number(b.linked) || a.projectId.localeCompare(b.projectId))
  const path = resolve(scope.workspacePath)
  if (!roots.some(root => root.projectId === scope.projectId && root.path === path)) throw unavailable()
  return (cwd: string) => {
    if (!isAbsolute(cwd)) return false
    const match = roots.find(root => {
      const child = relative(root.path, cwd)
      return child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child)
    })
    return match?.projectId === scope.projectId && match.path === path
  }
}

export function codexHistoryRoutes(app: FastifyInstance, directory: string, projects: () => readonly Project[], environment?: HarnessEnvironment) {
  const history = new CodexHistory(environment)
  const marker = join(directory, 'codex-history-enabled')
  let enabled = existsSync(marker)
  const active = new Set<AbortController>()
  const abort = () => { for (const controller of active) controller.abort() }
  const local = async (request: FastifyRequest, reply: FastifyReply) => {
    // A tunnel can connect from loopback but still carries its public Host or forwarding headers.
    if (!isLoopback(request.socket.remoteAddress || '') || !isLoopbackHost(request.hostname) || !request.headers.host ||
        ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'cf-connecting-ip'].some(name => name in request.headers)) {
      return reply.code(403).send({ error: 'Codex history is only available from the local Alfred address.' })
    }
  }
  const allowed = async (_request: FastifyRequest, reply: FastifyReply) => {
    if (!enabled) return reply.code(403).send({ error: 'Enable Codex history in Settings before accessing sessions.' })
  }
  async function run<T>(reply: FastifyReply, load: (signal: AbortSignal) => Promise<T>) {
    const controller = new AbortController()
    const closed = () => controller.abort()
    reply.raw.once('close', closed)
    active.add(controller)
    try {
      const result = await load(controller.signal)
      controller.signal.throwIfAborted()
      return result
    } finally {
      reply.raw.removeListener('close', closed)
      active.delete(controller)
    }
  }
  const path = '/api/codex-history'
  app.addHook('preClose', async () => { abort() })
  app.get(path, { onRequest: local }, async () => ({ enabled }))
  app.put(path, { onRequest: local }, async (request) => {
    const next = z.strictObject({ enabled: z.boolean() }).parse(request.body).enabled
    if (next !== enabled) {
      try {
        if (next) writeFileSync(marker, '', { flag: 'wx', mode: 0o600 })
        else rmSync(marker, { force: true })
      } catch { throw new Error('Could not save the Codex history setting.') }
      enabled = next
      if (!enabled) abort()
    }
    return { enabled }
  })
  app.get(`${path}/threads`, { onRequest: [local, allowed] }, async (request, reply) => {
    const { cursor, archived, ...scope } = scopeQuery.extend({ cursor: codexCursor.optional(), archived: z.enum(['true', 'false']).optional() }).parse(request.query)
    return run(reply, async signal => history.list(archived === 'true', cursor, signal, await workspaceScope(projects(), scope, signal)))
  })
  app.get(`${path}/threads/:id`, { onRequest: [local, allowed] }, async (request, reply) => {
    const { id } = z.object({ id: codexThreadId }).parse(request.params)
    const { cursor, ...scope } = scopeQuery.extend({ cursor: codexCursor.optional() }).parse(request.query)
    return run(reply, async signal => history.read(id, cursor, signal, await workspaceScope(projects(), scope, signal)))
  })
}
