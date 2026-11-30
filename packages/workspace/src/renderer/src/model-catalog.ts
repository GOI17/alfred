import { useEffect, useState, useSyncExternalStore } from 'react'
import { providerId, type ProviderId, type PublicState } from '../../shared/contracts'
import type { ContextCapacity } from '../../shared/context-capacity'
import type { ModelServiceTier, ReasoningEffort } from '../../shared/reasoning-effort'
import { api, errorMessage } from './api'
import { createReadCache } from './read-cache'

export type CatalogModel = {
  id: string; name: string; connection: ProviderId; contextCapacity?: ContextCapacity
  reasoningEfforts?: ReasoningEffort[]; serviceTiers?: ModelServiceTier[]
}

export function catalogKey(state: PublicState, provider: ProviderId) {
  if (provider === 'chatgpt') {
    const account = state.chatgpt.accounts.find(account => account.id === state.chatgpt.active && account.connected)
    return account && `chatgpt:${account.id}:${account.catalogRevision ?? ''}`
  }
  const item = state.providers.find(item => item.id === provider)
  return item && `${provider}:${item.catalogRevision ?? ''}`
}

export function catalogScope(key: string) {
  const scope = key.slice(key.indexOf(':') + 1)
  return scope ? `?scope=${encodeURIComponent(scope)}` : ''
}

const catalogs = createReadCache(async (key, signal) => {
  const connection = providerId.parse(key.slice(0, key.indexOf(':')))
  const models = await api<Omit<CatalogModel, 'connection'>[]>(`/providers/${connection}/models${catalogScope(key)}`, undefined, undefined, signal)
  return models.map(model => ({ ...model, connection }))
}, 5 * 60_000)

export function retainModelCatalogs(state?: PublicState) {
  catalogs.retain(new Set(state ? providerId.options.flatMap(provider => catalogKey(state, provider) ?? []) : []))
}

export function useModelCatalogPrefetch(state: PublicState | undefined, provider: ProviderId, enabled: boolean) {
  const key = enabled && state ? catalogKey(state, provider) : undefined
  useEffect(() => {
    if (!key) return
    const load = () => { if (!document.hidden) void catalogs.refresh(key) }
    if (typeof window.requestIdleCallback === 'function') {
      const idle = window.requestIdleCallback(load, { timeout: 1000 })
      return () => window.cancelIdleCallback(idle)
    }
    const timer = setTimeout(load, 250)
    return () => clearTimeout(timer)
  }, [key])
}

export function useModelCatalogs(state: PublicState, providers: ProviderId[], enabled = true) {
  const keyList = providers.flatMap(provider => catalogKey(state, provider) ?? []).join(',')
  useSyncExternalStore(catalogs.subscribe, catalogs.snapshot, catalogs.snapshot)
  const keys = keyList ? keyList.split(',') : []
  const entries = keys.map(catalogs.read)
  const models = entries.flatMap(entry => entry?.data ?? [])
  const errors = entries.flatMap(entry => entry?.error ? [errorMessage(entry.error)] : [])
  const waiting = enabled && keys.length > 0 && !models.length && entries.some(entry => !entry || entry.data === undefined && entry.startedAt !== undefined)
  const startedAt = waiting ? Math.min(...entries.map(entry => entry?.startedAt ?? Infinity)) : Infinity
  const [elapsed, setElapsed] = useState<number>()
  useEffect(() => {
    if (!enabled || !keyList) return
    const refresh = () => { for (const key of keyList.split(',')) void catalogs.refresh(key) }
    refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('online', refresh)
    return () => {
      window.removeEventListener('focus', refresh)
      window.removeEventListener('online', refresh)
    }
  }, [enabled, keyList])
  useEffect(() => {
    if (!Number.isFinite(startedAt)) return
    const timer = setTimeout(() => setElapsed(startedAt), Math.max(0, 200 - (Date.now() - startedAt)))
    return () => clearTimeout(timer)
  }, [startedAt])
  return {
    models, waiting, showLoading: waiting && elapsed === startedAt, error: errors.join('; '),
    refreshing: entries.some(entry => entry?.startedAt !== undefined),
    retry: (failedOnly = false) => {
      keys.forEach((key, index) => { if (!failedOnly || entries[index]?.error) void catalogs.refresh(key, true) })
    },
  }
}
