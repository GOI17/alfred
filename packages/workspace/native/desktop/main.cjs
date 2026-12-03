'use strict'

const { app, BrowserWindow, dialog } = require('electron')
const { spawn } = require('node:child_process')
const { join } = require('node:path')
const { homedir } = require('node:os')
const { privateOrigin, allowedNavigation } = require('./local-origin.cjs')

let child, window, closing = false, canQuit = false, activePicker = false
const runtime = app.isPackaged ? join(process.resourcesPath, 'runtime') : join(__dirname, 'stage', 'runtime')
const exe = join(runtime, process.platform === 'win32' ? 'node.exe' : 'node')

async function selectFolder(message, worker) {
  if (!worker.connected) return
  let path = null
  if (window && !window.isDestroyed() && !closing && !activePicker) {
    activePicker = true
    try {
      const result = await dialog.showOpenDialog(window, { title: 'Alfred Workspace', properties: ['openDirectory'] })
      if (!result.canceled) path = result.filePaths[0] ?? null
    } catch { /* report as canceled */ } finally { activePicker = false }
  }
  if (worker.connected) worker.send({ type: 'folder', id: message.id, path }, () => {})
}

function startWorker() {
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (/^(NODE_OPTIONS|NODE_PATH|ELECTRON_RUN_AS_NODE|ELECTRON_NO_ASAR)$/i.test(key)) delete env[key]
  }
  const worker = child = spawn(exe, [join(runtime, 'runtime.mjs')], {
    cwd: homedir(), env, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  })
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Workspace no inició a tiempo.')), 30_000)
    worker.on('error', error => { clearTimeout(timer); reject(error) })
    worker.once('close', () => {
      clearTimeout(timer)
      if (child === worker) child = undefined
      if (closing) return
      reject(new Error('El proceso de Workspace se cerró antes de iniciar.'))
      if (window) fail(new Error('El proceso de Workspace se cerró inesperadamente.'))
    })
    worker.on('message', message => {
      if (message?.type === 'pick') void selectFolder(message, worker)
      if (message?.type === 'failed') { clearTimeout(timer); reject(new Error(message.message)) }
      if (message?.type === 'ready') { clearTimeout(timer); resolve(message) }
    })
  })
}

async function show() {
  const ready = await startWorker()
  const origin = privateOrigin(ready.origin)
  if (!/^alfred-[A-Za-z0-9_-]{43}$/.test(ready.code)) throw new Error('Workspace no emitió un código válido.')
  const response = await fetch(`${origin}/api/auth`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: ready.code }),
    redirect: 'error', signal: AbortSignal.timeout(10_000),
  })
  const cookie = /^alfred_session=([a-f0-9]{64});/.exec(response.headers.get('set-cookie') ?? '')
  if (!response.ok || !cookie) throw new Error('No se pudo iniciar la sesión local de Workspace.')
  await response.body?.cancel()
  if (closing) return
  window = new BrowserWindow({ title: 'Alfred Workspace', show: false, width: 1330, height: 880,
    minWidth: 720, minHeight: 500, backgroundColor: '#10141a', webPreferences: {
      partition: 'alfred-desktop-private', nodeIntegration: false, contextIsolation: true,
      sandbox: true, webSecurity: true, webviewTag: false,
    } })
  const contents = window.webContents
  const ses = contents.session
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  ses.setPermissionCheckHandler(() => false)
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-attach-webview', event => event.preventDefault())
  const guardNavigation = event => { if (!allowedNavigation(event.url, origin)) event.preventDefault() }
  contents.on('will-frame-navigate', guardNavigation)
  contents.on('will-redirect', guardNavigation)
  window.once('ready-to-show', () => window?.show())
  await ses.cookies.set({ url: origin, name: 'alfred_session', value: cookie[1], path: '/', httpOnly: true, sameSite: 'strict' })
  await window.loadURL(origin)
}

function fail(error) {
  if (closing) return
  dialog.showErrorBox('Alfred Workspace', error.message)
  app.quit()
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => { if (window && !window.isDestroyed()) { window.restore(); window.focus() } })
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', event => {
    if (canQuit) return
    closing = true
    if (!child) return
    event.preventDefault()
    const worker = child
    const timer = setTimeout(() => worker.kill(), 5000)
    worker.once('close', () => { clearTimeout(timer); canQuit = true; app.quit() })
    if (worker.connected) worker.send({ type: 'close' }, () => {})
  })
  void app.whenReady().then(show).catch(fail)
}
