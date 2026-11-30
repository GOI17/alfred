import Fastify from 'fastify'
import { expect, it, vi } from 'vitest'
import { authentication } from '../src/server/auth.js'
import { reasoningHapticsRoutes } from '../src/server/reasoning-haptics.js'
import type { runProcess } from '../src/shared/child-process/run-process.js'

const success = { stdout: '', stderr: '', code: 0, truncated: false }
const path = '/api/reasoning-haptics'

it('requires a session and a direct local request before calling AppKit', async () => {
  const app = Fastify()
  const run = vi.fn<typeof runProcess>().mockResolvedValue(success)
  try {
    await authentication(app, 'test-code')
    reasoningHapticsRoutes(app, { platform: 'darwin', environment: {}, run })
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth',
      payload: { code: 'test-code' },
    })
    const cookie = login.headers['set-cookie']!.toString().split(';')[0]
    expect((await app.inject({ method: 'POST', url: path })).statusCode).toBe(401)
    for (const options of [
      { remoteAddress: '192.0.2.10' },
      { headers: { host: 'workspace.example.test' } },
      { headers: { 'x-forwarded-for': '192.0.2.10' } },
      { headers: { origin: 'https://outside.example.test' } },
    ]) {
      const result = await app.inject({
        method: 'POST',
        url: path,
        ...options,
        headers: { ...options.headers, cookie },
      })
      expect(result.statusCode).toBe(403)
    }
    expect(run).not.toHaveBeenCalled()
    const pulse = await app.inject({ method: 'POST', url: path, headers: { cookie } })
    expect(pulse.json()).toEqual({ ok: true })
    expect(run).toHaveBeenCalledExactlyOnceWith(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', expect.stringContaining('NSHapticFeedbackPatternLevelChange')],
      process.cwd(),
      1024,
      { timeoutMs: 1000 },
    )
  } finally {
    await app.close()
  }
})

it.each([
  { platform: 'linux' as const, environment: {} },
  { platform: 'darwin' as const, environment: { ORCA_BACKGROUND_LAUNCH: '1' } },
  { platform: 'darwin' as const, environment: { SSH_TTY: '/dev/tty' } },
])('skips native feedback in unsupported environments (%j)', async (options) => {
  const app = Fastify()
  const run = vi.fn<typeof runProcess>()
  try {
    reasoningHapticsRoutes(app, { ...options, run })
    expect((await app.inject({ method: 'POST', url: path })).json()).toEqual({ ok: false })
    expect(run).not.toHaveBeenCalled()
  } finally {
    await app.close()
  }
})

it('does not queue pulses and recovers when the feedback process fails', async () => {
  const app = Fastify()
  let start!: () => void
  const started = new Promise<void>((resolve) => {
    start = resolve
  })
  let reject!: (error: Error) => void
  const promise = new Promise<typeof success>((_resolve, fail) => {
    reject = fail
  })
  const run = vi
    .fn<typeof runProcess>()
    .mockImplementationOnce(() => {
      start()
      return promise
    })
    .mockResolvedValue(success)
  try {
    reasoningHapticsRoutes(app, { platform: 'darwin', environment: {}, run })
    const pulse = async () => (await app.inject({ method: 'POST', url: path })).json()
    const pending = pulse()
    await started
    const skipped = await pulse()
    reject(new Error('Native feedback unavailable'))
    expect(skipped).toEqual({ ok: false })
    expect(await pending).toEqual({ ok: false })
    expect(await pulse()).toEqual({ ok: true })
    expect(run).toHaveBeenCalledTimes(2)
  } finally {
    await app.close()
  }
})
