import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { streamText, stepCountIs, type LanguageModel, type ModelMessage, type LanguageModelUsage, type ToolSet } from 'ai'
import { claudeFamilyId, type ModelOptions } from '../shared/reasoning-effort.js'
import type { ToolEvent } from './tool-activity.js'

export function openAIOptions({ reasoningEffort, serviceTier }: ModelOptions = {}) {
  return { openai: { store: false, ...(reasoningEffort ? { reasoningEffort, forceReasoning: true } : {}), ...(serviceTier ? { serviceTier } : {}) } }
}

// Use the SDK transport, not the connection name: proxy connections can
// serve OpenAI, Claude and Gemini with different request formats.
export function modelRequestOptions(model: LanguageModel, options: ModelOptions = {}): Pick<Parameters<typeof streamText>[0], 'reasoning' | 'providerOptions'> {
  const sdk = typeof model === 'object' ? model.provider.split('.')[0] : undefined
  const { reasoningEffort, serviceTier } = options
  if (sdk === 'anthropic' && typeof model === 'object') {
    // Copilot uses dotted IDs that the Anthropic SDK does not recognize as
    // adaptive Claude 4.6 models. Keep the ID and supply the native options.
    const adaptiveAlias = /^claude-(?:opus|sonnet)-4-6$/.test(claudeFamilyId(model.modelId)) && /-4\.6(?:-|$)/.test(model.modelId)
    const adaptive = adaptiveAlias && reasoningEffort && reasoningEffort !== 'none'
      ? { thinking: { type: 'adaptive' }, effort: reasoningEffort === 'minimal' ? 'low' : reasoningEffort === 'xhigh' ? 'max' : reasoningEffort }
      : undefined
    return {
      ...(reasoningEffort && !adaptive ? { reasoning: reasoningEffort } : {}),
      providerOptions: { anthropic: { ...adaptive, ...(serviceTier === 'fast' ? { speed: serviceTier } : {}) } },
    }
  }
  if (sdk === 'google') return {
    ...(reasoningEffort ? { reasoning: reasoningEffort } : {}),
    ...(serviceTier === 'priority' ? { providerOptions: { google: { serviceTier } } } : {}),
  }
  return { providerOptions: openAIOptions(options) }
}

export function transientError(error: unknown, depth = 0): boolean {
  if (!error || typeof error !== 'object' || depth > 5) return false
  const value = error as { statusCode?: number; code?: string; name?: string; cause?: unknown }
  if (value.statusCode !== undefined)
    return [408, 429, 500, 502, 503, 504].includes(value.statusCode)
  if (['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT'].includes(value.code || '')) return true
  if (['TimeoutError', 'AI_NoOutputGeneratedError'].includes(value.name || '')) return true
  return value.cause !== error && value.cause !== undefined && transientError(value.cause, depth + 1)
}

export class CheckpointError extends Error {
  constructor(cause: unknown) { super('Could not save the response checkpoint. Review the partial results before continuing.', { cause }) }
}

/** Continue from completed steps, never replay a tool with an unknown outcome. */
export async function generateWithRecovery(options: {
  model: LanguageModel
  modelOptions?: ModelOptions
  messages: ModelMessage[]
  system: string
  tools: ToolSet
  signal: AbortSignal
  text: (text: string) => void
  tool: (event: ToolEvent) => void
  usage?: (usage: LanguageModelUsage, callId: string, history: ModelMessage[]) => void | Promise<void>
  checkpoint?: (messages: ModelMessage[]) => Promise<void>
  retry: (notice: string) => void
}) {
  let messages = [...options.messages]
  let retries = 0
  let continuations = 0
  const maxContinuations = 50
  while (true) {
    options.signal.throwIfAborted()
    const completed: ModelMessage[] = []
    let checkpointError: CheckpointError | undefined
    let unfinishedText = ''
    let uncertainTools = false
    let recoverable = false
    let continuation = false
    let failure: unknown
    const attemptId = randomUUID()
    let stepIndex = 0
    try {
      const output = streamText({
        model: options.model, messages, system: options.system, tools: options.tools,
        abortSignal: options.signal, stopWhen: [stepCountIs(12), () => options.signal.aborted || !!checkpointError],
        maxOutputTokens: 8192, maxRetries: 0, ...modelRequestOptions(options.model, options.modelOptions),
        // Apply public activity before step usage and checkpoints snapshot it.
        onChunk: ({ chunk }) => {
          if (chunk.type === 'text-delta') options.text(chunk.text)
          else if (chunk.type === 'tool-call' || chunk.type === 'tool-result' || chunk.type === 'tool-error' || chunk.type === 'tool-output-denied') options.tool(chunk)
        },
        onStepEnd: async ({ response, usage }) => {
          // The SDK supplies only this step's messages, not the earlier steps.
          const history = [...messages, ...completed, ...response.messages]
          try {
            await options.usage?.(usage, `${attemptId}:${stepIndex++}`, history)
            await options.checkpoint?.(history)
            completed.push(...response.messages)
          } catch (error) {
            // SDK callbacks swallow errors. Stop its internal continuation and
            // reject explicitly instead of continuing from an unsaved step.
            checkpointError = new CheckpointError(error)
          }
        },
      })
      for await (const part of output.fullStream) {
        if (part.type === 'text-delta') {
          unfinishedText += part.text
        } else if (part.type === 'tool-call') {
          uncertainTools = true
        } else if (part.type === 'finish-step') {
          unfinishedText = ''
          uncertainTools = false
        } else if (part.type === 'error') throw part.error
      }
      options.signal.throwIfAborted()
      const reason = await output.finishReason
      if (checkpointError) throw checkpointError
      if (reason === 'stop') return
      recoverable = ['length', 'tool-calls', 'unknown', 'error'].includes(reason)
      // A normal SDK step/output limit is not a provider failure. Continue it
      // independently of the transient-error budget, but only with progress.
      continuation = ['length', 'tool-calls'].includes(reason) && completed.some((message) =>
        typeof message.content === 'string' ? message.content.length > 0 : message.content.length > 0)
      failure = new Error(reason === 'content-filter'
        ? 'The provider stopped the response due to its content filters.'
        : 'The provider repeatedly returned an incomplete response without recoverable progress.')
    } catch (error) {
      options.signal.throwIfAborted()
      failure = error
      recoverable = transientError(error)
    }
    if (checkpointError) throw checkpointError
    if (uncertainTools) throw new Error('Automatic recovery stopped because a tool outcome is unknown. Verify its result before continuing.')
    if (!recoverable) throw failure
    if (continuation) {
      if (continuations >= maxContinuations)
        throw new Error('Automatic continuation reached its safety limit (50 continuations). Review progress before continuing.')
      continuations++
      retries = 0
    } else {
      if (retries >= 2) throw failure
      retries++
    }
    messages = [...messages, ...completed]
    if (unfinishedText) messages.push({ role: 'assistant', content: unfinishedText })
    if (completed.length || unfinishedText) {
      messages.push({ role: 'user', content: 'Continue from the point of interruption and finish the original task. Do not ask the user to say continue. Do not repeat text or operations already completed; use the tool results included in the history. Do not repeat operations with unknown outcomes. Keep all existing permissions and approval requirements.' })
      options.text('\n\n')
    }
    options.retry(continuation
      ? `Continuing automatically (${continuations}/${maxContinuations})…`
      : `Recovering response: attempt ${retries}/2…`)
    if (!continuation) await delay(1000 * 2 ** (retries - 1), undefined, { signal: options.signal })
  }
}
