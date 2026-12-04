import { timingSafeEqual, randomBytes, createHash, randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import type { FastifyInstance } from 'fastify'
import cookie from '@fastify/cookie'
import rateLimit from '@fastify/rate-limit'
import { z } from 'zod'
import { isPilotLocalHost } from './cloudflare.js'

function matches(left: string, right: string) {
  const a = Buffer.from(left),
    b = Buffer.from(right)
  return a.length === b.length && timingSafeEqual(a, b)
}
const lifetime = 60 * 60 * 24 * 30
const sessionKey = (value: string) => createHash('sha256').update(value).digest('hex')

const storedSessions = z.array(z.tuple([z.string().regex(/^[a-f0-9]{64}$/), z.number().int()])).max(1000)

function loadSessions(path?: string) {
  if (path) {
    try {
      return new Map(storedSessions.parse(JSON.parse(readFileSync(path, 'utf8')))
        .filter(([, expires]) => expires > Date.now()))
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
    }
  }
  return new Map<string, number>()
}

export async function authentication(app: FastifyInstance, token?: string, originSource?: string | (() => string | undefined), sessionFile?: string, managed = false) {
  if (token !== undefined && !token.trim()) throw new Error('A non-empty server access code is required.')
  await app.register(cookie)
  await app.register(rateLimit, { global: false })
  const currentOrigin = () => typeof originSource === 'function' ? originSource() : originSource
  let sessions = loadSessions(sessionFile)
  const pairingCodes = new Map<string, number>()
  let desktopCode: { hash: string; expiresAt: number; origin: string } | undefined
  const issueConnectionCode = (origin: string) => {
    const code = `alfred-${randomBytes(32).toString('base64url')}`
    desktopCode = { hash: sessionKey(code), expiresAt: Date.now() + 120_000, origin }
    return code
  }
  // Persist before publishing, so a failed write never acknowledges login or logout.
  function save(next: Map<string, number>) {
    if (sessionFile) {
      const temp = `${sessionFile}.${randomUUID()}.tmp`
      try {
        writeFileSync(temp, JSON.stringify([...next]), { mode: 0o600, flag: 'wx' })
        renameSync(temp, sessionFile)
      } catch {
        try { rmSync(temp, { force: true }) } catch { /* best effort */ }
        throw new Error('Could not save Workspace sessions.')
      }
    }
    sessions = next
  }
  app.addHook('onClose', async () => { sessions.clear(); pairingCodes.clear(); desktopCode = undefined })
  app.addHook('onRequest', async (request, reply) => {
    reply
      .header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'no-referrer')
      .header('X-Frame-Options', 'DENY')
    if (!request.url.startsWith('/api/')) return
    reply.header('Cache-Control', 'no-store')
    const publicOrigin = currentOrigin()
    const remote = publicOrigin && request.headers.host === new URL(publicOrigin).host
    if (managed && !remote && (!isPilotLocalHost(request.headers.host) || request.headers['cf-connecting-ip']))
      return reply.code(403).send({ error: 'Host not allowed.' })
    const origin = request.headers.origin
    const expected = remote ? publicOrigin : `${request.protocol}://${request.headers.host}`
    // Fetch Metadata also covers cross-site browser requests that omit Origin.
    if (request.headers['sec-fetch-site'] === 'cross-site' ||
        (origin && origin !== expected) || (request.headers.upgrade && !origin))
      return reply.code(403).send({ error: 'Origin not allowed.' })
    if (request.method === 'POST' && request.url.split('?')[0] === '/api/auth') return
    const value = request.cookies.alfred_session || ''
    const key = sessionKey(value)
    const expires = sessions.get(key)
    if (!expires || expires <= Date.now()) {
      sessions.delete(key)
      return reply.code(401).send({ error: 'Connect this device using the server code.' })
    }
  })
  // Authenticated devices can issue a short-lived, single-use pairing code.
  app.post('/api/connection/pairing', {
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const publicOrigin = currentOrigin()
    if (managed && !isPilotLocalHost(request.headers.host))
      return reply.code(403).send({ error: 'Generate a pairing code on your computer.' })
    if (!publicOrigin) return reply.code(409).send({ error: 'Public access is not configured.' })
    for (const [key, expires] of pairingCodes) if (expires <= Date.now()) pairingCodes.delete(key)
    if (pairingCodes.size >= 100) return reply.code(429).send({ error: 'Too many pending pairing codes.' })
    const code = randomBytes(32).toString('hex')
    const expiresAt = Date.now() + 5 * 60 * 1000
    pairingCodes.set(sessionKey(code), expiresAt)
    const url = new URL(publicOrigin)
    url.hash = new URLSearchParams({ connectionCode: code }).toString()
    return { url: url.toString(), expiresAt }
  })
  app.post(
    '/api/auth',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { code } = z.object({ code: z.string().max(200) }).parse(request.body)
      const pairingKey = sessionKey(code)
      const publicOrigin = currentOrigin()
      const pairingExpiry = pairingCodes.get(pairingKey)
      const remote = publicOrigin && request.headers.host === new URL(publicOrigin).host
      const paired = (!managed || remote) && pairingExpiry !== undefined && pairingExpiry > Date.now()
      const origin = remote ? publicOrigin : `${request.protocol}://${request.headers.host}`
      const desktop = desktopCode && desktopCode.expiresAt > Date.now() && desktopCode.origin === origin && matches(pairingKey, desktopCode.hash)
      if (!(token && (!managed || !remote) && matches(code, token)) && !paired && !desktop)
        return reply.code(401).send({ error: 'Incorrect or expired code.' })
      const next = new Map([...sessions].filter(([, expires]) => expires > Date.now()))
      const previous = request.cookies.alfred_session
      if (previous) next.delete(sessionKey(previous))
      // Bound storage without silently revoking other active devices.
      if (next.size >= 1000)
        return reply.code(429).send({ error: 'Too many active sessions. Sign out on another device.' })
      const session = randomBytes(32).toString('hex')
      next.set(sessionKey(session), Date.now() + lifetime * 1000)
      save(next)
      if (paired) pairingCodes.delete(pairingKey)
      if (desktop) desktopCode = undefined
      reply.setCookie('alfred_session', session, {
        httpOnly: true,
        sameSite: 'strict',
        secure: request.protocol === 'https' || Boolean(publicOrigin && request.headers.host === new URL(publicOrigin).host),
        path: '/',
        maxAge: lifetime,
      })
      return { ok: true }
    },
  )
  app.delete('/api/auth', async (request, reply) => {
    const next = new Map(sessions)
    next.delete(sessionKey(request.cookies.alfred_session || ''))
    save(next)
    reply.clearCookie('alfred_session', { path: '/' })
    return { ok: true }
  })
  return { issueConnectionCode }
}
