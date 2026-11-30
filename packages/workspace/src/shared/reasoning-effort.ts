import { z } from 'zod'
import type { ProviderId } from './providers.js'

export const reasoningEffortSchema = z.enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
export type ReasoningEffort = z.infer<typeof reasoningEffortSchema>
export const modelServiceTierSchema = z.enum(['priority', 'fast', 'ultrafast'])
export type ModelServiceTier = z.infer<typeof modelServiceTierSchema>
export type ModelOptions = { reasoningEffort?: ReasoningEffort; serviceTier?: ModelServiceTier }
export type ModelCapabilities = { reasoningEfforts?: readonly ReasoningEffort[]; serviceTiers?: readonly ModelServiceTier[] }
export type ModelProtocol = 'openai' | 'anthropic' | 'google'

const familyId = (model: string) => model.toLowerCase().replace(/-(?:\d{4}-\d{2}-\d{2}|\d{8}|latest)$/, '')
export const claudeFamilyId = (model: string) => familyId(model).replace(/^(claude-[a-z]+-\d+)\.(\d+)/, '$1-$2')
const basic = ['low', 'medium', 'high'] as const

function openAIReasoningEfforts(family: string): readonly ReasoningEffort[] {
  if (/^gpt-6(?:\.\d+)?-(?:astra|sol|luna|terra)$/.test(family))
    return [...(family === 'gpt-6-sol' || family === 'gpt-6-luna' ? ['none'] as const : []), ...basic, 'xhigh', 'max']
  if (/^gpt-5\.\d+-codex$/.test(family)) return [...basic, 'xhigh']
  if (/^gpt-5\.(?:2|4|5|6)(?:-(?:mini|nano|sol|terra|luna))?$/.test(family)) return ['none', ...basic, 'xhigh']
  if (family === 'gpt-5.1') return ['none', ...basic]
  if (/^gpt-5(?:-mini|-nano)?$/.test(family)) return ['minimal', ...basic]
  if (/^(?:o[13](?:-mini)?|o4-mini)$/.test(family)) return basic
  return []
}

export function modelProtocol(provider: ProviderId, model: string, endpoint?: string): ModelProtocol {
  if (provider === 'anthropic' || endpoint === '/v1/messages' || (provider === 'opencode' && model.startsWith('claude-'))) return 'anthropic'
  if (provider === 'google' || (provider === 'opencode' && model.startsWith('gemini-'))) return 'google'
  return 'openai'
}

function knownEfforts(protocol: ModelProtocol, family: string): readonly ReasoningEffort[] {
  if (protocol === 'openai') return openAIReasoningEfforts(family)
  if (protocol === 'anthropic') {
    if (/^claude-(?:opus|sonnet)-4-6$/.test(family)) return [...basic, 'max']
    if (/^claude-(?:opus-4-[78]|(?:opus|sonnet|haiku|fable)-5(?:-\d+)?)$/.test(family)) return [...basic, 'xhigh', 'max']
    if (/^claude-(?:3-7-sonnet|(?:sonnet|opus)-4(?:-[015])?|haiku-4-5)$/.test(family)) return ['none', ...basic]
    return []
  }
  if (/^gemini-2\.5-pro(?:-|$)/.test(family)) return basic
  if (/^gemini-2\.5-flash(?:-|$)/.test(family)) return ['none', ...basic]
  if (/^gemini-[34](?:\.\d+)?-pro(?:-(?:preview|exp)(?:-|$)|$)/.test(family)) return ['low', 'high']
  if (/^gemini-[34](?:\.\d+)?-flash(?:-(?:preview|exp|lite)(?:-|$)|$)/.test(family)) return ['minimal', ...basic]
  return []
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function advertisedValues(value: unknown, keys: readonly string[]): string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item: unknown) => {
    const id = typeof item === 'string' ? item : keys.map(key => record(item)[key]).find(value => typeof value === 'string')
    return typeof id === 'string' ? [id.toLowerCase()] : []
  })
}

// Explicit catalog metadata wins over family defaults. Defaults describe
// request support; the upstream provider still decides account entitlement.
export function modelCapabilities(provider: ProviderId, model: string, metadata: Record<string, unknown>, endpoint?: string): ModelCapabilities {
  const protocol = modelProtocol(provider, model, endpoint)
  const family = protocol === 'anthropic' ? claudeFamilyId(model) : familyId(model)
  const capabilities = record(metadata.capabilities)
  const sources = [metadata, capabilities, record(metadata.supports), record(capabilities.supports)]
  const read = (...keys: string[]) => sources.flatMap(source => keys.map(key => source[key])).find(value => value != null)
  const denied = (...keys: string[]) => sources.some(source => keys.some(key => source[key] === false))
  const efforts = read('supported_reasoning_efforts', 'supportedReasoningEfforts', 'supported_reasoning_levels', 'supportedReasoningLevels', 'reasoning_efforts', 'reasoningEfforts', 'supported_thinking_levels', 'supportedThinkingLevels', 'thinking_levels', 'thinkingLevels')
  const ids = advertisedValues(efforts, ['effort', 'reasoning_effort', 'reasoningEffort', 'thinking_level', 'thinkingLevel', 'level', 'id'])
  const reasoningEfforts = denied('thinking', 'reasoning', 'supportsThinking', 'supports_thinking', 'supportsReasoning', 'supports_reasoning') ? []
    : efforts !== undefined ? reasoningEffortSchema.options.filter(level => ids.includes(level)) : knownEfforts(protocol, family)

  const described = read('service_tiers', 'serviceTiers', 'speed_tiers', 'speedTiers')
  const additional = read('additional_speed_tiers', 'additionalSpeedTiers')
  const tiers = read('supported_service_tiers', 'supportedServiceTiers', 'supported_speed_tiers', 'supportedSpeedTiers')
    ?? (Array.isArray(described) || Array.isArray(additional)
      ? [...(Array.isArray(described) ? described : []), ...(Array.isArray(additional) ? additional : [])]
      : described ?? additional)
  let serviceTiers: ModelServiceTier[] = []
  if (!denied('fast_mode', 'fastMode', 'speed', 'supports_fast_mode', 'supportsFastMode', 'supports_speed', 'supportsSpeed')) {
    if (tiers !== undefined) {
      const advertised = advertisedValues(tiers, ['id', 'tier', 'speed'])
      const accepted = protocol === 'anthropic' ? ['fast'] as const : protocol === 'google' ? ['priority'] as const : modelServiceTierSchema.options
      serviceTiers = accepted.filter(tier => advertised.includes(tier) && (tier !== 'priority' || protocol !== 'openai' || !advertised.includes('fast')))
    } else if (provider === 'chatgpt' && /^(?:gpt-6(?:\.\d+)?-(?:astra|sol|terra|luna)|gpt-5\.6-(?:sol|terra|luna))$/.test(family)) serviceTiers = ['fast']
    else if (provider === 'openai' && (/^(?:gpt-4(?:o|\.1)(?:-mini)?|o3|o4-mini)$/.test(family) || family.startsWith('gpt-') && openAIReasoningEfforts(family).length > 0 && !family.endsWith('-nano'))) serviceTiers = ['priority']
    else if (provider === 'anthropic' && family === 'claude-opus-4-6') serviceTiers = ['fast']
  }
  return { ...(reasoningEfforts.length ? { reasoningEfforts } : {}), ...(serviceTiers.length ? { serviceTiers } : {}) }
}
