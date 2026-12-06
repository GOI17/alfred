import { homedir, networkInterfaces } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { mkdir, readFile, realpath, stat } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createApp } from './app.js'
import { tunnelConfig } from './cloudflare.js'
import { workspacePackageRoot } from './package-paths.js'

async function canonicalDestination(path: string): Promise<string> {
  const pending: string[] = []
  let existing = path
  while (true) {
    try {
      return resolve(await realpath(existing), ...pending)
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
      const parent = dirname(existing)
      if (parent === existing) throw error
      pending.unshift(existing.slice(parent.length + (parent.endsWith(sep) ? 0 : 1)))
      existing = parent
    }
  }
}

type WorkspaceOptions = { env?: NodeJS.ProcessEnv; args?: string[]; allowAccessToken?: boolean; pickFolder?: Parameters<typeof createApp>[0]['pickFolder']; persistSessions?: boolean; requireActiveTunnel?: boolean }

export async function validateWorkspaceOptions(options: WorkspaceOptions) {
  const env = options.env ?? process.env
  const args = options.args ?? []
  const home = env.HOME || env.USERPROFILE || homedir()
  const directory = resolve(
    env.ALFRED_WORKSPACE_DATA_DIR || env.ALFRED_DATA_DIR || join(home, '.alfred-workspace'),
  )
  const destination = await canonicalDestination(directory)
  const within = relative(await realpath(workspacePackageRoot), destination)
  if (!within || (!within.startsWith(`..${sep}`) && within !== '..' && !isAbsolute(within)))
    throw new Error(
      'Workspace data must be outside the installed package. Choose --data-dir or ALFRED_WORKSPACE_DATA_DIR.',
    )
  const host =
    env.ALFRED_WORKSPACE_HOST ||
    env.ALFRED_HOST ||
    (args.includes('--share') ? '0.0.0.0' : '127.0.0.1')
  const port = Number(env.ALFRED_WORKSPACE_PORT || env.ALFRED_PORT || 4310)
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new Error('Workspace port must be an integer from 0 to 65535.')
  const certPath = env.ALFRED_WORKSPACE_TLS_CERT || env.ALFRED_TLS_CERT
  const keyPath = env.ALFRED_WORKSPACE_TLS_KEY || env.ALFRED_TLS_KEY
  if (!!certPath !== !!keyPath)
    throw new Error('Workspace HTTPS requires both a certificate and a key.')
  return { directory, host, port, certPath, keyPath }
}

/** Starts Workspace only when explicitly invoked; imports never open state or listen. */
export async function startWorkspace(options: WorkspaceOptions = {}) {
  const env = options.env ?? process.env
  const args = options.args ?? []
  const { directory, host, port, certPath, keyPath } = await validateWorkspaceOptions(options)
  const tls =
    certPath && keyPath
      ? { cert: await readFile(certPath), key: await readFile(keyPath) }
      : undefined
  await mkdir(directory, { recursive: true, mode: 0o700 })
  if (process.platform !== 'win32') {
    const info = await stat(directory)
    if (info.uid !== process.getuid?.() || (info.mode & 0o022))
      throw new Error('Workspace data directory must be owned by you and not writable by other users.')
  }
  const token = options.allowAccessToken === false ? undefined :
    env.ALFRED_WORKSPACE_ACCESS_TOKEN || env.ALFRED_ACCESS_TOKEN
  const tunnel = tunnelConfig(env)
  const server = await createApp({
    directory,
    token,
    persistSessions: options.persistSessions ?? true,
    pickFolder: options.pickFolder,
    tunnel,
    requireActiveTunnel: options.requireActiveTunnel,
    dev: args.includes('--dev'),
    tls,
  })
  let stopping: Promise<void> | undefined
  const stop = () => {
    if (!stopping) {
      process.removeListener('SIGINT', interrupted)
      process.removeListener('SIGTERM', interrupted)
      stopping = server.app.close()
    }
    return stopping
  }
  const interrupted = () => {
    void stop().catch(() => {
      process.exitCode = 1
    })
  }
  server.app.addHook('onClose', async () => {
    process.removeListener('SIGINT', interrupted)
    process.removeListener('SIGTERM', interrupted)
  })
  try {
    await server.app.listen({ host, port })
  } catch (error) {
    await server.app.close()
    throw error
  }
  const address = server.app.server.address()
  const actualPort = address && typeof address !== 'string' ? address.port : port
  const scheme = tls ? 'https' : 'http'
  const formattedHost = host.includes(':') ? `[${host}]` : host
  const addressUrl = `${scheme}://${formattedHost}:${actualPort}`
  const localHost = ['0.0.0.0', '127.0.0.1', 'localhost'].includes(host)
    ? 'localhost' : host === '::' ? '[::1]' : formattedHost
  const localOrigin = new URL(`${scheme}://${localHost}:${actualPort}`).origin
  console.log(`\n  Alfred Workspace · ${localOrigin}\n`)
  const alternateOrigins: string[] = []
  if (host === '0.0.0.0' || host === '127.0.0.1')
    alternateOrigins.push(new URL(`${scheme}://127.0.0.1:${actualPort}`).origin)
  if (host === '0.0.0.0') {
    for (const addresses of Object.values(networkInterfaces()))
      for (const address of addresses || [])
        if (address.family === 'IPv4' && !address.internal) {
          const origin = new URL(`${scheme}://${address.address}:${actualPort}`).origin
          alternateOrigins.push(origin)
          console.log(`  On your phone: ${origin}`)
        }
  }
  process.on('SIGINT', interrupted)
  process.on('SIGTERM', interrupted)
  return { ...server, stop, directory, address: addressUrl, localOrigin, alternateOrigins, publicOrigin: tunnel?.origin }
}

let direct = false
try {
  direct =
    !!process.argv[1] &&
    realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
} catch {
  /* imported */
}
if (direct) {
  try {
    await startWorkspace({ args: process.argv.slice(2) })
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Workspace failed.')
    process.exitCode = 1
  }
}
