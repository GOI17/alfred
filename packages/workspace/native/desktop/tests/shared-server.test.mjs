import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { startDesktopDaemon } from '../../../scripts/cli.mjs'

async function availablePort() {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise(resolve => socket.close(resolve))
  return port
}

async function call(origin, path, { headers = {}, method = 'GET', body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(new URL(path, origin), {
      method, headers: { ...(body && { 'content-type': 'application/json' }), ...headers },
      signal: AbortSignal.timeout(5000),
    }, async res => {
      try {
        const chunks = []
        for await (const chunk of res) chunks.push(chunk)
        const text = Buffer.concat(chunks).toString()
        const data = res.headers['content-type']?.includes('application/json') ? JSON.parse(text) : text
        resolve({ status: res.statusCode, headers: res.headers, data })
      } catch (error) { reject(error) }
    })
    req.on('error', reject)
    req.end(body ? JSON.stringify(body) : undefined)
  })
}

function session(response) {
  assert.equal(response.status, 200)
  const [cookie] = response.headers['set-cookie']
  assert.match(cookie, /HttpOnly/i)
  return { cookie: cookie.split(';')[0], secure: /; secure/i.test(cookie) }
}

test('desktop and an authenticated phone open and edit the same chat on one loopback server', async () => {
  const home = await mkdtemp(join(tmpdir(), 'alfred-shared-chat-'))
  const port = await availablePort()
  const publicOrigin = 'https://alfred-fixture.invalid'
  const env = {
    HOME: home, USERPROFILE: home,
    ALFRED_WORKSPACE_HOST: '0.0.0.0', // The desktop launcher never honors a public bind.
    ALFRED_WORKSPACE_PORT: String(port),
    ALFRED_PUBLIC_ORIGIN: publicOrigin,
    ALFRED_CLOUDFLARE_TUNNEL: 'test-fixture',
    ALFRED_CLOUDFLARE_CONFIG: join(home, 'unused-config.yml'),
  }
  let daemon
  try {
    await assert.rejects(() => startDesktopDaemon({ ...env, ALFRED_WORKSPACE_PORT: '0' }, undefined, { dev: true }), /fixed port/)
    daemon = await startDesktopDaemon(env, undefined, { dev: true })
    assert.equal(daemon.origin, `http://127.0.0.1:${port}`)
    const localLogin = await call(daemon.origin, '/api/auth', { method: 'POST', body: { code: daemon.issueCode() } })
    const local = session(localLogin)
    const localCall = (path, options = {}) => call(daemon.origin, path, { ...options, headers: { cookie: local.cookie } })
    assert.deepEqual((await localCall('/api/connection/tunnel')).data, { state: 'stopped', url: publicOrigin })

    const projectPath = join(home, 'demo')
    await mkdir(projectPath)
    const project = await localCall('/api/projects', { method: 'POST', body: { path: projectPath } })
    assert.equal(project.status, 200)
    const create = await localCall('/api/conversations', {
      method: 'POST', body: { projectId: project.data.id, workspacePath: project.data.path },
    })
    assert.equal(create.status, 200)
    const { id } = create.data

    // Send the headers a same-origin HTTPS client would have through the local tunnel.
    const headers = { host: new URL(publicOrigin).host, origin: publicOrigin }
    assert.equal((await call(daemon.origin, '/', { headers })).status, 200)
    assert.equal((await call(daemon.origin, '/api/state', { headers })).status, 401)
    const pairing = await localCall('/api/connection/pairing', { method: 'POST' })
    assert.equal(pairing.status, 200)
    const url = new URL(pairing.data.url)
    assert.equal(url.origin, publicOrigin)
    const code = new URLSearchParams(url.hash.slice(1)).get('connectionCode')
    assert.ok(code)
    const login = { headers, method: 'POST', body: { code } }
    const phone = session(await call(daemon.origin, '/api/auth', login))
    assert.ok(phone.secure)
    assert.equal((await call(daemon.origin, '/api/auth', login)).status, 401)
    const phoneCall = (path, options = {}) => call(daemon.origin, path, { ...options, headers: { ...headers, cookie: phone.cookie } })
    assert.ok((await phoneCall('/api/state')).data.conversations.some(item => item.id === id))
    const update = await phoneCall(`/api/conversations/${id}`, { method: 'PATCH', body: { title: 'Editado en el teléfono' } })
    assert.equal(update.status, 200)
    assert.equal((await localCall('/api/state')).data.conversations.find(item => item.id === id)?.title, 'Editado en el teléfono')

    await daemon.close()
    daemon = await startDesktopDaemon(env, undefined, { dev: true })
    const reopened = await phoneCall('/api/state')
    assert.equal(reopened.status, 200)
    assert.equal(reopened.data.conversations.find(item => item.id === id)?.title, 'Editado en el teléfono')
  } finally {
    await daemon?.close()
    await rm(home, { recursive: true, force: true })
  }
})


test('macOS reuses a saved Workspace tunnel without exporting variables or publishing on startup', { skip: process.platform !== 'darwin' }, async () => {
  const home = await mkdtemp(join(tmpdir(), 'alfred-saved-tunnel-'))
  const port = await availablePort()
  const host = 'saved-workspace.invalid'
  const configDir = join(home, '.cloudflared')
  const bin = join(home, 'bin')
  const previousPath = process.env.PATH
  let daemon
  try {
    await mkdir(configDir, { mode: 0o700 })
    await writeFile(join(configDir, 'alfred-workspace.yml'), `tunnel: saved-fixture
credentials-file: unused-test-credentials.json
ingress:
  - hostname: ${host}
    service: http://127.0.0.1:${port}
  - service: http_status:404
`, { mode: 0o600 })
    await mkdir(bin)
    await writeFile(join(bin, 'cloudflared'), `#!/bin/sh
[ "$1" = tunnel ] && [ "$2" = --config ] && [ "$3" = ${JSON.stringify(join(configDir, 'alfred-workspace.yml'))} ] && [ "$5" = run ] && [ "$6" = saved-fixture ] || exit 2
exec ${JSON.stringify(process.execPath)} -e 'process.stderr.write("Registered tunnel connection\\n"); setInterval(() => {}, 1000)'
`, { mode: 0o700 })
    process.env.PATH = `${bin}:${previousPath}`
    daemon = await startDesktopDaemon({ HOME: home }, undefined, { dev: true })
    assert.equal(daemon.origin, `http://127.0.0.1:${port}`)
    const path = '/api/connection/tunnel'
    const remote = { host, origin: `https://${host}` }
    const local = session(await call(daemon.origin, '/api/auth', { method: 'POST', body: { code: daemon.issueCode() } }))
    const localCall = (path, options = {}) => call(daemon.origin, path, { ...options, headers: { cookie: local.cookie } })
    assert.deepEqual((await localCall(path)).data, { state: 'stopped', url: remote.origin })
    assert.equal((await call(daemon.origin, '/', { headers: remote })).status, 503)
    assert.notEqual((await localCall(path, { method: 'POST', body: { confirmed: false } })).status, 200)
    assert.equal((await localCall(path)).data.state, 'stopped')
    assert.equal((await localCall(path, { method: 'POST', body: { confirmed: true } })).data.state, 'connecting')
    let state
    for (let i = 0; i < 50; i++) {
      state = (await localCall(path)).data.state
      if (state === 'connected' || state === 'error') break
      await delay(100)
    }
    assert.equal(state, 'connected')
    assert.equal((await call(daemon.origin, '/', { headers: remote })).status, 200)
    assert.equal((await call(daemon.origin, '/api/state', { headers: remote })).status, 401)
    const pairing = await localCall('/api/connection/pairing', { method: 'POST' })
    const code = new URLSearchParams(new URL(pairing.data.url).hash.slice(1)).get('connectionCode')
    const phone = session(await call(daemon.origin, '/api/auth', { method: 'POST', headers: remote, body: { code } }))
    assert.ok(phone.secure)
    assert.equal((await call(daemon.origin, '/api/state', { headers: { ...remote, cookie: phone.cookie } })).status, 200)
    assert.equal((await localCall(path, { method: 'DELETE' })).data.state, 'stopped')
    assert.equal((await call(daemon.origin, '/api/state', { headers: { ...remote, cookie: phone.cookie } })).status, 503)
    await daemon.close()
    daemon = await startDesktopDaemon({ HOME: home }, undefined, { dev: true })
    assert.equal((await call(daemon.origin, '/', { headers: remote })).status, 503)
    await daemon.close()
    daemon = await startDesktopDaemon({ HOME: home, ALFRED_WORKSPACE_LOCAL_ONLY: '1' }, undefined, { dev: true })
    assert.notEqual(daemon.origin, `http://127.0.0.1:${port}`)
    const privateSession = session(await call(daemon.origin, '/api/auth', { method: 'POST', body: { code: daemon.issueCode() } }))
    assert.deepEqual((await call(daemon.origin, path, { headers: { cookie: privateSession.cookie } })).data, { state: 'disabled' })
  } finally {
    if (previousPath === undefined) delete process.env.PATH
    else process.env.PATH = previousPath
    await daemon?.close()
    await rm(home, { recursive: true, force: true })
  }
})
