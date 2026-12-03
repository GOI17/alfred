'use strict'

const assert = require('node:assert/strict')
const { _electron: electron } = require('playwright')
const { mkdtemp, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { dirname, join, resolve } = require('node:path')
const { privateOrigin } = require('../local-origin.cjs')

async function run(executablePath) {
  const home = await mkdtemp(join(tmpdir(), 'alfred-window-smoke-'))
  const allowed = /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|LD_LIBRARY_PATH|DISPLAY|XAUTHORITY|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS|LANG|LC_ALL)$/i
  let app
  try {
    app = await electron.launch({ executablePath, cwd: dirname(executablePath), timeout: 40_000,
      args: [`--user-data-dir=${join(home, 'electron')}`],
      env: { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.test(key))),
        HOME: home, USERPROFILE: home, ALFRED_WORKSPACE_DATA_DIR: join(home, 'workspace') } })
    const window = await app.firstWindow({ timeout: 20_000 })
    await window.locator('.workspace-breadcrumb').waitFor({ state: 'visible', timeout: 20_000 })
    privateOrigin(new URL(window.url()).origin)
    assert.match(await window.locator('.workspace-breadcrumb').innerText(), /Welcome to Alfred|Bienvenido a Alfred/)
    const session = await window.evaluate(async () => ({ status: (await fetch('/api/state')).status, node: typeof globalThis.require }))
    assert.deepEqual(session, { status: 200, node: 'undefined' })
    console.log('Packaged Alfred window rendered, authenticated locally and did not expose Node to the renderer.')
  } finally {
    try { await app?.close() } finally { await rm(home, { recursive: true, force: true }) }
  }
}

if (!process.argv[2]) throw new Error('Pass the path to the packaged Alfred Workspace executable.')
run(resolve(process.argv[2])).catch(error => { console.error(error); process.exitCode = 1 })
