import { providerContextCapacity, type ContextCapacity } from '../shared/context-capacity.js'
import { copilotSession } from './copilot.js'
import { copilotModels } from './copilot-model.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { apiProviderId, providerId } from '../shared/contracts.js'
import type { WorkspaceService } from './service.js'

import { modelCapabilities, modelServiceTierSchema, reasoningEffortSchema, type ModelServiceTier, type ReasoningEffort } from '../shared/reasoning-effort.js'

type Model = { id: string; name: string; contextCapacity?: ContextCapacity; reasoningEfforts?: readonly ReasoningEffort[]; serviceTiers?: readonly ModelServiceTier[] }
function capacity(provider: z.infer<typeof providerId>, model: string, metadata: unknown) {
  const contextCapacity = providerContextCapacity(provider, model, metadata)
  return contextCapacity.capacityTokens ? { contextCapacity } : {}
}
export function providerModels(app: FastifyInstance, service: WorkspaceService) {
  async function catalog(provider: z.infer<typeof providerId>): Promise<Model[]> {
    if (provider === 'chatgpt') return (await service.chatgpt.models()).map((model) => ({ id: model.slug, name: model.display_name, ...capacity(provider, model.slug, model), ...modelCapabilities(provider, model.slug, model) }))
    const settings = service.store.get().providers.find((item) => item.id === provider)
    if (!settings) throw new Error('Connect this provider in Settings.')
    const storedKey = service.vault.decrypt(settings.encryptedKey)
    if (provider === 'copilot') return (await copilotModels(await copilotSession(storedKey))).map(({ endpoint: _endpoint, ...model }) => model)
    const key = storedKey
    const headers: Record<string, string> = provider === 'anthropic'
      ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' }
      : provider === 'google' ? { 'x-goog-api-key': key } : { Authorization: `Bearer ${key}` }
    const endpoint = provider === 'opencode' ? 'https://opencode.ai/zen/v1/models' : provider === 'openai' ? 'https://api.openai.com/v1/models'
      : provider === 'anthropic' ? 'https://api.anthropic.com/v1/models' : 'https://generativelanguage.googleapis.com/v1beta/models'
    const models: Model[] = []
    let next = ''
    for (let page = 0; page < 20; page++) {
      const url = new URL(endpoint)
      if (next) url.searchParams.set(provider === 'google' ? 'pageToken' : 'after_id', next)
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) })
      if (!response.ok) throw new Error('Could not load the provider catalog. Check the connection and its permissions.')
      const data: unknown = await response.json()
      if (provider === 'google') {
        const result = z.object({ models: z.array(z.object({ name: z.string(), displayName: z.string().optional(), supportedGenerationMethods: z.array(z.string()).optional() }).passthrough()), nextPageToken: z.string().optional() }).parse(data)
        models.push(...result.models.filter((item) => item.supportedGenerationMethods?.includes('generateContent')).map((item) => ({ id: item.name.replace(/^models\//, ''), name: item.displayName || item.name, ...capacity(provider, item.name.replace(/^models\//, ''), item), ...modelCapabilities(provider, item.name.replace(/^models\//, ''), item) })))
        next = result.nextPageToken || ''
      } else {
        const result = z.object({ data: z.array(z.object({ id: z.string(), display_name: z.string().optional(), name: z.string().optional(), capabilities: z.unknown().optional() }).passthrough()), has_more: z.boolean().optional(), last_id: z.string().optional() }).parse(data)
        models.push(...result.data.filter((item) => provider !== 'openai' || /^(gpt-|chatgpt-|o[134](?:-|$))/.test(item.id) && !/(audio|realtime|transcribe|tts|image)/.test(item.id)).map((item) => ({ id: item.id, name: item.display_name || item.name || item.id, ...capacity(provider, item.id, item), ...modelCapabilities(provider, item.id, item) })))
        next = result.has_more ? result.last_id || '' : ''
      }
      if (!next) break
    }
    return [...new Map(models.map((model) => [model.id, model])).values()].sort((a, b) => a.name.localeCompare(b.name))
  }
  function matchesConnection(provider: z.infer<typeof providerId>, scope: string | undefined) {
    if (!scope) return true // Existing API clients can request the current connection.
    if (provider === 'chatgpt') {
      const state = service.chatgpt.state()
      const account = state.accounts.find(item => item.id === state.active && item.connected)
      return !!account && scope === `${account.id}:${account.catalogRevision ?? ''}`
    }
    return scope === service.store.publicProjection().providers.find(item => item.id === provider)?.catalogRevision
  }
  const connectionChanged = 'The provider connection changed. Reopen the model selector.'
  const scopeQuery = z.object({ scope: z.string().max(100).optional() })
  app.get('/api/providers/:provider/models', async (request, reply) => {
    const { provider } = z.object({ provider: providerId }).parse(request.params)
    const { scope } = scopeQuery.parse(request.query)
    reply.header('Cache-Control', 'no-store')
    if (!matchesConnection(provider, scope)) return reply.code(409).send({ error: connectionChanged })
    const models = await catalog(provider)
    if (!matchesConnection(provider, scope)) return reply.code(409).send({ error: connectionChanged })
    return models
  })
  app.put('/api/providers/:provider/model', async (request) => {
    const { provider } = z.object({ provider: providerId }).parse(request.params)
    const { scope } = scopeQuery.parse(request.query)
    if (!matchesConnection(provider, scope)) throw new Error(connectionChanged)
    const { model, reasoningEffort, serviceTier } = z.object({ model: z.string().trim().min(1).max(150), reasoningEffort: reasoningEffortSchema.nullish(), serviceTier: modelServiceTierSchema.nullish() }).parse(request.body)
    if (provider === 'chatgpt') {
      const accountId = service.store.get().activeChatgptAccount
      if (!accountId) throw new Error('Connect a ChatGPT account.')
      await service.chatgpt.select(accountId, model, reasoningEffort, serviceTier, scope)
    } else {
      const id = apiProviderId.parse(provider)
      const option = (await catalog(id)).find((item) => item.id === model)
      if (!option) throw new Error('The model is not available for this provider.')
      if (reasoningEffort && !option.reasoningEfforts?.includes(reasoningEffort)) throw new Error('This model does not support the selected reasoning effort.')
      if (serviceTier && !option.serviceTiers?.includes(serviceTier)) throw new Error('This model does not support the selected speed.')
      await service.store.update((db) => {
        const settings = db.providers.find((item) => item.id === id)
        if (!settings) throw new Error('The provider has disconnected.')
        if (scope && settings.catalogRevision !== scope) throw new Error(connectionChanged)
        if (settings.model !== model || reasoningEffort !== undefined) {
          if (reasoningEffort) settings.reasoningEffort = reasoningEffort
          else delete settings.reasoningEffort
        }
        if (settings.model !== model || serviceTier !== undefined) {
          if (serviceTier) settings.serviceTier = serviceTier
          else delete settings.serviceTier
        }
        settings.model = model
      })
      service.changed()
    }
    return { ok: true }
  })
}
