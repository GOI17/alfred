import { afterEach, expect, it } from 'vitest'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { createApp } from '../src/server/app.js'
import { gitFixture } from './fixtures.js'
import { answer, codexIds, literalMessage, mockCodex } from './codex-history-fixture.js'

const base = '/api/codex-history'
const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const action of cleanup.splice(0).reverse()) await action() })

async function fixture() {
  const files = await gitFixture()
  cleanup.push(() => rm(files.root, { recursive: true, force: true }))
  const worktree = join(files.root, 'linked worktree')
  await files.git('worktree', 'add', '-b', 'feature', worktree)
  const directory = join(files.root, 'data')
  const otherPath = join(files.root, 'other project')
  await mkdir(otherPath)
  const environment = await mockCodex(join(files.root, 'home'), join(worktree, 'nested'), otherPath)
  async function open() {
    const { app, service } = await createApp({ directory, token: 'codex-fixture-only', serve: false, harnessEnvironment: environment })
    cleanup.push(() => app.close())
    const login = await app.inject({ method: 'POST', url: '/api/auth', payload: { code: 'codex-fixture-only' } })
    expect(login.statusCode).toBe(200)
    const cookie = login.cookies.map(item => `${item.name}=${item.value}`).join('; ')
    const request = (url = base, options: { method?: 'GET' | 'PUT'; payload?: object; remoteAddress?: string; headers?: Record<string, string> } = {}) =>
      app.inject({ ...options, url, remoteAddress: options.remoteAddress ?? '127.0.0.1', headers: { cookie, host: 'localhost', ...options.headers } })
    return { app, service, request }
  }
  return { ...files, worktree, otherPath, open, ...await open() }
}

it('requires local authentication and opt-in, persists the setting, and blocks forwarding', async () => {
  const f = await fixture()
  expect((await f.app.inject({ url: base })).statusCode).toBe(401)
  expect((await f.request()).json()).toEqual({ enabled: false })
  expect((await f.request(`${base}/threads`)).statusCode).toBe(403)
  const enable = { method: 'PUT', payload: { enabled: true } } as const
  expect((await f.request(base, { ...enable, remoteAddress: '192.0.2.4' })).statusCode).toBe(403)
  expect((await f.request(base, { ...enable, headers: { host: 'alfred.example.invalid' } })).statusCode).toBe(403)
  expect((await f.request(base, { ...enable, headers: { 'x-forwarded-for': '192.0.2.4' } })).statusCode).toBe(403)
  expect((await f.request(base, { ...enable, headers: { 'sec-fetch-site': 'cross-site' } })).statusCode).toBe(403)
  expect((await f.request()).json()).toEqual({ enabled: false })
  expect((await f.request(base, enable)).json()).toEqual({ enabled: true })
  const restarted = await f.open()
  expect((await restarted.request()).json()).toEqual({ enabled: true })
  expect((await restarted.request(`${base}/threads/${codexIds.active}`, { headers: { forwarded: 'for=192.0.2.4' } })).statusCode).toBe(403)
  expect((await restarted.request(base, { method: 'PUT', payload: { enabled: false } })).json()).toEqual({ enabled: false })
  expect((await restarted.request(`${base}/threads/${codexIds.active}`)).statusCode).toBe(403)
})

it.skipIf(process.platform === 'win32')('isolates project roots and worktrees for listing and reading, including archived sessions', async () => {
  const f = await fixture()
  const project = await f.service.addProject(f.repository)
  const other = await f.service.addProject(f.otherPath)
  await f.request(base, { method: 'PUT', payload: { enabled: true } })
  const scope = (projectId: string, workspacePath: string) => new URLSearchParams({ projectId, workspacePath }).toString()
  const root = scope(project.id, project.path), linked = scope(project.id, f.worktree), otherRoot = scope(other.id, other.path)
  const list = await f.request(`${base}/threads?${linked}`)
  expect(list.statusCode, list.body).toBe(200)
  expect(list.headers['cache-control']).toBe('no-store')
  expect(list.json()).toEqual({ threads: [{ id: codexIds.active, title: 'Active session', updatedAt: 1740000000 }], nextCursor: 'next list+page' })
  expect((await f.request(`${base}/threads?${linked}&cursor=next%20list%2Bpage`)).json()).toEqual({ threads: [], nextCursor: null })
  expect((await f.request(`${base}/threads?${root}`)).json()).toEqual({ threads: [], nextCursor: null })
  expect((await f.request(`${base}/threads?${otherRoot}`)).json().threads).toEqual([{ id: codexIds.other, title: 'Other project session', updatedAt: 1740000000 }])
  expect((await f.request(`${base}/threads?${linked}&archived=true`)).json().threads[0]).toMatchObject({ id: codexIds.archived })
  expect((await f.request(`${base}/threads?${root}&archived=true`)).json()).toEqual({ threads: [], nextCursor: null })
  expect((await f.request(`${base}/threads`)).statusCode).toBe(400)
  expect((await f.request(`${base}/threads?${scope(other.id, f.worktree)}`)).statusCode).toBe(404)
  expect((await f.request(`${base}/threads?${scope(project.id, join(f.worktree, 'nested'))}`)).statusCode).toBe(404)
  for (const query of [root, otherRoot]) {
    const response = await f.request(`${base}/threads/${codexIds.active}?${query}`)
    expect(response.statusCode).toBe(404)
    expect(response.body).not.toContain(literalMessage)
  }
  expect((await f.request(`${base}/threads/${codexIds.unmatched}?${linked}`)).statusCode).toBe(404)
  expect((await f.request(`${base}/threads/${codexIds.archived}?${root}`)).statusCode).toBe(404)
  const read = await f.request(`${base}/threads/${codexIds.active}?${linked}`)
  expect(read.statusCode, read.body).toBe(200)
  expect(read.headers['cache-control']).toBe('no-store')
  expect(read.json()).toEqual({ messages: [{ role: 'user', text: literalMessage, truncated: false }], nextCursor: 'next items+page' })
  expect((await f.request(`${base}/threads/${codexIds.active}?${linked}&cursor=next%20items%2Bpage`)).json()).toEqual({ messages: [{ role: 'assistant', text: answer, truncated: false }], nextCursor: null })
  const legacy = (await f.request(`${base}/threads/${codexIds.archived}?${linked}`)).json()
  expect(legacy.messages).toHaveLength(100)
  expect(legacy.nextCursor).toBe('legacy:100')
  expect((await f.request(`${base}/threads/${codexIds.archived}?${linked}&cursor=legacy:100`)).json()).toEqual({ messages: [{ role: 'assistant', text: 'Legacy message 100', truncated: false }], nextCursor: null })
  expect((await f.request(`${base}/threads/invalid?${linked}`)).statusCode).toBe(400)
  expect((await f.request('/api/state')).body).not.toContain('Active session')
})
