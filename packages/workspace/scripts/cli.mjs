#!/usr/bin/env node
import { readFileSync, realpathSync, openSync, closeSync } from 'node:fs'
import { access, mkdir, realpath, chmod, lstat, unlink, rmdir, stat, readFile, writeFile, rename, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { resolve, join, isAbsolute } from 'node:path'
import { homedir } from 'node:os'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { createServer, createConnection } from 'node:net'
import { spawn } from 'node:child_process'

const manifest = new URL('../package.json', import.meta.url)
const entrypoint = new URL('../dist/server/server/index.js', import.meta.url)
const help = `Alfred Workspace — projects, conversations and local tools

Usage: alfred-workspace [start|stop|restart|serve|token copy] [options]
       alfred workspace [start|stop|restart|serve|token copy] [options]

Commands:
  (no command)       Start if needed, copy a fresh code and open Workspace
  start              Start a daemon without opening a window
  stop               Gracefully stop the daemon for this data directory
  restart            Stop the daemon, then start with the supplied options
  serve              Run in the foreground (Ctrl+C to stop)
  token copy         Copy a fresh code from the running daemon

Options:
  --host <address>   Listen interface (default: 127.0.0.1)
  --port <number>    Listen port (default: 4310)
  --data-dir <path>  Workspace state outside the installed package
  --share           Listen on the local network
  --public          Use the configured HTTPS origin for opening or copying
  --origin <url>    Use an alternate local or LAN origin for opening or copying
  --dev             Use the source Vite development frontend
  -h, --help        Show this help without starting services
  -v, --version     Show the Workspace package version

Workspace runs independently. Memory and Agent Harness are optional external
capabilities; opening Workspace does not start or connect to either one.
The daemon does not automatically start after a reboot. Restart uses the current
options/environment. Server output is in workspace.log. Connection codes are never logged.
`

function desktopCommand(command, args, env, { input, wait = true } = {}) {
  return new Promise((resolveCommand, reject) => {
    const child = spawn(command, args, {
      env, shell: false, windowsHide: true, detached: !wait,
      stdio: [input === undefined ? 'ignore' : 'pipe', 'ignore', 'ignore'],
    })
    child.once('error', reject)
    if (wait) {
      const timer = setTimeout(() => { child.kill(); reject(new Error('Desktop command timed out.')) }, 5000)
      child.once('close', (code) => {
        clearTimeout(timer)
        if (code === 0) resolveCommand()
        else reject(new Error('Desktop command failed.'))
      })
      child.once('error', () => clearTimeout(timer))
    } else child.once('spawn', () => { child.unref(); resolveCommand() })
    child.stdin?.on('error', reject)
    child.stdin?.end(input)
  })
}

async function copyCode({ code, origin }, env) {
  const commands = process.platform === 'darwin' ? [['pbcopy']] : process.platform === 'win32'
    ? [['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', 'Set-Clipboard -Value ([Console]::In.ReadToEnd())']]
    : [...(env.WAYLAND_DISPLAY ? [['wl-copy']] : []), ...(env.DISPLAY ? [['xclip', '-selection', 'clipboard'], ['xsel', '--clipboard', '--input']] : [])]
  for (const [command, ...args] of commands) {
    try {
      await desktopCommand(command, args, env, { input: `alfred-workspace:${origin}|${code}` })
      process.stdout.write('Connection code copied. It expires in 2 minutes.\n')
      return
    } catch { /* try the next clipboard provider */ }
  }
  throw new Error('Could not copy the connection code. Run token copy from a graphical session with clipboard support.')
}

async function openWorkspace(origin, env) {
  const app = env.ALFRED_WORKSPACE_WEBAPP
  if (app && isAbsolute(app) && env.ALFRED_WORKSPACE_WEBAPP_ORIGIN === origin) {
    try {
      await (process.platform === 'darwin'
        ? desktopCommand('open', ['-a', resolve(app)], env)
        : desktopCommand(resolve(app), [], env, { wait: false }))
      return
    } catch { process.stderr.write('Could not launch the configured web app; opening the browser.\n') }
  }
  const [command, ...args] = process.platform === 'darwin' ? ['open'] : process.platform === 'win32'
    ? ['rundll32.exe', 'url.dll,FileProtocolHandler'] : ['xdg-open']
  try { await desktopCommand(command, [...args, origin], env) }
  catch { process.stderr.write(`Open Workspace manually: ${origin}\n`) }
}

function validOrigin(value) {
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && url.origin === value
  } catch { return false }
}

function request(endpoint, command) {
  return new Promise((resolveRequest, reject) => {
    const socket = createConnection(endpoint)
    let output = ''
    socket.setTimeout(30000, () => socket.destroy(new Error('Workspace daemon timed out.')))
    socket.on('connect', () => socket.write(`${command}\n`))
    socket.on('data', (chunk) => { output += chunk })
    socket.on('error', reject)
    socket.on('end', () => {
      try { resolveRequest(JSON.parse(output)) } catch { reject(new Error('Invalid daemon response.')) }
    })
  })
}

async function daemonEndpoint(env, create) {
  const directory = resolve(env.ALFRED_WORKSPACE_DATA_DIR || env.ALFRED_DATA_DIR ||
    join(env.HOME || env.USERPROFILE || homedir(), '.alfred-workspace'))
  if (create) await mkdir(directory, { recursive: true, mode: 0o700 })
  let canonical
  try { canonical = await realpath(directory) } catch (error) {
    if (!create && error.code === 'ENOENT') return { directory, endpoint: null }
    throw error
  }
  const endpoint = process.platform === 'win32'
    ? String.raw`\\.\pipe\alfred-workspace-${createHash('sha256').update(canonical).digest('hex')}`
    : join(canonical, 'daemon.sock')
  if (process.platform !== 'win32') {
    const info = await stat(canonical)
    if (info.uid !== process.getuid() || (info.mode & 0o022))
      throw new Error('Workspace data directory must be owned by you and not writable by other users.')
  }
  return { directory: canonical, endpoint,
    controlFile: process.platform === 'win32' ? join(canonical, 'daemon-control.key') : undefined }
}

async function status(endpoint, command = 'status') {
  if (!endpoint) return null
  try { return await request(endpoint, command) } catch (error) {
    if (error.code === 'ENOENT') return null
    // Recovery belongs to the worker, under its startup lock.
    if (error.code === 'ECONNREFUSED') return null
    throw error
  }
}

async function listenControl(control, endpoint) {
  // Serialize cleanup and bind: a second worker must never unlink the socket
  // between the first worker's bind and listen. Windows pipes need no cleanup.
  const lock = `${endpoint}.startup-lock`
  const unix = process.platform !== 'win32'
  if (unix) {
    try { await mkdir(lock, { mode: 0o700 }) } catch (error) {
      if (error.code === 'EEXIST') throw new Error('Workspace startup is already in progress. Retry after it finishes.')
      throw error
    }
  }
  try {
    if (unix) {
      let before
      try { before = await lstat(endpoint) } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
      if (before) {
        if (!before.isSocket()) throw new Error(`Workspace control path is not a socket: ${endpoint}`)
        try {
          await request(endpoint, 'status')
          throw new Error('Workspace daemon is already running.')
        } catch (error) {
          if (error.code !== 'ECONNREFUSED' && error.code !== 'ENOENT') throw error
          if (error.code === 'ECONNREFUSED') {
            const current = await lstat(endpoint)
            if (!current.isSocket() || current.dev !== before.dev || current.ino !== before.ino)
              throw new Error('Workspace control socket changed during recovery; retry the command.')
            await unlink(endpoint)
          }
        }
      }
    }
    await new Promise((resolveListen, reject) => {
      control.once('error', reject)
      // Restrict socket permissions before accepting clients.
      const mask = process.umask(0o077)
      try { control.listen(endpoint, resolveListen) } finally { process.umask(mask) }
    })
  } finally {
    if (unix) await rmdir(lock)
  }
}

async function runDaemon(options, args, foreground = false, desktop) {
  const source = desktop?.dev ? new URL('../src/server/index.ts', import.meta.url) : entrypoint
  const { startWorkspace, validateWorkspaceOptions } = await import(source.href)
  await validateWorkspaceOptions({ env: options, args })
  const { directory, endpoint, controlFile } = await daemonEndpoint(options, true)
  // Windows named pipes do not offer POSIX socket permissions. Token issuance
  // additionally requires proof of access to the private data directory.
  const controlKey = controlFile ? randomBytes(32).toString('hex') : undefined
  let workspace
  let stopping = false
  const control = createServer((socket) => {
    socket.setTimeout(30000, () => socket.destroy())
    let request = ''
    socket.on('error', () => socket.destroy())
    function handle(chunk) {
      request += chunk.toString()
      if (request.length > 256) { socket.destroy(); return }
      if (!request.includes('\n')) return
      socket.off('data', handle)
      void respond(request.split('\n', 1)[0].trim())
    }
    socket.on('data', handle)
    async function respond(line) {
      const [command, target, key] = line.split(' ')
      if (command !== 'status' && controlKey && (!/^[a-f0-9]{64}$/.test(key) ||
          !timingSafeEqual(Buffer.from(key), Buffer.from(controlKey)))) {
        socket.end(JSON.stringify({ error: 'Workspace control authentication failed.' }))
        return
      }
      if (command === 'status') {
        socket.end(JSON.stringify({ running: true, address: workspace?.address }))
      } else if (command === 'token' && !stopping && workspace) {
        const origin = target === 'public' ? workspace.publicOrigin
          : target === 'local' ? workspace.localOrigin
          : target === workspace.localOrigin || workspace.alternateOrigins?.includes(target) ? target : undefined
        if (!validOrigin(origin)) {
          socket.end(JSON.stringify({ error: 'Workspace has no configured URL for this target.' }))
          return
        }
        socket.end(JSON.stringify({ code: workspace.issueConnectionCode(origin), origin }))
      } else if (command === 'stop' && !stopping && workspace) {
        stopping = true
        try {
          await workspace.stop()
          control.close()
          socket.end(JSON.stringify({ stopped: true }))
        } catch (error) {
          socket.end(JSON.stringify({ error: error.message }))
          stopping = false
        }
      } else socket.end(JSON.stringify({ error: 'Daemon is starting or stopping.' }))
    }
  })
  await listenControl(control, endpoint)
  try {
    if (controlFile) {
      const temp = `${controlFile}.${randomBytes(8).toString('hex')}.tmp`
      try {
        await writeFile(temp, controlKey, { mode: 0o600, flag: 'wx' })
        await rename(temp, controlFile)
      } catch (error) {
        await rm(temp, { force: true }).catch(() => {})
        throw error
      }
    } else await chmod(endpoint, 0o600)
    workspace = await startWorkspace({ env: options, args, allowAccessToken: foreground && !desktop,
      pickFolder: desktop?.pickFolder, persistSessions: desktop?.persistSessions, requireActiveTunnel: desktop?.requireActiveTunnel })
    // The server's own signal handler closes its resources; also close control.
    process.once('SIGTERM', () => control.close())
    process.once('SIGINT', () => control.close())
    if (desktop) {
      const close = async () => {
        if (stopping) return
        stopping = true
        try { await workspace.stop() } finally { control.close() }
      }
      return { directory, origin: workspace.address, issueCode: () => workspace.issueConnectionCode(workspace.address), close }
    }
    if (!foreground) {
      process.send?.({ ready: true, address: workspace.address })
      process.disconnect?.()
    }
  } catch (error) {
    control.close()
    throw error
  }
}

async function launch(options, args, directory) {
  const log = join(directory, 'workspace.log')
  const fd = openSync(log, 'a', 0o600)
  let child
  try {
    child = spawn(process.execPath, [fileURLToPath(import.meta.url), ...args], {
      cwd: process.cwd(), env: options, detached: true,
      stdio: ['ignore', fd, fd, 'ipc'], windowsHide: true,
    })
  } finally { closeSync(fd) }
  await new Promise((resolveReady, reject) => {
    const timer = setTimeout(() => {
      cleanup()
      child.disconnect()
      child.unref()
      reject(new Error(`Workspace startup is still pending; inspect ${log} before retrying.`))
    }, 30000)
    const cleanup = () => {
      clearTimeout(timer)
      child.removeListener('error', failed)
      child.removeListener('exit', exited)
      child.removeListener('message', ready)
    }
    const failed = (error) => { cleanup(); reject(error) }
    const exited = (code) => failed(new Error(`Workspace failed to start (${code}); inspect ${log}.`))
    const ready = (message) => {
      if (!message.ready) return
      cleanup()
      child.unref()
      process.stdout.write(`Workspace daemon started: ${message.address}\nLog: ${log}\n`)
      resolveReady()
    }
    child.once('error', failed)
    child.once('exit', exited)
    child.on('message', ready)
  })
}

// Read only the dedicated, locally managed Workspace tunnel, not the general
// Cloudflare config or any credentials file referenced from the YAML.
async function discoverDesktopTunnel(home) {
  const directory = join(home, '.cloudflared')
  const path = join(directory, 'alfred-workspace.yml')
  try {
    const [folder, file] = await Promise.all([lstat(directory), lstat(path)])
    const uid = process.getuid?.()
    const privateOwner = info => uid === info.uid && !(info.mode & 0o022)
    if (!folder.isDirectory() || !file.isFile() || !privateOwner(folder) || !privateOwner(file) || file.size > 64 * 1024)
      throw new Error()
    const { parse } = await import('yaml')
    const config = parse(await readFile(path, 'utf8'), { maxAliasCount: 0 })
    const { tunnel, ingress, originRequest } = config ?? {}
    const [route, fallback] = Array.isArray(ingress) ? ingress : []
    const host = route?.hostname
    const service = typeof route?.service === 'string' ? /^(?:http:\/\/)(?:127\.0\.0\.1|localhost):(\d{1,5})\/?$/.exec(route.service) : null
    if (typeof tunnel !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,199}$/.test(tunnel) ||
        typeof host !== 'string' || !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*$/i.test(host) ||
        config?.token !== undefined || config?.['token-file'] !== undefined || originRequest?.httpHostHeader !== undefined ||
        ingress?.length !== 2 || route.path !== undefined || route.originRequest?.httpHostHeader !== undefined ||
        !service || Number(service[1]) < 1 || Number(service[1]) > 65535 ||
        fallback?.service !== 'http_status:404' || Object.keys(fallback).length !== 1) throw new Error()
    return { origin: new URL(`https://${host}`).origin, name: tunnel, path, port: String(Number(service[1])) }
  } catch (error) {
    if (error.code !== 'ENOENT') {
      // YAML errors can contain source fragments. Never log the raw error.
      console.warn('Workspace could not reuse ~/.cloudflared/alfred-workspace.yml. Local mode stays available; see the Cloudflare setup guide.')
    }
  }
}

/** Desktop owns a private, local daemon but shares the CLI data-directory lock. */
export async function startDesktopDaemon(env, pickFolder, { dev = false } = {}) {
  const home = env.HOME || env.USERPROFILE || homedir()
  const dataDir = env.ALFRED_WORKSPACE_DATA_DIR || (dev ? join(home, '.alfred-workspace-dev-macos') : env.ALFRED_DATA_DIR)
  const localOnly = env.ALFRED_WORKSPACE_LOCAL_ONLY === '1'
  const tunnel = localOnly ? {} : {
    ALFRED_PUBLIC_ORIGIN: env.ALFRED_PUBLIC_ORIGIN,
    ALFRED_CLOUDFLARE_TUNNEL: env.ALFRED_CLOUDFLARE_TUNNEL,
    ALFRED_CLOUDFLARE_CONFIG: env.ALFRED_CLOUDFLARE_CONFIG,
  }
  const explicit = Object.values(tunnel).some(Boolean)
  const discovered = !localOnly && !explicit && process.platform === 'darwin' ? await discoverDesktopTunnel(home) : undefined
  if (discovered) {
    tunnel.ALFRED_PUBLIC_ORIGIN = discovered.origin
    tunnel.ALFRED_CLOUDFLARE_TUNNEL = discovered.name
    tunnel.ALFRED_CLOUDFLARE_CONFIG = discovered.path
  }
  const connected = explicit || Boolean(discovered)
  const port = discovered?.port ?? (explicit ? env.ALFRED_WORKSPACE_PORT || '4310' : '0')
  if (connected && (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535)) {
    throw new Error('Desktop phone access requires a fixed port from 1 to 65535.')
  }
  // Keep the dev renderer private. Connected mode serves the built renderer even from source.
  const renderer = dev && !connected ? ['--dev'] : []
  return runDaemon({
    ...tunnel, HOME: env.HOME, USERPROFILE: env.USERPROFILE,
    ALFRED_WORKSPACE_DATA_DIR: dataDir,
    ALFRED_WORKSPACE_HOST: '127.0.0.1', ALFRED_WORKSPACE_PORT: port,
  }, renderer, true, { pickFolder, dev, persistSessions: connected, requireActiveTunnel: Boolean(discovered) })
}

/** Product composition and the standalone binary use the same lazy entrypoint. */
export async function run(args = [], env = process.env) {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
      host: { type: 'string' }, port: { type: 'string' }, 'data-dir': { type: 'string' },
      share: { type: 'boolean' }, dev: { type: 'boolean' }, public: { type: 'boolean' }, origin: { type: 'string' },
    },
  })
  const command = positionals[0] || 'open'
  if (values.help || command === 'help') { process.stdout.write(help); return 0 }
  if (values.version || command === 'version') {
    const { version } = JSON.parse(readFileSync(manifest, 'utf8'))
    process.stdout.write(`alfred-workspace ${version}\n`)
    return 0
  }
  if (command === 'token' ? positionals.length !== 2 || positionals[1] !== 'copy'
    : !['open', 'serve', 'start', 'stop', 'restart'].includes(command) || positionals.length > 1)
    throw new Error('Unknown Workspace command. Use alfred-workspace --help.')
  if (values.origin !== undefined && (!validOrigin(values.origin) || values.origin.length > 160 || values.public))
    throw new Error('Use --origin with a local or LAN origin (no path), or --public, not both.')
  const options = { ...env }
  if (values.host !== undefined) options.ALFRED_WORKSPACE_HOST = values.host
  if (values.port !== undefined) options.ALFRED_WORKSPACE_PORT = values.port
  if (values['data-dir'] !== undefined) options.ALFRED_WORKSPACE_DATA_DIR = values['data-dir']
  const serverArgs = [...(values.share ? ['--share'] : []), ...(values.dev ? ['--dev'] : [])]
  if (command !== 'stop' && command !== 'token') {
    try { await access(entrypoint) } catch {
      throw new Error('Workspace is not built. Build @alfred-labs/workspace or install an Alfred runtime that includes Workspace.')
    }
  }
  if (command === 'serve' || (command === 'start' && process.send)) {
    await runDaemon(options, serverArgs, command === 'serve')
    return 0
  }
  const { endpoint } = await daemonEndpoint(options, false)
  const result = await status(endpoint)
  const control = async (action, target) => {
    const { endpoint, controlFile } = await daemonEndpoint(options, false)
    let key = ''
    if (controlFile) {
      try { key = await readFile(controlFile, 'utf8') }
      catch (error) {
        // A previous version did not use a control key. Allow it to stop for upgrade.
        if (action !== 'stop' || error.code !== 'ENOENT') throw error
      }
      if (key && !/^[a-f0-9]{64}$/.test(key)) throw new Error('Invalid Workspace control key.')
    }
    return status(endpoint, action === 'stop' && !key ? 'stop' : `${action} ${target} ${key}`.trim())
  }
  if (command === 'stop' || command === 'restart') {
    const stopped = result && await control('stop', '-')
    if (stopped?.error) throw new Error(stopped.error)
    process.stdout.write(stopped ? 'Workspace daemon stopped.\n' : 'Workspace daemon is not running.\n')
    if (command === 'stop') return 0
  } else if (command === 'token' && !result) {
    throw new Error('Workspace is not running. Start it with alfred workspace.')
  } else if (command === 'start' && result) {
    process.stdout.write(`Workspace daemon is already running${result.address ? `: ${result.address}` : ''}.\n`)
    return 0
  }
  if (!result || command === 'restart') {
    // Pass parsed options, never the stop/restart positional, to the worker.
    const { validateWorkspaceOptions } = await import(entrypoint.href)
    await validateWorkspaceOptions({ env: options, args: serverArgs })
    const { directory } = await daemonEndpoint(options, true)
    const childArgs = ['start', ...serverArgs]
    options.ALFRED_WORKSPACE_DATA_DIR = directory
    await launch(options, childArgs, directory)
  }
  if (command === 'open' || command === 'token') {
    const pairing = await control('token', values.origin ?? (values.public ? 'public' : 'local'))
    if (pairing?.error) throw new Error(`${pairing.error} If this daemon predates token copy, restart Workspace.`)
    if (!validOrigin(pairing?.origin) || !/^alfred-[A-Za-z0-9_-]{43}$/.test(pairing?.code))
      throw new Error('Workspace did not issue a connection code.')
    await copyCode(pairing, options)
    if (command === 'open') await openWorkspace(pairing.origin, options)
  }
  return 0
}

let direct = false
try {
  direct = !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
} catch { /* imported or missing caller */ }
if (direct) {
  try { process.exitCode = await run(process.argv.slice(2), process.env) } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'Workspace failed.'}\n`)
    process.exitCode = 1
    if (process.connected) process.disconnect()
  }
}
