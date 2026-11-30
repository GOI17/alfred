import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { spawn, type ChildProcess } from 'node:child_process'
import Fastify from 'fastify'
import { describe, expect, it, vi } from 'vitest'
import { authentication } from '../src/server/auth.js'
import { CloudflareTunnel, cloudflareRoutes, tunnelConfig } from '../src/server/cloudflare.js'

const config = { origin: 'https://alfredworkspace.alfredlabs.org', name: 'alfred-workspace', configPath: '/local/config.yml' }
describe('Cloudflare connection', () => {
  it('requires complete explicit configuration and HTTPS', () => {
    expect(tunnelConfig({})).toBeUndefined()
    expect(() => tunnelConfig({ ALFRED_PUBLIC_ORIGIN: config.origin })).toThrow()
    expect(() => tunnelConfig({ ALFRED_PUBLIC_ORIGIN: 'http://example.com', ALFRED_CLOUDFLARE_TUNNEL: config.name, ALFRED_CLOUDFLARE_CONFIG: config.configPath })).toThrow()
    expect(() => new CloudflareTunnel().start()).toThrow()
  })
  it('launches only once, observes readiness and terminates explicitly', async () => {
    const child = Object.assign(new EventEmitter(), { stderr: new PassThrough(), kill: vi.fn(() => { queueMicrotask(() => child.emit('close', 0)); return true }) })
    const launch = vi.fn(() => child as unknown as ChildProcess)
    const tunnel = new CloudflareTunnel(config, launch as unknown as typeof spawn)
    expect(tunnel.status().state).toBe('stopped')
    expect(launch).not.toHaveBeenCalled()
    expect(tunnel.start().state).toBe('connecting')
    tunnel.start()
    expect(launch).toHaveBeenCalledTimes(1)
    child.stderr.write('Registered tunnel connection')
    expect(tunnel.status().state).toBe('connected')
    await tunnel.stop()
    expect(child.kill).toHaveBeenCalledWith('SIGTERM')
    expect(tunnel.status().state).toBe('stopped')
  })
  it('protects routes and accepts only the configured public origin with secure cookies', async () => {
    const app = Fastify()
    await authentication(app, 'test-code', config.origin)
    cloudflareRoutes(app)
    try {
      expect((await app.inject({ url: '/api/connection/tunnel' })).statusCode).toBe(401)
      const login = await app.inject({ method: 'POST', url: '/api/auth', headers: { host: 'alfredworkspace.alfredlabs.org', origin: config.origin }, payload: { code: 'test-code' } })
      expect(login.statusCode).toBe(200)
      expect(login.headers['set-cookie']).toContain('Secure')
      const cookie = String(login.headers['set-cookie']).split(';')[0]
      const headers = { host: 'alfredworkspace.alfredlabs.org', origin: config.origin, cookie }
      expect((await app.inject({ url: '/api/connection/tunnel', headers })).json().state).toBe('disabled')
      expect((await app.inject({ url: '/api/connection/tunnel', headers: { ...headers, origin: 'https://attacker.example' } })).statusCode).toBe(403)
      expect((await app.inject({ method: 'POST', url: '/api/connection/tunnel', headers, payload: { confirmed: false } })).statusCode).not.toBe(200)
    } finally { await app.close() }
  })
})

it('keeps managed activation local, exposes only the assigned host, and pairs a phone once', async () => {
  const app = Fastify()
  const origin = 'https://workspace-pilot-1.alfredlabs.org'
  let publicOrigin: () => string | undefined = () => undefined
  const auth = await authentication(app, undefined, () => publicOrigin(), undefined, true)
  const child = Object.assign(new EventEmitter(), { stderr: new PassThrough(), kill: () => { queueMicrotask(() => child.emit('close', 0)); return true } })
  const launch = vi.fn(() => child as unknown as ChildProcess)
  const prepare = vi.fn(async () => ({ origin, executable: '/private/connector', configPath: '/private/config', tokenFile: '/private/token' }))
  const persisted = vi.fn(async () => undefined)
  publicOrigin = cloudflareRoutes(app, undefined, { prepare, persisted }, undefined, launch as unknown as typeof spawn)
  app.get('/api/state', async () => ({ ok: true }))
  const local = { host: 'localhost:4310', origin: 'http://localhost:4310' }
  const phone = { host: new URL(origin).host, origin, 'cf-connecting-ip': '192.0.2.1' }
  const link = '/api/connection/tunnel'
  const activate = { method: 'POST' as const, url: link, payload: { confirmed: true, invitation: 'pilot-invitation' } }
  const login = (headers: typeof local, code: string) => app.inject({ method: 'POST', url: '/api/auth', headers, payload: { code } })
  try {
    expect((await app.inject({ ...activate, headers: local })).statusCode).toBe(401)
    expect(prepare).not.toHaveBeenCalled()
    const localCode = auth.issueConnectionCode(local.origin)
    const session = await login(local, localCode)
    expect(session.statusCode).toBe(200)
    const desktop = { ...local, cookie: String(session.headers['set-cookie']).split(';')[0] }
    expect((await app.inject({ url: link, headers: desktop })).json()).toMatchObject({ state: 'stopped', mode: 'managed', needsInvitation: true })
    expect((await app.inject({ ...activate, headers: { ...desktop, 'cf-connecting-ip': '192.0.2.1' } })).statusCode).toBe(403)
    prepare.mockRejectedValueOnce(new Error('Unavailable'))
    expect((await app.inject({ ...activate, headers: desktop })).statusCode).toBe(500)
    expect((await app.inject({ url: '/api/state', headers: desktop })).statusCode).toBe(200)
    expect((await app.inject({ ...activate, headers: desktop })).json()).toMatchObject({ state: 'connecting', url: origin, needsInvitation: false })
    expect(launch).toHaveBeenCalledTimes(1)
    expect(launch.mock.calls[0]).toEqual(['/private/connector', ['tunnel', '--config', '/private/config', '--no-autoupdate', 'run', '--token-file', '/private/token'], expect.objectContaining({ shell: false })])
    child.stderr.write('Registered tunnel connection')
    expect(publicOrigin()).toBe(origin)
    expect((await app.inject({ url: '/api/state', headers: phone })).statusCode).toBe(401)
    expect((await app.inject({ url: '/api/state', headers: { host: 'other.alfredlabs.org', cookie: desktop.cookie } })).statusCode).toBe(403)
    expect((await app.inject({ ...activate, headers: { ...phone, cookie: desktop.cookie } })).statusCode).toBe(403)
    const pairing = await app.inject({ method: 'POST', url: '/api/connection/pairing', headers: desktop })
    const url = new URL(pairing.json().url)
    expect(url.origin).toBe(origin)
    const code = new URLSearchParams(url.hash.slice(1)).get('connectionCode')!
    expect((await login(local, code)).statusCode).toBe(401)
    const paired = await login(phone, code)
    expect(paired.statusCode).toBe(200)
    expect(paired.headers['set-cookie']).toContain('Secure')
    expect((await login(phone, code)).statusCode).toBe(401)
    const remote = { ...phone, cookie: String(paired.headers['set-cookie']).split(';')[0] }
    expect((await app.inject({ url: '/api/state', headers: remote })).statusCode).toBe(200)
    expect((await app.inject({ method: 'DELETE', url: link, headers: remote })).statusCode).toBe(403)
    expect((await app.inject({ method: 'DELETE', url: link, headers: desktop })).json()).toMatchObject({ state: 'stopped', url: origin, needsInvitation: false })
    expect((await app.inject({ url: '/api/state', headers: remote })).statusCode).toBe(403)
    expect((await app.inject({ url: '/api/state', headers: desktop })).statusCode).toBe(200)
  } finally { await app.close() }
})
