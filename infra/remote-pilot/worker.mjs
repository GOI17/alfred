const encoder = new TextEncoder()
const decoder = new TextDecoder()
const keyPattern = /^[A-Za-z0-9_-]{43}$/
const signaturePattern = /^[A-Za-z0-9_-]{86}$/
const fromBase64Url = value => Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0))
const toBase64Url = value => btoa(String.fromCharCode(...value)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
const hex = value => [...new Uint8Array(value)].map(byte => byte.toString(16).padStart(2, '0')).join('')
const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

async function readClaim(request) {
  if (!request.body) return undefined
  const reader = request.body.getReader()
  const buffer = new Uint8Array(2048)
  let size = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (size + value.length > buffer.length) { await reader.cancel(); return undefined }
      buffer.set(value, size)
      size += value.length
    }
    return JSON.parse(decoder.decode(buffer.subarray(0, size)))
  } catch { return undefined }
}

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== '/v1/claim' || request.method !== 'POST')
      return json({ error: 'Not found.' }, 404)
    const claim = await readClaim(request)
    if (!claim || typeof claim.invite !== 'string' || !keyPattern.test(claim.invite) ||
        typeof claim.owner !== 'string' || !keyPattern.test(claim.owner) ||
        typeof claim.signature !== 'string' || !signaturePattern.test(claim.signature) ||
        !Number.isSafeInteger(claim.issuedAt) || Math.abs(Date.now() - claim.issuedAt) > 120_000)
      return json({ error: 'Invalid activation request.' }, 400)
    try {
      const raw = fromBase64Url(claim.owner)
      if (toBase64Url(raw) !== claim.owner) return json({ error: 'Invalid installation identity.' }, 403)
      const key = await crypto.subtle.importKey('raw', raw, 'Ed25519', false, ['verify'])
      const valid = await crypto.subtle.verify('Ed25519', key, fromBase64Url(claim.signature),
        encoder.encode(`alfred-remote-pilot-v1\n${claim.invite}\n${claim.owner}\n${claim.issuedAt}`))
      if (!valid) return json({ error: 'Invalid installation signature.' }, 403)
    } catch { return json({ error: 'Invalid installation identity.' }, 403) }
    if (![env.TUNNEL_TOKEN_1, env.TUNNEL_TOKEN_2].every(token => typeof token === 'string' && token.length > 0))
      return json({ error: 'Pilot unavailable.' }, 503)
    try {
      const inviteHash = hex(await crypto.subtle.digest('SHA-256', encoder.encode(claim.invite)))
      const slot = await env.PILOT.prepare(`UPDATE pilot_slots SET owner = ?1, last_claim = ?2
        WHERE invite_hash = ?3 AND revoked = 0 AND (owner IS NULL OR owner = ?1)
          AND last_claim < ?2
          AND NOT EXISTS (SELECT 1 FROM pilot_slots WHERE owner = ?1 AND invite_hash != ?3)
        RETURNING id`).bind(claim.owner, claim.issuedAt, inviteHash).first()
      if (slot?.id !== 1 && slot?.id !== 2) return json({ error: 'Invitation not available.' }, 403)
      return json({ origin: `https://workspace-pilot-${slot.id}.alfredlabs.org`, token: env[`TUNNEL_TOKEN_${slot.id}`] })
    } catch { return json({ error: 'Pilot unavailable.' }, 503) }
  },
}
