import { randomUUID } from 'node:crypto'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { ToolActivityNote } from '../src/renderer/src/tool-activity-note'
import { toolActivityLog } from '../src/server/tool-activity.js'
import { messageSchema } from '../src/shared/contracts.js'

const message = () => messageSchema.parse({ id: randomUUID(), role: 'assistant', text: '', createdAt: new Date().toISOString(), notes: ['Earlier notice'] })

it('pairs concurrent tool calls by ID, without storing file contents or command arguments or output', () => {
  const reply = message()
  const log = toolActivityLog(reply, () => {})
  log.record({ type: 'tool-call', toolCallId: 'a', toolName: 'read_file', input: { path: 'src/main.ts' } })
  log.record({ type: 'tool-call', toolCallId: 'b', toolName: 'execute_command', input: { command: 'git status -- unreadable-marker' } })
  log.record({ type: 'tool-result', toolCallId: 'b', toolName: 'execute_command', input: {}, preliminary: true, output: { exitCode: 0 } })
  expect(reply.toolActivity?.[2].status).toBe('pending')
  log.record({ type: 'tool-result', toolCallId: 'b', toolName: 'execute_command', input: {}, output: { exitCode: 1, truncated: true, output: 'private output' } })
  log.record({ type: 'tool-result', toolCallId: 'a', toolName: 'read_file', input: {}, output: 'olé' })
  expect(reply.notes).toEqual(['Earlier notice', 'Tool: read_file', 'Tool: execute_command'])
  expect(reply.toolActivity).toEqual({
    1: { status: 'succeeded', paths: ['src/main.ts'], bytes: 4, durationMs: expect.any(Number) },
    2: { status: 'failed', program: 'git status', exitCode: 1, truncated: true, durationMs: expect.any(Number) },
  })
  expect(JSON.stringify(reply.toolActivity)).not.toMatch(/private output|unreadable-marker|olé/)
})

it('hides private paths and raw errors and marks unresolved operations without claiming success', () => {
  const reply = message()
  const log = toolActivityLog(reply, () => {})
  log.record({ type: 'tool-call', toolCallId: 'a', toolName: 'read_file', input: { path: 'config/.env.local' } })
  log.record({ type: 'tool-call', toolCallId: 'b', toolName: 'read_file', input: { path: '/external/private.txt' } })
  log.record({ type: 'tool-error', toolCallId: 'a', toolName: 'read_file', input: {}, error: Object.assign(new Error('private path'), { code: 'EACCES' }) })
  log.finishUnresolved()
  expect(reply.toolActivity).toEqual({
    1: { status: 'failed', errorCode: 'EACCES', durationMs: expect.any(Number) },
    2: { status: 'unknown', durationMs: expect.any(Number) },
  })
})

it('renders details inside a collapsed disclosure and still accepts old messages', () => {
  expect(message().toolActivity).toBeUndefined()
  const html = renderToStaticMarkup(<ToolActivityNote text="Tool: read_file" activity={{ status: 'succeeded', paths: ['src/<data>.ts'], bytes: 41, durationMs: 5 }} />)
  expect(html).toContain('<details class="tool-activity-note"><summary')
  expect(html).toMatch(/Tool: read_file<\/summary>/)
  expect(html).toContain('src/&lt;data&gt;.ts')
  expect(html).toContain('Completed')
  expect(html).toContain('5 ms')
})
