import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { z } from 'zod'
import type { CodexMessage, CodexThreadPage, CodexTranscriptPage } from '../shared/codex-history.js'
import type { HarnessEnvironment } from './harness-discovery.js'
import { executable } from './harness-files.js'

export const codexThreadId = z.uuid()
export const codexCursor = z.string().min(1).max(4096)
const thread = z.object({ id: codexThreadId, cwd: z.string().max(4096), name: z.string().nullish(), preview: z.string().nullish(), updatedAt: z.number().int().min(0).max(8_640_000_000_000) })
const page = z.object({ data: z.array(z.unknown()), nextCursor: codexCursor.nullish() })
const metadata = z.object({ thread: z.object({ id: codexThreadId, cwd: z.string().max(4096), historyMode: z.string().optional() }) })
const turns = z.object({ thread: z.object({ id: codexThreadId, cwd: z.string().max(4096), turns: z.array(z.object({ items: z.array(z.unknown()) })) }) })
const item = z.object({ type: z.string(), text: z.string().optional(), content: z.array(z.unknown()).optional() })
const textInput = z.object({ type: z.literal('text'), text: z.string() })
const response = z.object({ id: z.number(), result: z.unknown().optional(), error: z.object({ code: z.number() }).optional() })
const messageLimit = 100
const textLimit = 16_000
const outputLimit = 32 * 1024 * 1024

type Call = (method: 'initialize' | 'thread/list' | 'thread/read' | 'thread/items/list', params: object) => Promise<unknown>
function failure(message: string, statusCode = 503) { return Object.assign(new Error(message), { statusCode }) }

/** Short-lived stdio connection. Never answers server requests or starts/resumes a thread. */
async function withCodex<T>(binary: string, home: string, env: NodeJS.ProcessEnv, signal: AbortSignal, load: (call: Call) => Promise<T>) {
  signal.throwIfAborted()
  const child = spawn(binary, ['app-server', '--listen', 'stdio://', '-c', 'analytics.enabled=false'], {
    cwd: home, env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
  })
  let nextId = 0, buffered = '', received = 0
  let stopped: Error | undefined
  let pending: { id: number; resolve: (value: unknown) => void; reject: (error: Error) => void } | undefined
  function stop(error: Error) {
    if (stopped) return
    stopped = error
    pending?.reject(error)
    pending = undefined
    child.stdin.destroy()
    child.stdout.destroy()
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }
  const abort = () => stop(failure('Codex history request cancelled.'))
  const timer = setTimeout(() => stop(failure('Codex App Server did not respond in time.', 504)), 12_000)
  signal.addEventListener('abort', abort, { once: true })
  child.on('error', () => stop(failure('Could not start Codex App Server.')))
  child.on('close', () => stop(failure('Codex App Server closed before responding. Update Codex and try again.')))
  child.stdin.on('error', () => stop(failure('Could not send a request to Codex App Server.')))
  child.stdout.on('error', () => stop(failure('Could not read the response from Codex App Server.')))
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    received += Buffer.byteLength(chunk)
    if (received > outputLimit) return stop(failure('This Codex history response is too large to display.', 413))
    buffered += chunk
    let end: number
    while ((end = buffered.indexOf('\n')) >= 0) {
      const line = buffered.slice(0, end)
      buffered = buffered.slice(end + 1)
      if (!line.trim()) continue
      let value: unknown
      try { value = JSON.parse(line) } catch { return stop(failure('Codex App Server sent an invalid response.')) }
      if (!value || typeof value !== 'object' || 'method' in value) continue
      const frame = response.safeParse(value)
      if (!frame.success || !pending || frame.data.id !== pending.id) continue
      const request = pending
      pending = undefined
      if (frame.data.error) request.reject(failure('Codex App Server could not read this history. Update Codex or refresh the session list and try again.'))
      else request.resolve(frame.data.result)
    }
  })
  const send = (frame: object) => child.stdin.write(JSON.stringify(frame) + '\n')
  const call: Call = (method, params) => new Promise((resolve, reject) => {
    if (stopped) return reject(stopped)
    const id = ++nextId
    pending = { id, resolve, reject }
    send({ id, method, params })
  })
  try {
    await call('initialize', { clientInfo: { name: 'alfred_workspace', title: 'Alfred Workspace', version: '1' }, capabilities: { experimentalApi: true, requestAttestation: false, explicitGatewayOauth: true } })
    if (stopped) throw stopped
    send({ method: 'initialized' })
    const result = await load(call)
    if (stopped) throw stopped
    return result
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
    stop(failure('Codex history connection closed.'))
  }
}

function message(value: unknown): CodexMessage | undefined {
  const parsed = item.safeParse(value)
  if (!parsed.success) return
  const { type, text, content } = parsed.data
  if (type !== 'agentMessage' && type !== 'userMessage') return
  const body = type === 'agentMessage' ? text || '' : (content || []).flatMap(part => {
    const input = textInput.safeParse(part)
    return input.success ? [input.data.text] : []
  }).join('\n')
  return body.trim() ? { role: type === 'userMessage' ? 'user' : 'assistant', text: body.slice(0, textLimit), truncated: body.length > textLimit } : undefined
}

export class CodexHistory {
  private running = 0
  constructor(private options: HarnessEnvironment = {}) {}

  private async use<T>(signal: AbortSignal, run: (call: Call) => Promise<T>) {
    if (this.running >= 4) throw failure('Codex history is busy. Try again shortly.', 429)
    this.running++
    try {
      const source = this.options.env || process.env
      const env = Object.fromEntries(Object.entries(source).filter(([key]) => /^(PATH|HOME|CODEX_HOME|USERPROFILE|SYSTEMROOT|WINDIR|APPDATA|LOCALAPPDATA|PROGRAMDATA|TEMP|TMP|TMPDIR|LANG|LC_\w+)$/i.test(key)))
      const home = this.options.home || homedir()
      if (this.options.home) { env.HOME = home; env.USERPROFILE = home }
      if (env.CODEX_HOME) env.CODEX_HOME = resolve(home, env.CODEX_HOME.replace(/^~(?=[/\\]|$)/, home))
      const binary = await executable('codex', env.PATH || env.Path || '')
      if (!binary) throw failure('Codex was not found on the Alfred server PATH. Install or update Codex and restart Alfred.')
      if (process.platform === 'win32' && !binary.toLowerCase().endsWith('.exe')) throw failure('Install the native codex.exe and make it available on the Alfred server PATH.')
      return await withCodex(binary, home, env, signal, run)
    } catch (error) {
      if (error instanceof z.ZodError) throw failure('Codex App Server returned an unsupported response. Update Codex and try again.')
      throw error
    } finally { this.running-- }
  }

  list(archived: boolean, cursor: string | undefined, signal: AbortSignal, matches: (cwd: string) => boolean): Promise<CodexThreadPage> {
    return this.use(signal, async (call) => {
      const visited = new Set<string | undefined>()
      // Skip a bounded number of empty scoped pages without requiring repeated clicks.
      for (let scan = 0; scan < 5; scan++) {
        visited.add(cursor)
        const result = page.parse(await call('thread/list', {
          archived, cursor, limit: 50, sortKey: 'updated_at', modelProviders: [], sourceKinds: ['cli', 'vscode', 'appServer', 'exec', 'unknown'],
        }))
        const threads = new Map<string, CodexThreadPage['threads'][number]>()
        for (const entry of result.data) {
          const parsed = thread.safeParse(entry)
          if (!parsed.success) continue
          const { id, name, preview, cwd, updatedAt } = parsed.data
          if (!matches(cwd)) continue
          threads.set(id, { id, title: (name?.trim() || preview?.trim() || '').replace(/\s+/g, ' ').slice(0, 160), updatedAt })
        }
        cursor = result.nextCursor ?? undefined
        if (cursor !== undefined && visited.has(cursor)) cursor = undefined
        if (threads.size || !cursor) return { threads: [...threads.values()], nextCursor: cursor ?? null }
      }
      return { threads: [], nextCursor: cursor ?? null }
    })
  }

  read(threadId: string, cursor: string | undefined, signal: AbortSignal, matches: (cwd: string) => boolean): Promise<CodexTranscriptPage> {
    return this.use(signal, async (call) => {
      const { thread } = metadata.parse(await call('thread/read', { threadId, includeTurns: false }))
      if (thread.id !== threadId) throw failure('Codex returned a different session.')
      if (!matches(thread.cwd)) throw failure('Codex session was not found in this workspace.', 404)
      if (thread.historyMode === 'paginated') {
        const result = page.parse(await call('thread/items/list', { threadId, cursor, limit: messageLimit, sortDirection: 'asc' }))
        const messages = result.data.flatMap(entry => {
          const text = message(entry && typeof entry === 'object' && 'item' in entry ? entry.item : null)
          return text ? [text] : []
        })
        return { messages, nextCursor: result.nextCursor === cursor ? null : result.nextCursor ?? null }
      }
      // Older Codex versions only support full turns. Bound the stdio response and page its text projection.
      const offset = cursor ? Number(/^legacy:(\d{1,8})$/.exec(cursor)?.[1]) : 0
      if (!Number.isInteger(offset)) throw failure('Invalid Codex history cursor.', 400)
      const legacy = turns.parse(await call('thread/read', { threadId, includeTurns: true })).thread
      if (legacy.id !== threadId) throw failure('Codex returned a different session.')
      if (!matches(legacy.cwd)) throw failure('Codex session was not found in this workspace.', 404)
      const messages: CodexMessage[] = []
      let index = 0
      for (const turn of legacy.turns) for (const entry of turn.items) {
        const text = message(entry)
        if (!text || index++ < offset) continue
        if (messages.length === messageLimit) return { messages, nextCursor: `legacy:${offset + messageLimit}` }
        messages.push(text)
      }
      return { messages, nextCursor: null }
    })
  }
}
