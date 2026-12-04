import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { link, lstat, mkdir, open, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { z } from 'zod'

const claimEndpoint = 'https://connect.alfredlabs.org/v1/claim'
const assignment = z.object({
  origin: z.enum(['https://workspace-pilot-1.alfredlabs.org', 'https://workspace-pilot-2.alfredlabs.org']),
  token: z.string().regex(/^[A-Za-z0-9+/=_-]{16,4096}$/),
})
const release = '2026.11.2'
const downloads = {
  'darwin-x64': ['darwin-amd64.tgz', '6153d9ec629174882a3adbff2f7dc5a24b4f3bdd7ccc38eaa84fba26eb890311'],
  'darwin-arm64': ['darwin-arm64.tgz', 'f6d58eeec91ad1ec5fd1f7e4a587303772929b2625be5d24068033851c36ff55'],
  'linux-x64': ['linux-amd64', '56f13335143ec0e22772963290683a84a04114a35ec64cbc794a4d39ff9bb8cf'],
  'linux-arm64': ['linux-arm64', '04a7b7f08bce85d56b26ffe1fdbfbb21a074495a363d16f0783c40e25b5c5281'],
} as const
const platform = `${process.platform}-${process.arch}`
export const supportsManagedRemote = Object.hasOwn(downloads, platform)
export type ManagedTunnel = { origin: string; executable: string; tokenFile: string; configPath: string }
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'

async function privateRead(path: string): Promise<Buffer | undefined> {
  try {
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const info = await file.stat()
      if (!info.isFile() || info.uid !== process.getuid?.() || (info.mode & 0o077)) throw new Error('Unsafe remote data.')
      return await file.readFile()
    } finally { await file.close() }
  } catch (error) { if (!missing(error)) throw error }
}

async function atomicWrite(path: string, data: string | Buffer, mode = 0o600, exclusive = false) {
  const temp = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(temp, data, { mode, flag: 'wx' })
    if (exclusive) await link(temp, path)
    else await rename(temp, path)
  } finally { await rm(temp, { force: true }).catch(() => {}) }
}

async function readBounded(response: Response, max: number) {
  if (!response.body) throw new Error('Empty response.')
  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return Buffer.concat(chunks, size)
      size += value.length
      if (size > max) throw new Error('Response too large.')
      chunks.push(Buffer.from(value))
    }
  } finally { await reader.cancel().catch(() => {}) }
}

async function signedClaim(keyPath: string, invite: string) {
  let stored = await privateRead(keyPath)
  if (!stored) {
    const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' })
    try { await atomicWrite(keyPath, pem, 0o600, true) }
    catch (error) { if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST') throw error }
    stored = await privateRead(keyPath)
  }
  if (!stored) throw new Error('Missing installation identity.')
  const key = createPrivateKey(stored)
  const owner = createPublicKey(key).export({ format: 'jwk' }).x
  if (key.asymmetricKeyType !== 'ed25519' || !owner) throw new Error('Invalid installation identity.')
  const issuedAt = Date.now()
  const signature = sign(null, Buffer.from(`alfred-remote-pilot-v1\n${invite}\n${owner}\n${issuedAt}`), key).toString('base64url')
  return { invite, owner, issuedAt, signature }
}

async function connector(directory: string) {
  const [asset, checksum] = downloads[platform as keyof typeof downloads]
  const archive = join(directory, `cloudflared-${release}-${asset}`)
  const known = (data: Buffer | undefined): data is Buffer => !!data && createHash('sha256').update(data).digest('hex') === checksum
  let bytes = await privateRead(archive)
  if (!known(bytes)) {
    const response = await fetch(`https://github.com/cloudflare/cloudflared/releases/download/${release}/cloudflared-${asset}`, { signal: AbortSignal.timeout(90_000) })
    if (!response.ok) throw new Error('Download failed.')
    bytes = await readBounded(response, 64 * 1024 * 1024)
    if (!known(bytes)) throw new Error('Connector integrity check failed.')
    await atomicWrite(archive, bytes)
  }
  const binary = join(directory, 'cloudflared')
  const executable = asset.endsWith('.tgz')
    ? (await promisify(execFile)('/usr/bin/tar', ['-xOzf', archive, 'cloudflared'], { encoding: 'buffer', maxBuffer: 96 * 1024 * 1024, timeout: 15_000 })).stdout
    : bytes
  await atomicWrite(binary, executable, 0o700)
  return binary
}

export class ManagedRemote {
  private directory: string
  constructor(directory: string) { this.directory = join(directory, 'managed-remote') }

  private async checkDirectory() {
    await mkdir(this.directory, { mode: 0o700, recursive: true })
    const info = await lstat(this.directory)
    if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077)) throw new Error('Unsafe remote directory.')
  }

  async persisted() {
    try {
      await this.checkDirectory()
      const data = await privateRead(join(this.directory, 'assignment.json'))
      return data && assignment.parse(JSON.parse(data.toString()))
    } catch { return undefined } // A pilot data problem must not block local Workspace.
  }

  async prepare(invitation?: string): Promise<ManagedTunnel> {
    try { await this.checkDirectory() }
    catch { throw new Error('Remote access cannot use its local data directory.') }
    let current = await this.persisted()
    if (!current) {
      const invite = invitation?.trim()
      if (!invite || !/^[A-Za-z0-9_-]{43}$/.test(invite)) throw new Error('Enter a valid pilot invitation.')
      let response: Response
      try {
        const body = await signedClaim(join(this.directory, 'identity.pem'), invite)
        response = await fetch(claimEndpoint, {
          method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body), signal: AbortSignal.timeout(15_000),
        })
      } catch { throw new Error('Could not reach the remote access service. Try again.') }
      if (response.status === 403) throw new Error('This invitation is not available for this installation.')
      if (!response.ok) throw new Error('Remote access activation failed. Try again.')
      try {
        current = assignment.parse(JSON.parse((await readBounded(response, 8192)).toString()))
        await atomicWrite(join(this.directory, 'assignment.json'), JSON.stringify(current))
      } catch { throw new Error('Could not save the remote connection. Retry with the same invitation.') }
    }
    const tokenFile = join(this.directory, 'connector-token')
    const configPath = join(this.directory, 'connector.yml')
    try {
      const executable = await connector(this.directory)
      await atomicWrite(tokenFile, current.token)
      await atomicWrite(configPath, '{}\n')
      return { origin: current.origin, executable, tokenFile, configPath }
    } catch { throw new Error('Could not prepare the remote connection. Check your network and try again.') }
  }
}
