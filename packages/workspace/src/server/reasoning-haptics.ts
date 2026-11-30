import type { FastifyInstance } from 'fastify'
import { runProcess } from '../shared/child-process/run-process.js'
import { isLoopbackHost } from '../shared/loopback-host.js'
import { isLoopback } from './local-access.js'

const levelChangeScript = `ObjC.import('AppKit');
$.NSHapticFeedbackManager.defaultPerformer.performFeedbackPatternPerformanceTime(
  $.NSHapticFeedbackPatternLevelChange, $.NSHapticFeedbackPerformanceTimeNow
);`

export function reasoningHapticsRoutes(
  app: FastifyInstance,
  {
    platform = process.platform,
    environment = process.env,
    run = runProcess,
  }: {
    platform?: NodeJS.Platform
    environment?: NodeJS.ProcessEnv
    run?: typeof runProcess
  } = {},
) {
  let active = false
  app.post('/api/reasoning-haptics', async (request, reply) => {
    const { headers } = request
    // A tunnel or reverse proxy can have a loopback peer without being a local browser.
    if (
      !isLoopback(request.ip) ||
      !isLoopbackHost(request.hostname) ||
      headers.forwarded ||
      headers['x-forwarded-for'] ||
      headers['cf-connecting-ip']
    )
      return reply.code(403).send({ ok: false })

    if (
      platform !== 'darwin' ||
      environment.ORCA_BACKGROUND_LAUNCH === '1' ||
      environment.SSH_CONNECTION ||
      environment.SSH_TTY ||
      active
    )
      return { ok: false }

    // Don't queue stale pulses or launch many processes during a fast drag.
    active = true
    try {
      const result = await run(
        '/usr/bin/osascript',
        ['-l', 'JavaScript', '-e', levelChangeScript],
        process.cwd(),
        1024,
        { timeoutMs: 1000 },
      )
      return { ok: result.code === 0 }
    } catch {
      return { ok: false }
    } finally {
      active = false
    }
  })
}
