import { spawn, type ChildProcess } from 'node:child_process'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { ManagedRemote, ManagedTunnel } from './managed-remote.js'

export const isPilotLocalHost = (host?: string) => /^(localhost|127\.0\.0\.1):4310$/.test(host ?? '')

export interface TunnelConfig { origin: string; name: string; configPath: string }
export function tunnelConfig(env: NodeJS.ProcessEnv): TunnelConfig | undefined {
  const origin = env.ALFRED_PUBLIC_ORIGIN
  const name = env.ALFRED_CLOUDFLARE_TUNNEL
  const configPath = env.ALFRED_CLOUDFLARE_CONFIG
  if (!origin && !name && !configPath) return undefined
  if (!origin || !name || !configPath) throw new Error('Configure ALFRED_PUBLIC_ORIGIN, ALFRED_CLOUDFLARE_TUNNEL, and ALFRED_CLOUDFLARE_CONFIG.')
  const url = new URL(origin)
  if (url.protocol !== 'https:' || url.origin !== origin || url.username || url.password)
    throw new Error('ALFRED_PUBLIC_ORIGIN must be an HTTPS origin without a path or credentials.')
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,199}$/.test(name)) throw new Error('Invalid tunnel name.')
  return { origin, name, configPath }
}

export class CloudflareTunnel {
  private child?: ChildProcess
  private stopping?: Promise<void>
  private state: 'disabled' | 'stopped' | 'connecting' | 'connected' | 'stopping' | 'error'
  private error?: string
  constructor(private config?: TunnelConfig, private launch: typeof spawn = spawn) {
    this.state = config ? 'stopped' : 'disabled'
  }
  private managed?: ManagedTunnel
  setManaged(config: ManagedTunnel) { this.managed = config }
  status() { return { state: this.state, url: this.config?.origin ?? this.managed?.origin, error: this.error } }
  start() {
    const { config, managed } = this
    if (!config && !managed) throw new Error('Configure the Cloudflare tunnel on the server before connecting it.')
    if (this.stopping) throw new Error('Wait for disconnection to finish.')
    if (this.child) return this.status()
    this.error = undefined
    this.state = 'connecting'
    const args = config ? ['tunnel', '--config', config.configPath, '--no-autoupdate', 'run', config.name]
      : ['tunnel', '--config', managed!.configPath, '--no-autoupdate', 'run', '--token-file', managed!.tokenFile]
    const child = this.launch(config ? 'cloudflared' : managed!.executable, args, {
      stdio: ['ignore', 'ignore', 'pipe'], shell: false,
      ...(!config ? { env: { PATH: '/usr/bin:/bin' } } : {}),
    })
    this.child = child
    let tail = ''
    const timer = setTimeout(() => {
      if (this.child !== child || this.state !== 'connecting') return
      this.error = config ? 'The tunnel did not confirm connection within 30 seconds. Disconnect and check its local configuration.'
        : 'The remote connection timed out. Check your network and try again.'
      this.state = 'error'
    }, 30_000)
    timer.unref()
    child.stderr?.on('data', (chunk: Buffer) => {
      // Never publish cloudflared logs: they may contain sensitive configuration.
      tail = (tail + chunk.toString()).slice(-8192)
      if (this.child === child && this.state !== 'stopping' && /Registered tunnel connection/.test(tail)) {
        clearTimeout(timer)
        this.state = 'connected'
        this.error = undefined
        tail = ''
      }
    })
    child.once('error', () => {
      clearTimeout(timer)
      if (this.child !== child) return
      this.state = 'error'
      this.error = config ? 'Could not run cloudflared. Check its installation and local configuration.'
        : 'Could not start the remote connection. Try again.'
    })
    child.once('close', () => {
      clearTimeout(timer)
      if (this.child !== child) return
      this.child = undefined
      if (this.state === 'stopping') this.state = 'stopped'
      else {
        this.state = 'error'
        this.error ||= config ? 'The tunnel process ended. Check the local configuration before reconnecting.'
          : 'The remote connection ended unexpectedly. Try again.'
      }
    })
    return this.status()
  }
  async stop() {
    if (this.stopping) return this.stopping
    const child = this.child
    if (!child) { this.state = this.config || this.managed ? 'stopped' : 'disabled'; this.error = undefined; return }
    this.state = 'stopping'
    this.stopping = new Promise<void>((resolve) => {
      const timer = setTimeout(() => child.kill('SIGKILL'), 5000)
      timer.unref()
      child.once('close', () => { clearTimeout(timer); this.error = undefined; resolve() })
      child.kill('SIGTERM')
    })
    try { await this.stopping } finally { this.stopping = undefined }
  }
}

export function cloudflareRoutes(app: FastifyInstance, config?: TunnelConfig, managed?: Pick<ManagedRemote, 'prepare' | 'persisted'>, savedOrigin?: string, launch?: typeof spawn) {
  const tunnel = new CloudflareTunnel(config, launch)
  let pending: Promise<void> | undefined
  let closing = false
  const local = (headers: { host?: string; 'cf-connecting-ip'?: unknown }) =>
    isPilotLocalHost(headers.host) && !headers['cf-connecting-ip']
  const status = () => {
    const result = tunnel.status()
    if (!managed) return result
    return { ...result, state: pending ? 'connecting' : result.state === 'disabled' ? 'stopped' : result.state,
      url: result.url ?? savedOrigin, mode: 'managed', needsInvitation: !savedOrigin }
  }
  app.get('/api/connection/tunnel', async () => status())
  app.post('/api/connection/tunnel', async (request, reply) => {
    const { invitation } = z.object({ confirmed: z.literal(true), invitation: z.string().max(100).optional() }).parse(request.body)
    if (!managed) return tunnel.start()
    if (!local(request.headers))
      return reply.code(403).send({ error: 'Activate remote access from Workspace on this computer.' })
    if (pending || closing) return reply.code(409).send({ error: 'A remote access operation is already in progress.' })
    if (!['disabled', 'stopped', 'error'].includes(tunnel.status().state)) return status()
    pending = (async () => {
      try {
        const settings = await managed.prepare(invitation)
        savedOrigin = settings.origin
        if (!closing) {
          if (tunnel.status().state === 'error') await tunnel.stop()
          if (!closing) { tunnel.setManaged(settings); tunnel.start() }
        }
      } finally { savedOrigin ??= (await managed.persisted())?.origin }
    })()
    try { await pending } finally { pending = undefined }
    return status()
  })
  app.delete('/api/connection/tunnel', async (request, reply) => {
    if (managed && !local(request.headers))
      return reply.code(403).send({ error: 'Disconnect remote access from Workspace on this computer.' })
    if (pending) return reply.code(409).send({ error: 'Wait for activation to finish before disconnecting.' })
    await tunnel.stop()
    return status()
  })
  app.addHook('onClose', async () => {
    closing = true
    await pending?.catch(() => {})
    await tunnel.stop()
  })
  return () => managed && tunnel.status().state === 'connected' ? tunnel.status().url : config?.origin
}
