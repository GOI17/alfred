// Test-only entrypoint. Never imported by the production server.
import { MockLanguageModelV4 } from 'ai/test'
import { setTimeout as delay } from 'node:timers/promises'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createApp } from '../src/server/app.js'
import { gitFixture } from './fixtures.js'
import { mockCodex } from './codex-history-fixture.js'

// Fail closed: this test process must never contact a real provider.
globalThis.fetch = async () => { throw new Error('External fetch is disabled in the chat lab') }
const files = await gitFixture()
const harnessHome = join(files.root, 'harness-home')
const otherProject = join(files.root, 'codex other project')
await mkdir(harnessHome)
await mkdir(otherProject)
await mkdir(join(files.repository, '.opencode/commands'), { recursive: true })
await mkdir(join(files.repository, '.opencode/skills/lab-skill'), { recursive: true })
await mkdir(join(files.repository, '.opencode/agents'), { recursive: true })
await writeFile(join(files.repository, '.opencode/commands/lab-review.md'), '---\ndescription: Review the lab fixture\n---\nReview $ARGUMENTS carefully.')
await writeFile(join(files.repository, '.opencode/skills/lab-skill/SKILL.md'), '---\nname: lab-skill\ndescription: Synthetic testing skill\n---\nUse focused lab checks.')
await writeFile(join(files.repository, '.opencode/agents/lab-reviewer.md'), '---\nname: lab-reviewer\ndescription: Synthetic reviewer\n---\nReport regressions clearly.')
await writeFile(join(files.repository, 'AGENTS.md'), 'Use the lab fixture only.')
await writeFile(join(files.repository, 'opencode.jsonc'), '{"mcp":{"lab-mcp":{"type":"remote","url":"https://example.invalid/mcp","oauth":false,"headers":{"Authorization":"Bearer lab-private-header"}}}}')
await files.git('add', '.opencode', 'AGENTS.md', 'opencode.jsonc')
await files.git('commit', '-m', 'Add synthetic harness resources')
const labUsage = { inputTokens: { total: 20, noCache: 20, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 } }
const model = new MockLanguageModelV4({
  doStream: async ({ prompt, abortSignal }) => {
    const latest = prompt.filter((message) => message.role === 'user').at(-1)
    const text = JSON.stringify(latest?.content ?? '')
    const firstStep = prompt.at(-1)?.role === 'user'
    const action = firstStep && (text.includes('[delegated-approval]') ? {
      name: 'write_file', input: { path: 'hello.txt', content: 'Agent proposal\n' },
    } : text.includes('[open-in-workspace-browser]') ? {
      name: 'open_workspace_browser', input: { url: `http://127.0.0.1:${port}/browser-lab-page` },
    } : text.includes('[delegated-delivery]') ? {
      name: 'report_delivery', input: {
        title: 'Greeting review', summary: 'Reviewed the greeting.', verification: 'Lab check', pending: '', files: ['hello.txt'],
      },
    } : undefined)
    await delay(text.includes('[slow]') ? 3000 : 100, undefined, { signal: abortSignal })
    return { stream: new ReadableStream({
      async start(controller) {
        try {
          if (action) {
            controller.enqueue({ type: 'tool-call', toolCallId: action.name, toolName: action.name, input: JSON.stringify(action.input) })
            controller.enqueue({ type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage: labUsage })
            controller.close()
            return
          }
          controller.enqueue({ type: 'text-start', id: 'lab' })
          for (const delta of ['Lab response. ', 'Streaming completed.']) {
            await delay(250, undefined, { signal: abortSignal })
            controller.enqueue({ type: 'text-delta', id: 'lab', delta })
          }
          controller.enqueue({ type: 'text-end', id: 'lab' })
          controller.enqueue({ type: 'finish', finishReason: { unified: 'stop', raw: 'stop' },
            usage: labUsage })
          controller.close()
        } catch (error) { controller.error(error) }
      },
    }) }
  },
})
const { app, service } = await createApp({
  directory: join(files.root, 'data'), token: 'alfred-chat-lab-only', dev: true, model,
  harnessEnvironment: await mockCodex(harnessHome, join(files.repository, 'nested'), otherProject),
})
// A synthetic connection makes the real composer available without contacting a provider.
await service.store.update((db) => {
  db.providers = [{ id: 'openai', model: 'lab-model', encryptedKey: service.vault.encrypt('lab-not-a-real-key') }]
})
const project = await service.addProject(files.repository)
await service.addConversation(project.id, files.repository)
let closing = false
async function close() {
  if (closing) return
  closing = true
  await app.close()
  await rm(files.root, { recursive: true, force: true })
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => {
  void close().then(() => process.exit(0))
})
const port = Number(process.env.ALFRED_CHAT_LAB_PORT ?? 4312)
app.get('/browser-lab-page', async (_request, reply) => reply.type('text/html').send('<!doctype html><title>Local browser fixture</title><h1>Browser test page</h1>'))
await app.listen({ host: '127.0.0.1', port })
console.log(`Chat lab: http://127.0.0.1:${port} — code: alfred-chat-lab-only`)
