import { createPublicKey, verify } from 'node:crypto'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { ManagedRemote, supportsManagedRemote } from '../src/server/managed-remote.js'

it.skipIf(!supportsManagedRemote)('retains the same signing identity across interrupted claims and saves the assignment before downloading', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'alfred-remote-test-'))
  const invite = 'a'.repeat(43)
  const origin = 'https://workspace-pilot-1.alfredlabs.org'
  const token = 'test-only-connector-token'
  const owners: string[] = []
  let claims = 0
  let downloads = 0
  const network = vi.fn(async (url: string, init: RequestInit) => {
    if (url === 'https://connect.alfredlabs.org/v1/claim') {
      const claim = JSON.parse(String(init.body))
      const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: claim.owner }, format: 'jwk' })
      expect(claim.invite).toBe(invite)
      expect(verify(null, Buffer.from(`alfred-remote-pilot-v1\n${invite}\n${claim.owner}\n${claim.issuedAt}`), key, Buffer.from(claim.signature, 'base64url'))).toBe(true)
      owners.push(claim.owner)
      return ++claims === 1 ? new Response(null, { status: 503 }) : Response.json({ origin, token })
    }
    expect(url).toMatch(/^https:\/\/github\.com\/cloudflare\/cloudflared\/releases\/download\//)
    downloads++
    return new Response('not the pinned binary')
  })
  vi.stubGlobal('fetch', network)
  try {
    expect(await new ManagedRemote(directory).persisted()).toBeUndefined()
    expect(network).not.toHaveBeenCalled()
    await expect(new ManagedRemote(directory).prepare(invite)).rejects.toThrow('activation failed')
    await expect(new ManagedRemote(directory).prepare(invite)).rejects.toThrow('Could not prepare the remote connection')
    expect(owners).toEqual([owners[0], owners[0]])
    expect(owners[0]).toMatch(/^[A-Za-z0-9_-]{43}$/)
    const restarted = new ManagedRemote(directory)
    expect(await restarted.persisted()).toEqual({ origin, token })
    await expect(restarted.prepare()).rejects.toThrow('Could not prepare the remote connection')
    expect(claims).toBe(2)
    expect(downloads).toBe(2)
    for (const file of ['identity.pem', 'assignment.json']) {
      expect((await stat(join(directory, 'managed-remote', file))).mode & 0o777).toBe(0o600)
    }
  } finally {
    vi.unstubAllGlobals()
    await rm(directory, { recursive: true, force: true })
  }
})
