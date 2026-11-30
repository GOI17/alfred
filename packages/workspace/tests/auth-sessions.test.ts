import { afterEach, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash, createHmac } from 'node:crypto'
import { authentication } from '../src/server/auth.js'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const close of cleanup.splice(0).reverse()) await close()
})
async function setup() {
  const app = Fastify()
  cleanup.push(() => app.close())
  await authentication(app, 'synthetic-session-code')
  app.get('/api/protected', async () => ({ ok: true }))
  const login = async (cookie?: string) => {
    const response = await app.inject({
      method: 'POST', url: '/api/auth',
      headers: cookie ? { cookie } : {},
      payload: { code: 'synthetic-session-code' },
    })
    expect(response.statusCode).toBe(200)
    return response.cookies.map((item) => `${item.name}=${item.value}`).join('; ')
  }
  const status = async (cookie: string) =>
    (await app.inject({ url: '/api/protected', headers: { cookie } })).statusCode
  return { app, login, status }
}

it('revokes logout cookies without revoking another device', async () => {
  const { app, login, status } = await setup()
  const first = await login()
  const second = await login()
  expect(first).not.toBe(second)
  expect(await status(first)).toBe(200)
  expect((await app.inject({ method: 'DELETE', url: '/api/auth', headers: { cookie: first } })).statusCode).toBe(200)
  expect(await status(first)).toBe(401)
  expect(await status(second)).toBe(200)
})

it('enforces expiration on the server, even when a client replays the cookie', async () => {
  const { login, status } = await setup()
  const start = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start)
  const cookie = await login()
  expect(await status(cookie)).toBe(200)
  clock.mockReturnValue(start + 30 * 24 * 60 * 60 * 1000)
  expect(await status(cookie)).toBe(401)
})

it('rotates the current session on authentication', async () => {
  const { login, status } = await setup()
  const old = await login()
  const current = await login(old)
  expect(await status(old)).toBe(401)
  expect(await status(current)).toBe(200)
})

it('rejects legacy deterministic cookies and cookies from another server instance', async () => {
  const first = await setup()
  const cookie = await first.login()
  const second = await setup()
  expect(await second.status(cookie)).toBe(401)
  const legacy = createHmac('sha256', 'synthetic-session-code').update('alfred-session-v1').digest('hex')
  expect(await second.status(`alfred_session=${legacy}`)).toBe(401)
})

const local = 'http://localhost:4310'
const publicOrigin = 'https://workspace.example'
async function desktopSetup(file?: string) {
  const app = Fastify()
  cleanup.push(() => app.close())
  const { issueConnectionCode } = await authentication(app, undefined, publicOrigin, file)
  app.get('/api/protected', async () => ({ ok: true }))
  const login = (code: string, origin = local) => app.inject({
    method: 'POST', url: '/api/auth',
    headers: { host: new URL(origin).host, origin },
    payload: { code },
  })
  const status = async (cookie: string) =>
    (await app.inject({ url: '/api/protected', headers: { host: 'workspace.example', cookie } })).statusCode
  return { app, issueConnectionCode, login, status }
}

it('rotates unspent desktop codes, binds them to the intended origin and consumes them once', async () => {
  const { issueConnectionCode, login } = await desktopSetup()
  const old = issueConnectionCode(local)
  const current = issueConnectionCode(publicOrigin)
  expect(await login(old)).toHaveProperty('statusCode', 401)
  expect(await login(current)).toHaveProperty('statusCode', 401)
  const connected = await login(current, publicOrigin)
  expect(connected.statusCode).toBe(200)
  expect(connected.cookies[0]).toMatchObject({ httpOnly: true, secure: true })
  expect(await login(current, publicOrigin)).toHaveProperty('statusCode', 401)
})

it('expires a desktop code after two minutes', async () => {
  const { issueConnectionCode, login } = await desktopSetup()
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  const code = issueConnectionCode(local)
  clock.mockReturnValue(now + 120_000)
  expect(await login(code)).toHaveProperty('statusCode', 401)
})

it('persists only session hashes and expiry; restart preserves sessions and logout stays revoked', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'alfred-auth-'))
  cleanup.push(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'browser-sessions.json')
  const first = await desktopSetup(file)
  const code = first.issueConnectionCode(publicOrigin)
  const connected = await first.login(code, publicOrigin)
  expect(connected.statusCode).toBe(200)
  const { value } = connected.cookies[0]
  const cookie = `alfred_session=${value}`
  const pending = first.issueConnectionCode(publicOrigin)
  const stored = await readFile(file, 'utf8')
  expect(stored).not.toContain(value)
  expect(stored).not.toContain(code)
  expect(stored).not.toContain(pending)
  expect(JSON.parse(stored)).toEqual([[createHash('sha256').update(value).digest('hex'), expect.any(Number)]])
  if (process.platform !== 'win32') expect((await stat(file)).mode & 0o777).toBe(0o600)
  await first.app.close()

  const restarted = await desktopSetup(file)
  expect(await restarted.status(cookie)).toBe(200)
  expect(await restarted.login(pending, publicOrigin)).toHaveProperty('statusCode', 401)
  expect(await restarted.app.inject({ method: 'DELETE', url: '/api/auth', headers: { cookie, host: 'workspace.example' } }))
    .toHaveProperty('statusCode', 200)
  await restarted.app.close()
  const afterLogout = await desktopSetup(file)
  expect(await afterLogout.status(cookie)).toBe(401)
})
