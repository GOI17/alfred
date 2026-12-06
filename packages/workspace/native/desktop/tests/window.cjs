'use strict'

const assert = require('node:assert/strict')
const { _electron: electron } = require('playwright')
const { randomUUID } = require('node:crypto')
const { mkdir, mkdtemp, realpath, rm, stat, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { dirname, join, resolve } = require('node:path')
const { privateOrigin } = require('../local-origin.cjs')

async function run(executablePath, dev) {
  // The daemon's Unix socket path is capped at 104 bytes on macOS.
  const tempRoot = process.platform === 'darwin' ? '/tmp' : tmpdir()
  const home = await mkdtemp(join(tempRoot, 'alfred-window-smoke-'))
  const allowed = /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|LD_LIBRARY_PATH|DISPLAY|XAUTHORITY|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS|LANG|LC_ALL)$/i
  const data = join(home, dev ? '.alfred-workspace-dev-macos' : 'workspace')
  const launch = () => electron.launch({ executablePath, cwd: dirname(executablePath), timeout: 40_000,
    args: [...(dev ? [resolve(__dirname, '..'), '--workspace-dev'] : []), `--user-data-dir=${join(home, 'electron')}`],
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.test(key))),
      HOME: home, USERPROFILE: home, ...(dev ? { npm_node_execpath: process.execPath } : { ALFRED_WORKSPACE_DATA_DIR: data }) } })
  let app
  try {
    const createdAt = new Date().toISOString()
    const projectDir = join(home, 'project')
    await mkdir(projectDir)
    const project = { id: randomUUID(), name: 'Smoke project', path: await realpath(projectDir), kind: 'folder', createdAt }
    const chat = (title, messages) => ({ id: randomUUID(), projectId: project.id, workspacePath: project.path,
      title, createdAt, layout: { type: 'pane', id: randomUUID(), kind: 'chat' }, messages })
    const reply = () => ({ id: randomUUID(), role: 'assistant', text: 'Finished the smoke test.', createdAt, notes: [] })
    const empty = chat('Empty smoke chat', [])
    const first = chat('Unread smoke result', [reply()])
    await mkdir(data)
    const saveFixture = () => writeFile(join(data, 'workspace.json'), JSON.stringify({ version: 1, projects: [project],
      conversations: [empty, first], providers: [] }))
    await saveFixture()
    app = await launch()
    const window = await app.firstWindow({ timeout: 20_000 })
    // The production renderer may open the web-push invitation on first launch.
    const notificationInvite = window.getByRole('dialog', { name: /Enable notifications|Activar notificaciones/ })
    await window.addLocatorHandler(notificationInvite, dialog =>
      dialog.getByRole('button', { name: /^(Not now|Ahora no)$/ }).click())
    await window.locator('.workspace-breadcrumb').waitFor({ state: 'visible', timeout: 20_000 })
    privateOrigin(new URL(window.url()).origin)
    const session = await window.evaluate(async () => ({ status: (await fetch('/api/state')).status, node: typeof globalThis.require }))
    assert.deepEqual(session, { status: 200, node: 'undefined' })
    if (dev) {
      assert.equal(await window.locator('script[src="/@vite/client"]').count(), 1)
      assert.ok((await stat(join(home, '.alfred-workspace-dev-macos'))).isDirectory())
      await assert.rejects(stat(join(home, '.alfred-workspace')), { code: 'ENOENT' })
      await window.reload()
      await window.locator('.workspace-breadcrumb').waitFor({ state: 'visible', timeout: 20_000 })
    }
    const badge = (page, count) => page.locator(`.workspace-agent-anchor[data-dock="true"] .workspace-agent-badge[aria-label$="${count} finished"]`)
    await badge(window, 1).waitFor({ timeout: 15_000 })
    await window.getByRole('button', { name: project.name, exact: true }).hover({ timeout: 15_000 })
    await window.getByRole('button', { name: 'Mark all as seen' }).click({ timeout: 10_000 })
    await badge(window, 0).waitFor({ timeout: 15_000 })
    await app.close()
    app = await launch()
    const reopened = await app.firstWindow({ timeout: 20_000 })
    await badge(reopened, 0).waitFor({ timeout: 15_000 })
    assert.ok(await reopened.evaluate(async id => (await (await fetch('/api/state')).json()).conversations.some(chat => chat.id === id), first.id))
    await app.close()
    app = undefined

    // The next assistant message in the same conversation must still register as unread.
    first.messages.push(reply())
    await saveFixture()
    app = await launch()
    const updated = await app.firstWindow({ timeout: 20_000 })
    await badge(updated, 1).waitFor({ timeout: 15_000 })
    console.log(`${dev ? 'Development' : 'Packaged'} Alfred window authenticated without exposing Node, remembered read results after restart and surfaced a new reply.`)
  } finally {
    try { await app?.close() } finally { await rm(home, { recursive: true, force: true }) }
  }
}

const target = process.argv[2]
if (!target) throw new Error('Pass --dev or the path to the packaged Alfred Workspace executable.')
const dev = target === '--dev'
run(dev ? require('electron') : resolve(target), dev).catch(error => { console.error(error); process.exitCode = 1 })
