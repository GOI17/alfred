import { afterEach, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { generateText } from 'ai'
import { modelRequestOptions } from '../src/server/chat-recovery.js'
import { copilotRoutes, copilotToken } from '../src/server/copilot.js'
import { providerModels } from '../src/server/provider-models.js'
import type { WorkspaceService } from '../src/server/service.js'

const apps: ReturnType<typeof Fastify>[] = []
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
function setup() {
  const db = { providers: [{ id: 'opencode', model: 'test-model', encryptedKey: 'encrypted' }] as { id: string; model: string; encryptedKey: string }[] }
  const chatgptModels = vi.fn().mockResolvedValue([])
  const chatgptState = { active: 'account-a', accounts: [{ id: 'account-a', connected: true, catalogRevision: 'revision-a' }, { id: 'account-b', connected: true, catalogRevision: 'revision-b' }] }
  const service = {
    chatgpt: { models: chatgptModels, state: () => chatgptState },
    store: { get: () => db, update: async (update: (data: typeof db) => void) => update(db) },
    vault: { decrypt: () => 'test-key', encrypt: () => 'encrypted' },
    changed: vi.fn(),
  } as unknown as WorkspaceService
  const app = Fastify()
  apps.push(app)
  copilotRoutes(app, service)
  providerModels(app, service)
  const fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  return { app, db, fetchMock, chatgptModels, chatgptState }
}
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })

it('loads and deduplicates the OpenCode Zen catalog', async () => {
  const { app, fetchMock } = setup()
  fetchMock.mockResolvedValue(json({ data: [{ id: 'test-model' }, { id: 'test-model' }, { id: 'claude-test', name: 'Claude' }] }))
  const result = await app.inject('/api/providers/opencode/models')
  expect(result.statusCode).toBe(200)
  expect(result.json()).toHaveLength(2)
  expect(String(fetchMock.mock.calls[0][0])).toBe('https://opencode.ai/zen/v1/models')
  expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer test-key')
})
it('completes GitHub device authorization without returning tokens', async () => {
  const { app, db, fetchMock } = setup()
  let now = 100000
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  fetchMock.mockResolvedValueOnce(json({ device_code: 'private-device-code', user_code: 'ABCD-EFGH', expires_in: 900, interval: 5 }))
  const start = await app.inject({ method: 'POST', url: '/api/copilot/authorize' })
  expect(start.statusCode).toBe(200)
  expect(start.body).not.toContain('private-device-code')
  const poll = { method: 'POST' as const, url: '/api/copilot/poll', payload: { id: start.json().id } }
  expect((await app.inject(poll)).json()).toEqual({ connected: false })
  expect(fetchMock).toHaveBeenCalledTimes(1)
  now += 5000
  fetchMock.mockResolvedValueOnce(json({ access_token: 'private-github-token' }))
  fetchMock.mockResolvedValueOnce(json({ token: 'private-copilot-token' }))
  const result = await app.inject(poll)
  expect(result.json()).toEqual({ connected: true })
  expect(db.providers.find((p) => p.id === 'copilot')).toEqual({ id: 'copilot', model: 'gpt-4o', encryptedKey: 'encrypted', catalogRevision: expect.any(String) })
  expect((await app.inject(poll)).statusCode).toBe(500)
})
it('exchanges credentials and filters Copilot models to chat models', async () => {
  const { app, db, fetchMock } = setup()
  db.providers.push({ id: 'copilot', model: 'gpt-4o', encryptedKey: 'encrypted' })
  fetchMock.mockResolvedValueOnce(json({ token: 'temporary-copilot-token' }))
  fetchMock.mockResolvedValueOnce(json({ data: [
    { id: 'gpt-4o', name: 'GPT-4o', capabilities: { type: 'chat' } },
    { id: 'embedding', capabilities: { type: 'embeddings' } },
  ] }))
  const result = await app.inject('/api/providers/copilot/models')
  expect(result.json()).toEqual([{ id: 'gpt-4o', name: 'GPT-4o' }])
  expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer temporary-copilot-token')
})
it('reports Copilot authorization failure without leaking upstream details', async () => {
  const { fetchMock } = setup()
  fetchMock.mockResolvedValue(new Response('private upstream details', { status: 403 }))
  await expect(copilotToken('test-token')).rejects.toThrow('Could not authorize Copilot')
})


it('exposes ChatGPT capacity from account metadata without invoking a model', async () => {
  const { app, chatgptModels, fetchMock } = setup()
  chatgptModels.mockResolvedValue([{ slug: 'custom-chatgpt', display_name: 'Custom', context_window: 96000 }])
  const result = await app.inject('/api/providers/chatgpt/models')
  expect(result.statusCode).toBe(200)
  expect(result.json()).toEqual([{ id: 'custom-chatgpt', name: 'Custom', contextCapacity: {
    capacityTokens: 96000, capacitySource: 'provider', capacityReference: 'chatgpt/models:custom-chatgpt#context_window',
  } }])
  expect(fetchMock).not.toHaveBeenCalled()
})
it('keeps subscription models usable when capacity is absent', async () => {
  const { app, chatgptModels } = setup()
  chatgptModels.mockResolvedValue([{ slug: 'custom-chatgpt', display_name: 'Custom', max_tokens: 8000 }])
  expect((await app.inject('/api/providers/chatgpt/models')).json()).toEqual([{ id: 'custom-chatgpt', name: 'Custom' }])
})
it('exposes subscription model controls from metadata or an exact known model', async () => {
  const { app, chatgptModels } = setup()
  chatgptModels.mockResolvedValue([
    { slug: 'gpt-6-astra', display_name: 'GPT-6 Astra' },
    { slug: 'gpt-6.2-astra', display_name: 'GPT-6.2 Astra' },
    { slug: 'gpt-6.1-sol', display_name: 'GPT-6.1 Sol',
      supported_reasoning_levels: [{ reasoningEffort: 'high' }, { effort: 'low' }, { effort: 'unknown' }],
      service_tiers: [{ id: 'default' }], additionalSpeedTiers: [{ id: 'fast', name: 'Fast' }] },
  ])
  expect((await app.inject('/api/providers/chatgpt/models')).json()).toEqual([
    { id: 'gpt-6-astra', name: 'GPT-6 Astra', reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'], serviceTiers: ['fast'] },
    { id: 'gpt-6.2-astra', name: 'GPT-6.2 Astra', reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'], serviceTiers: ['fast'] },
    { id: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', reasoningEfforts: ['low', 'high'], serviceTiers: ['fast'] },
  ])
  chatgptModels.mockResolvedValue([
    { slug: 'gpt-6-astra', display_name: 'GPT-6 Astra', supportedReasoningEfforts: [], supportedServiceTiers: [] },
  ])
  expect((await app.inject('/api/providers/chatgpt/models')).json()).toEqual([
    { id: 'gpt-6-astra', name: 'GPT-6 Astra' },
  ])
})

it('preserves explicit capacity in the OpenCode catalog', async () => {
  const { app, fetchMock } = setup()
  fetchMock.mockResolvedValue(json({ data: [{ id: 'custom', context_length: 64000 }] }))
  expect((await app.inject('/api/providers/opencode/models')).json()[0].contextCapacity).toMatchObject({ capacityTokens: 64000, capacitySource: 'provider' })
})

it('validates and persists reasoning effort, and allows resetting to the provider default', async () => {
  const { app, db, fetchMock } = setup()
  db.providers.push({ id: 'openai', model: 'gpt-5', encryptedKey: 'encrypted' })
  fetchMock.mockImplementation(async () => json({ data: [
    { id: 'gpt-5' }, { id: 'gpt-custom', supported_reasoning_efforts: [{ effort: 'low' }, { effort: 'high' }, { effort: 'invalid' }] },
  ] }))
  const path = '/api/providers/openai/model'
  const update = (model: string, reasoningEffort: string | null) => app.inject({ method: 'PUT', url: path, payload: { model, reasoningEffort } })
  const catalog = (await app.inject(`${path}s`)).json()
  expect(catalog.find((item: { id: string }) => item.id === 'gpt-custom').reasoningEfforts).toEqual(['low', 'high'])
  expect((await update('gpt-custom', 'high')).statusCode).toBe(200)
  const provider = () => db.providers.find(item => item.id === 'openai')
  expect(provider()).toMatchObject({ model: 'gpt-custom', reasoningEffort: 'high' })
  expect((await update('gpt-custom', 'medium')).statusCode).toBeGreaterThanOrEqual(400)
  expect(provider()).toMatchObject({ reasoningEffort: 'high' })
  expect((await update('gpt-custom', null)).statusCode).toBe(200)
  expect(provider()).not.toHaveProperty('reasoningEffort')
})

it('lists GPT-6 Astra capabilities and validates, saves and resets its speed', async () => {
  const { app, db, fetchMock } = setup()
  const model = 'gpt-6-astra'
  db.providers.push({ id: 'openai', model, encryptedKey: 'encrypted' })
  fetchMock.mockImplementation(async () => json({ data: [
    { id: model }, { id: 'gpt-6-astra-2026-01-01', supported_reasoning_efforts: [], supported_service_tiers: [] },
  ] }))
  const path = '/api/providers/openai/model'
  const update = (serviceTier: string | null) => app.inject({ method: 'PUT', url: path, payload: { model, reasoningEffort: 'max', serviceTier } })
  const catalog = (await app.inject(`${path}s`)).json()
  expect(catalog).toContainEqual(expect.objectContaining({ id: model, reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'], serviceTiers: ['priority'] }))
  expect(catalog.find((item: { id: string }) => item.id === 'gpt-6-astra-2026-01-01')).not.toHaveProperty('serviceTiers')
  expect((await update('priority')).statusCode).toBe(200)
  const provider = () => db.providers.find(item => item.id === 'openai')
  expect(provider()).toMatchObject({ reasoningEffort: 'max', serviceTier: 'priority' })
  expect((await update('ultrafast')).statusCode).toBeGreaterThanOrEqual(400)
  expect(provider()).toHaveProperty('serviceTier', 'priority')
  expect((await update(null)).statusCode).toBe(200)
  expect(provider()).not.toHaveProperty('serviceTier')
})

it('provides controls for all ten subscription models when the catalog omits capabilities', async () => {
  const { app, chatgptModels } = setup()
  const slugs = ['gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6-astra', 'gpt-6-sol', 'gpt-6-luna', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna']
  chatgptModels.mockResolvedValue(slugs.map(slug => ({ slug, display_name: slug })))
  expect((await app.inject('/api/providers/chatgpt/models')).json()).toEqual(slugs.map(id => ({
    id, name: id, reasoningEfforts: expect.arrayContaining(['low', 'medium', 'high']), serviceTiers: ['fast'],
  })))
})

it.each([
  ['anthropic', 'claude-opus-4-6', 'fast'],
  ['google', 'gemini-3-pro-preview', 'priority'],
  ['opencode', 'claude-opus-4-6', 'fast'],
  ['copilot', 'claude-opus-4-6', 'fast'],
])('exposes and persists model options for %s', async (provider, model, speed) => {
  const { app, db, fetchMock } = setup()
  if (provider !== 'opencode') db.providers.push({ id: provider, model, encryptedKey: 'encrypted' })
  const metadata = { capabilities: { supportedSpeedTiers: [{ id: speed }] } }
  fetchMock.mockImplementation(async (input: URL | string) => {
    if (String(input).endsWith('/copilot_internal/v2/token')) return json({ token: 'temporary-copilot-token' })
    return provider === 'google'
      ? json({ models: [{ ...metadata, name: `models/${model}`, supportedGenerationMethods: ['generateContent'] }] })
      : json({ data: [{ ...metadata, id: model, supported_endpoints: ['/v1/messages'] }] })
  })
  const path = `/api/providers/${provider}/model`
  expect((await app.inject(`${path}s`)).json()).toEqual([expect.objectContaining({
    id: model, reasoningEfforts: expect.arrayContaining(['high']), serviceTiers: [speed],
  })])
  expect((await app.inject({ method: 'PUT', url: path, payload: { model, reasoningEffort: 'high', serviceTier: speed } })).statusCode).toBe(200)
  expect(db.providers.find(item => item.id === provider)).toMatchObject({ model, reasoningEffort: 'high', serviceTier: speed })
})


it.each([
  { model: 'claude-opus-4-6', provider: 'anthropic', tier: 'fast', expected: { thinking: { type: 'adaptive' }, output_config: { effort: 'high' }, speed: 'fast' } },
  { model: 'gemini-3-pro-preview', provider: 'google', tier: 'priority', expected: { generationConfig: { thinkingConfig: { thinkingLevel: 'high' } }, serviceTier: 'priority' } },
] as const)('serializes the settings with the native $provider adapter', async ({ model, provider, tier, expected }) => {
  const requests: unknown[] = []
  const fetch: typeof globalThis.fetch = async (_input, init) => {
    requests.push(JSON.parse(String(init?.body)))
    return provider === 'anthropic'
      ? json({ id: 'msg', type: 'message', role: 'assistant', model, content: [{ type: 'text', text: 'OK' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 2, output_tokens: 1 } })
      : json({ candidates: [{ content: { role: 'model', parts: [{ text: 'OK' }] }, finishReason: 'STOP' }] })
  }
  const sdk = provider === 'anthropic' ? createAnthropic({ apiKey: 'test-key', fetch })(model) : createGoogleGenerativeAI({ apiKey: 'test-key', fetch })(model)
  const result = await generateText({ model: sdk, prompt: 'Test', maxRetries: 0, ...modelRequestOptions(sdk, { reasoningEffort: 'high', serviceTier: tier }) })
  expect(result.text).toBe('OK')
  expect(requests).toHaveLength(1)
  expect(requests[0]).toMatchObject(expected)
})


it('uses catalog capabilities for unknown models and honors explicit opt-outs', async () => {
  const { app, fetchMock } = setup()
  fetchMock.mockResolvedValue(json({ data: [
    { id: 'new-vendor-model', capabilities: { thinkingLevels: [{ level: 'high' }], speedTiers: [{ tier: 'fast' }] } },
    { id: 'new-vendor-default-only', supports: { reasoning: false, speed: false },
      capabilities: { thinkingLevels: ['high'], speedTiers: ['fast'] } },
  ] }))
  expect((await app.inject('/api/providers/opencode/models')).json()).toEqual([
    { id: 'new-vendor-default-only', name: 'new-vendor-default-only' },
    { id: 'new-vendor-model', name: 'new-vendor-model', reasoningEfforts: ['high'], serviceTiers: ['fast'] },
  ])
})


it('rejects a scoped ChatGPT catalog when the account changes during the read', async () => {
  const { app, chatgptModels, chatgptState } = setup()
  chatgptModels.mockImplementationOnce(async () => {
    chatgptState.active = 'account-b'
    return [{ slug: 'old-account-model', display_name: 'Old account model' }]
  })
  const result = await app.inject('/api/providers/chatgpt/models?scope=account-a%3Arevision-a')
  expect(result.statusCode).toBe(409)
  expect(result.headers['cache-control']).toBe('no-store')
  expect(result.body).not.toContain('old-account-model')
  expect((await app.inject('/api/providers/chatgpt/models?scope=account-a%3Arevision-a')).statusCode).toBe(409)
  expect(chatgptModels).toHaveBeenCalledTimes(1)
})
