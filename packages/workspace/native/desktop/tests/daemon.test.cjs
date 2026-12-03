const assert = require('node:assert/strict')
const test = require('node:test')
const { spawn, execFileSync } = require('node:child_process')
const { once } = require('node:events')
const { mkdtemp, mkdir, realpath, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { randomUUID } = require('node:crypto')
const { join } = require('node:path')
const { createRequire } = require('node:module')
const { stripVTControlCharacters } = require('node:util')
const { privateOrigin } = require('../local-origin.cjs')

const runtime = process.env.ALFRED_DESKTOP_TEST_RUNTIME || join(__dirname, '..', 'stage', 'runtime')
const executable = join(runtime, process.platform === 'win32' ? 'node.exe' : 'node')
const windows = process.platform === 'win32'

function boot(home) {
  const allowed = new Set(['PATH', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR', 'PATHEXT', 'LD_LIBRARY_PATH'])
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.has(key.toUpperCase())))
  const worker = spawn(executable, [join(runtime, 'runtime.mjs')], {
    env: { ...env, HOME: home, USERPROFILE: home, ALFRED_WORKSPACE_DATA_DIR: join(home, 'data'), ALFRED_WORKSPACE_HOST: '0.0.0.0' },
    cwd: home, stdio: ['ignore', 'ignore', 'inherit', 'ipc'], windowsHide: true,
  })
  return { worker, hello: once(worker, 'message', { signal: AbortSignal.timeout(25_000) }).then(([message]) => message) }
}

async function stop(worker) {
  if (worker.exitCode !== null || worker.signalCode !== null) return
  const closed = once(worker, 'close', { signal: AbortSignal.timeout(5000) })
  if (worker.connected) worker.send({ type: 'close' }, () => {})
  try { assert.equal((await closed)[0], 0) } catch (error) { worker.kill(); throw error }
}

async function connect(hello) {
  const ready = await hello
  assert.equal(ready.type, 'ready', ready.message)
  const origin = privateOrigin(ready.origin)
  assert.equal((await fetch(origin + '/api/state')).status, 401)
  const auth = () => fetch(origin + '/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: ready.code }) })
  const response = await auth()
  assert.equal(response.status, 200)
  const cookie = response.headers.get('set-cookie').split(';')[0]
  assert.match(cookie, /^alfred_session=[a-f0-9]{64}$/)
  assert.equal((await auth()).status, 401)
  return { origin, cookie, async api(path, body, method = body ? 'POST' : 'GET') {
    const res = await fetch(origin + path, { method, headers: { Cookie: cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(8000) })
    const data = await res.json()
    assert.ok(res.ok, `${path}: ${JSON.stringify(data)}`)
    return data
  } }
}

async function terminal(session, chat, paneId) {
  const { WebSocket } = createRequire(join(runtime, 'workspace', 'package.json'))('ws')
  const url = session.origin.replace('http:', 'ws:') + `/api/conversations/${chat.id}/terminal/${paneId}`
  const socket = new WebSocket(url, { origin: session.origin, headers: { Cookie: session.cookie } })
  const marker = 'ALFRED_DESKTOP_PTY_OK'
  let output = ''
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('The app terminal did not complete.')), 8000)
      const finish = callback => result => { clearTimeout(timeout); callback(result) }
      socket.on('error', finish(reject))
      socket.on('message', raw => {
        const event = JSON.parse(raw.toString())
        if (event.type === 'ready') socket.send(JSON.stringify({ type: 'input', data: windows ? `@echo ${marker}\rexit\r` : `printf '${marker}\\n'\nexit\n` }))
        if (event.type === 'output') output += event.data
        if (event.type === 'error') finish(reject)(new Error(event.message))
        if (event.type === 'exit') finish(resolve)(event.code)
      })
    }).then(code => assert.equal(code, 0))
    assert.match(stripVTControlCharacters(output), new RegExp(`(?:^|\\n)${marker}\\r?\\n`))
  } finally { socket.close() }
}

test('Desktop bundles a private daemon, picks a Git project and persists chats after a real PTY run', { timeout: 55_000 }, async t => {
  const home = await mkdtemp(join(tmpdir(), 'alfred-desktop-smoke-'))
  const children = []
  t.after(async () => { try { for (const child of children.reverse()) await stop(child) } finally { await rm(home, { recursive: true, force: true }) } })
  const projectDir = join(home, 'project')
  await mkdir(projectDir)
  execFileSync('git', ['init', '-q', projectDir], { stdio: 'ignore' })
  const first = boot(home)
  children.push(first.worker)
  const session = await connect(first.hello)
  const competing = boot(home)
  const denied = await competing.hello
  if (denied.type === 'ready') children.push(competing.worker)
  assert.equal(denied.type, 'failed', 'The CLI/Electron data directory has exactly one owner.')

  first.worker.on('message', message => {
    if (message.type === 'pick') first.worker.send({ type: 'folder', id: message.id, path: projectDir })
  })
  const { project } = await session.api('/api/projects/pick', {})
  assert.equal(project.path, await realpath(projectDir))
  const chat = await session.api('/api/conversations', { projectId: project.id, workspacePath: project.path })
  const paneId = randomUUID()
  await session.api(`/api/conversations/${chat.id}/layout`, { type: 'split', id: randomUUID(), direction: 'row', ratio: 0.5, children: [chat.layout, { type: 'pane', id: paneId, kind: 'terminal' }] }, 'PUT')
  await terminal(session, chat, paneId)
  assert.ok(await session.api(`/api/conversations/${chat.id}/git`))
  await stop(first.worker)
  const reopened = boot(home)
  children.push(reopened.worker)
  const state = await (await connect(reopened.hello)).api('/api/state')
  assert.ok(state.projects.some(item => item.id === project.id))
  assert.ok(state.conversations.some(item => item.id === chat.id))
})
