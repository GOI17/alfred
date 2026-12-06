const dev = process.argv.includes('--dev')

let daemon
let stop
let picker
let id = 0
let disconnected = false
let closing = false

async function close() {
  if (stop || !daemon) return stop
  stop = daemon.close().catch(() => { process.exitCode = 1 }).finally(() => {
    if (process.connected) process.disconnect()
  })
  return stop
}

process.on('disconnect', () => { disconnected = true; picker?.finish(null); void close() })
process.on('message', message => {
  if (message?.type === 'close') { closing = true; picker?.finish(null); void close() }
  if (message?.type === 'folder' && picker && message.id === picker.id)
    picker.finish(typeof message.path === 'string' ? message.path : null)
})

function pickFolder(signal) {
  if (signal.aborted || disconnected || stop || picker) return Promise.resolve(null)
  return new Promise(resolve => {
    const requestId = ++id
    function finish(path) { signal.removeEventListener('abort', abort); picker = undefined; resolve(path) }
    function abort() { finish(null) }
    picker = { id: requestId, finish }
    signal.addEventListener('abort', abort, { once: true })
    if (process.connected) process.send({ type: 'pick', id: requestId }, error => { if (error && picker?.id === requestId) finish(null) })
    else finish(null)
  })
}

try {
  if (dev) {
    const { register } = await import('tsx/esm/api')
    register()
  }
  const { startDesktopDaemon } = await import(dev
    ? '../../scripts/cli.mjs'
    : './workspace/scripts/cli.mjs')
  daemon = await startDesktopDaemon(process.env, pickFolder, { dev })
  if (closing || disconnected) await close()
  else process.send({ type: 'ready', directory: daemon.directory, origin: daemon.origin, code: daemon.issueCode() }, error => { if (error) void close() })
} catch (error) {
  if (process.connected) process.send({ type: 'failed', message: error instanceof Error ? error.message : 'Workspace could not start.' }, () => process.disconnect())
  process.exitCode = 1
}
