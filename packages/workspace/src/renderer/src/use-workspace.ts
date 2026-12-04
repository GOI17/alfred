import { applyStateDelta, type StateDelta } from '../../shared/state-delta'
import { useCallback, useEffect, useState } from 'react'
import type { PublicState } from '../../shared/contracts'
import { retainModelCatalogs } from './model-catalog'
import { retainWorktreeCatalogs } from './worktree-catalog'
import { api, errorMessage, localWorkspaceRuntime } from './api'
import { useCompletionReading } from './agent-completion'

export function useWorkspace() {
  const local = localWorkspaceRuntime()
  const [loadError, setLoadError] = useState('')
  const [state, setState] = useState<PublicState>()
  const [authenticated, setAuthenticated] = useState<boolean>()
  const [streamGeneration, setStreamGeneration] = useState(0)
  const [connected, setConnected] = useState(false)
  // Reading detection is installed once for the whole workspace, only with loaded state.
  useCompletionReading(state!, connected && !!state)
  const refresh = useCallback(async () => {
    const next = await api<PublicState>('/state')
    retainModelCatalogs(next)
    retainWorktreeCatalogs(next)
    setState(next)
    setAuthenticated(true)
    setLoadError('')
    if (local) setConnected(true)
  }, [local])
  useEffect(() => {
    const reload = () => { void refresh().catch((error) => {
      retainModelCatalogs(); retainWorktreeCatalogs(); setAuthenticated(false)
      if (local) { setConnected(false); setLoadError(errorMessage(error)) }
    }) }
    const unsubscribe = local?.subscribe(reload)
    reload()
    return unsubscribe
  }, [refresh, local])
  useEffect(() => {
    if (!authenticated || local) return
    let revision = 0
    let current: PublicState | undefined
    const events = new EventSource('/api/events?incremental=1')
    events.addEventListener('state', (event) => {
      current = JSON.parse(event.data) as PublicState
      revision = Number(event.lastEventId)
      retainModelCatalogs(current)
      retainWorktreeCatalogs(current)
      setState(current)
      setConnected(true)
    })
    events.addEventListener('patch', (event) => {
      const patch = JSON.parse(event.data) as { base: number; revision: number; delta?: StateDelta }
      if (!current || patch.base !== revision) {
        // Never apply a delta to the wrong baseline; reconnect for a snapshot.
        events.close()
        setConnected(false)
        setStreamGeneration(value => value + 1)
        return
      }
      revision = patch.revision
      if (patch.delta) {
        current = applyStateDelta(current, patch.delta)
        if ('value' in patch.delta || ('fields' in patch.delta && (patch.delta.fields.providers || patch.delta.fields.chatgpt))) retainModelCatalogs(current)
        if ('value' in patch.delta || ('fields' in patch.delta && (patch.delta.fields.projects || patch.delta.fields.worktreeVersion))) retainWorktreeCatalogs(current)
        setState(current)
      }
      setConnected(true)
    })
    events.onerror = () => setConnected(false)
    // After offline suspension, do not wait for the browser's SSE retry timer.
    const reconnect = () => {
      events.close()
      setConnected(false)
      setStreamGeneration(value => value + 1)
    }
    window.addEventListener('online', reconnect)
    return () => {
      window.removeEventListener('online', reconnect)
      events.close()
    }
  }, [authenticated, streamGeneration, local])
  return { state, authenticated, connected, refresh, loadError }
}
