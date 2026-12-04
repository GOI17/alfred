import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import worker from './worker.mjs'

const endpoint = 'https://connect.alfredlabs.org/v1/claim'
const invitation = () => randomBytes(32).toString('base64url')
const identity = () => generateKeyPairSync('ed25519')
const hash = value => createHash('sha256').update(value).digest('hex')
function claim(invite, key, issuedAt = Date.now()) {
  const owner = key.publicKey.export({ format: 'jwk' }).x
  return { invite, owner, issuedAt, signature: sign(null,
    Buffer.from(`alfred-remote-pilot-v1\n${invite}\n${owner}\n${issuedAt}`),
    key.privateKey).toString('base64url') }
}

function fixture(t) {
  const database = new DatabaseSync(':memory:')
  t.after(() => database.close())
  const invites = [invitation(), invitation()]
  database.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'))
  const insert = database.prepare('INSERT INTO pilot_slots (id, invite_hash) VALUES (?, ?)')
  for (const [index, invite] of invites.entries()) insert.run(index + 1, hash(invite))
  const env = { TUNNEL_TOKEN_1: 'fake-tunnel-token-one', TUNNEL_TOKEN_2: 'fake-tunnel-token-two',
    PILOT: { prepare: sql => ({ bind: (owner, time, hash) => ({ first: async () =>
      database.prepare(sql).get({ 1: owner, 2: time, 3: hash }) }) }) } }
  return { database, invites, env, send: body => worker.fetch(new Request(endpoint, { method: 'POST', body: JSON.stringify(body) }), env) }
}

test('two distinct slots, replay rejected, original owner can recover, third owner cannot claim', async t => {
  const { database, invites: [first, second], send } = fixture(t)
  const [one, two, three] = [identity(), identity(), identity()]
  const now = Date.now()
  const original = claim(first, one, now)
  const result = await send(original)
  assert.equal(result.status, 200)
  assert.equal(result.headers.get('Cache-Control'), 'no-store')
  assert.deepEqual(await result.json(), { origin: 'https://workspace-pilot-1.alfredlabs.org', token: 'fake-tunnel-token-one' })
  assert.equal((await send(original)).status, 403)
  assert.equal((await send(claim(second, one, now + 1))).status, 403)
  assert.deepEqual(await (await send(claim(second, two))).json(), { origin: 'https://workspace-pilot-2.alfredlabs.org', token: 'fake-tunnel-token-two' })
  for (const invite of [first, second, invitation()]) assert.equal((await send(claim(invite, three))).status, 403)
  assert.equal((await send(claim(first, one, now + 1))).status, 200)
  assert.throws(() => database.prepare('INSERT INTO pilot_slots (id, invite_hash) VALUES (3, ?)').run(hash(invitation())))
  database.exec('UPDATE pilot_slots SET revoked = 1 WHERE id = 1')
  assert.equal((await send(claim(first, one, now + 2))).status, 403)
})

test('concurrent activation of a single invitation succeeds for exactly one identity', async t => {
  const { invites: [invite], send } = fixture(t)
  const results = await Promise.all([send(claim(invite, identity())), send(claim(invite, identity()))])
  assert.deepEqual(results.map(result => result.status).sort(), [200, 403])
})

test('rejects oversized, stale and tampered claims before touching D1', async t => {
  const { env, invites: [invite], send } = fixture(t)
  env.PILOT.prepare = () => assert.fail('D1 should not be reached')
  const key = identity()
  assert.equal((await send({ ...claim(invite, key), extra: 'x'.repeat(2048) })).status, 400)
  assert.equal((await send(claim(invite, key, Date.now() - 121_000))).status, 400)
  assert.equal((await send({ ...claim(invite, key), invite: invitation() })).status, 403)
  assert.equal((await worker.fetch(new Request(endpoint), env)).status, 404)
})
