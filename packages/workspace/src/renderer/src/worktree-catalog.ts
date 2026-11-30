import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { Project, PublicState, Worktree } from '../../shared/contracts'
import { api } from './api'
import { createReadCache } from './read-cache'

const treeKey = (id: string, version: number) => `${version}:${id}`
const trees = createReadCache((key, signal) => {
  const id = key.slice(key.indexOf(':') + 1)
  return api<Worktree[]>(`/projects/${encodeURIComponent(id)}/worktrees`, undefined, undefined, signal)
}, 15_000)

export function retainWorktreeCatalogs(state?: PublicState) {
  trees.retain(new Set(state?.projects.map(project => treeKey(project.id, state.worktreeVersion))))
}

export function useWorktreeCatalogs(projects: Project[], version: number) {
  const keyList = JSON.stringify(projects.map(project => [project.id, treeKey(project.id, version)]))
  const keys: [string, string][] = useMemo(() => JSON.parse(keyList), [keyList])
  const revision = useSyncExternalStore(trees.subscribe, trees.snapshot)
  useEffect(() => {
    const refresh = () => { for (const [, key] of keys) void trees.refresh(key) }
    refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('online', refresh)
    return () => {
      window.removeEventListener('focus', refresh)
      window.removeEventListener('online', refresh)
    }
  }, [keys])
  return useMemo(() => {
    const entries = keys.map(([projectId, key]) => ({ projectId, entry: trees.read(key) }))
    return {
      values: entries.flatMap(({ projectId, entry }) => (entry?.data ?? []).map(tree => ({ projectId, tree }))),
      loading: entries.some(({ entry }) => !entry || entry.data === undefined && entry.startedAt !== undefined),
      error: entries.some(({ entry }) => !!entry?.error),
    }
  }, [keys, revision])
}
