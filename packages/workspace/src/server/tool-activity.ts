import type { TextStreamPart, ToolSet } from 'ai'
import type { Message, ToolActivity } from '../shared/contracts.js'
import { privatePath } from './workspace-path-policy.js'

export type ToolEvent = Extract<TextStreamPart<ToolSet>, { type: 'tool-call' | 'tool-result' | 'tool-error' | 'tool-output-denied' }>

// Only selected metadata belongs in the log, not raw inputs, outputs, errors,
// shell arguments, or MCP connection configuration.
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {}
}
function pathsOf(values: unknown[]) {
  return values.slice(0, 20).flatMap(value => {
    if (typeof value !== 'string' || !value || /^[~\\/]/.test(value) || /[?#\x7f]/.test(value) ||
        value.split(/[\\/]/).includes('..') || privatePath(value)) return []
    return [value.length > 300 ? `${value.slice(0, 299)}…` : value]
  })
}
const commonPrograms = new Set('bash cat cd chmod cmp cp curl diff echo env find git grep head ls make mkdir mv node npm perl php pnpm printf pwd python python3 rg rm rsync ruby sed sh sort tail tar touch tsc uname wc yarn zsh'.split(' '))
const gitActions = new Set('add apply branch checkout clone commit diff fetch log merge pull push rebase reset restore rev-parse show status switch worktree'.split(' '))
function commandProgram(command: unknown) {
  if (typeof command !== 'string') return undefined
  const [program, action] = command.trimStart().split(/\s+/, 2)
  if (!commonPrograms.has(program)) return undefined
  return program === 'git' && gitActions.has(action) ? `git ${action}` : program
}
function mcpLabel(metadata: unknown) {
  const { activityServer, activityTool } = record(metadata)
  const safe = (value: unknown): value is string => typeof value === 'string' && /^[\w.-]{1,75}$/.test(value)
  return safe(activityServer) && safe(activityTool) ? `${activityServer} / ${activityTool}` : undefined
}
function targetOf(event: Extract<ToolEvent, { type: 'tool-call' }>): Partial<ToolActivity> {
  const input = record(event.input)
  switch (event.toolName) {
    case 'read_file': case 'write_file': case 'read_harness_file': case 'list_directory': {
      const paths = pathsOf([input.path ?? (event.toolName === 'list_directory' ? '.' : undefined)])
      return paths.length ? { paths } : {}
    }
    case 'write_files': {
      const paths = pathsOf(Array.isArray(input.files) ? input.files.slice(0, 20).map(file => record(file).path) : [])
      return paths.length ? { paths } : {}
    }
    case 'execute_command': {
      const program = commandProgram(input.command)
      return program ? { program } : {}
    }
    case 'request_access':
      return input.capability === 'terminal' || input.capability === 'mcp' ? { capability: input.capability } : {}
    default: {
      const mcp = mcpLabel(event.toolMetadata)
      return mcp ? { mcp } : {}
    }
  }
}
function resultOf(name: string, output: unknown): Partial<ToolActivity> {
  const value = record(output)
  if (value.deferred === true) return { status: 'deferred' }
  if (((name === 'write_files' || name === 'request_access' || name === 'open_workspace_browser') && value.rejected === true) ||
      (name === 'write_file' && output === 'The user rejected the write. The file was not modified.'))
    return { status: 'rejected' }
  if (name === 'execute_command' && (value.exitCode === null || (typeof value.exitCode === 'number' && Number.isInteger(value.exitCode)))) {
    return { status: value.stopped === true ? 'stopped' : value.exitCode === 0 ? 'succeeded' : 'failed',
      exitCode: value.exitCode, ...(value.truncated === true ? { truncated: true } : {}) }
  }
  if (name === 'write_files' && Array.isArray(value.saved)) {
    return { savedPaths: pathsOf(value.saved), savedCount: value.saved.length,
      status: value.failed === undefined ? 'succeeded' : value.saved.length ? 'partial' : 'failed' }
  }
  if (name === 'list_directory' && Array.isArray(output)) return { status: 'succeeded', entries: output.length }
  if ((name === 'read_file' || name === 'read_harness_file') && typeof output === 'string')
    return { status: 'succeeded', bytes: Buffer.byteLength(output, 'utf8') }
  return { status: value.isError === true || (name === 'request_access' && value.enabled === false) ? 'failed' : 'succeeded',
    ...(value.truncated === true ? { truncated: true } : {}) }
}
function errorOf(error: unknown): Partial<ToolActivity> {
  if (error instanceof Error && (error.message === 'Command rejected.' || error.message === 'MCP execution rejected.')) return { status: 'rejected' }
  const { code } = record(error)
  if (code === 'ENOENT' || code === 'EACCES' || code === 'EPERM' || code === 'EISDIR' || code === 'ENOTDIR')
    return { status: 'failed', errorCode: code }
  return { status: 'failed' }
}

export function toolActivityLog(message: Message, changed: () => void) {
  const pending = new Map<string, { index: number; started: number }>()
  function finish(id: string, outcome: Partial<ToolActivity>) {
    const call = pending.get(id)
    if (!call) return false
    pending.delete(id)
    const activities = message.toolActivity!
    activities[call.index] = { ...activities[call.index], ...outcome, durationMs: Math.round(performance.now() - call.started) }
    return true
  }
  return {
    record(event: ToolEvent) {
      if (event.type === 'tool-call') {
        const last = message.segments?.at(-1)
        if (last?.kind === 'response') last.kind = 'activity'
        const name = /^[\w.-]{1,128}$/.test(event.toolName) ? event.toolName : 'unknown'
        const index = message.notes.push(`Tool: ${name}`) - 1
        const activities = message.toolActivity ||= {}
        activities[index] = event.invalid ? { status: 'failed', errorCode: 'invalid-input' } : { status: 'pending', ...targetOf(event) }
        if (!event.invalid) pending.set(event.toolCallId, { index, started: performance.now() })
        changed()
      } else if (event.type === 'tool-result' && !event.preliminary) {
        if (finish(event.toolCallId, resultOf(event.toolName, event.output))) changed()
      } else if (event.type === 'tool-error') {
        if (finish(event.toolCallId, errorOf(event.error))) changed()
      } else if (event.type === 'tool-output-denied') {
        if (finish(event.toolCallId, { status: 'rejected' })) changed()
      }
    },
    finishUnresolved() {
      if (!pending.size) return
      for (const id of pending.keys()) finish(id, { status: 'unknown' })
      changed()
    },
  }
}
