// In-memory cache for read-only resources. Refreshes never hide a previous result.
export type CachedRead<T> = { data?: T; error?: unknown; startedAt?: number; updatedAt?: number }

export function createReadCache<T>(load: (key: string, signal: AbortSignal) => Promise<T>, ttl: number) {
  const entries = new Map<string, { value: CachedRead<T>; request?: AbortController }>()
  const listeners = new Set<() => void>()
  let revision = 0
  function publish() {
    revision++
    for (const listener of listeners) listener()
  }
  async function refresh(key: string, force = false) {
    const previous = entries.get(key)
    if (previous?.request) return
    const updatedAt = previous?.value.updatedAt
    if (!force && updatedAt !== undefined && Date.now() - updatedAt < ttl) return
    const request = new AbortController()
    const entry: { value: CachedRead<T>; request: AbortController } = {
      value: { data: previous?.value.data, updatedAt, startedAt: Date.now() }, request,
    }
    entries.set(key, entry)
    publish()
    try {
      const data = await load(key, request.signal)
      if (entries.get(key) !== entry) return
      entries.set(key, { value: { data, updatedAt: Date.now() } })
    } catch (error) {
      if (entries.get(key) !== entry) return
      entries.set(key, { value: { data: entry.value.data, updatedAt, error } })
    }
    publish()
  }
  function retain(keys: ReadonlySet<string>) {
    let changed = false
    for (const [key, entry] of entries) {
      if (keys.has(key)) continue
      entries.delete(key)
      entry.request?.abort()
      changed = true
    }
    if (changed) publish()
  }
  return {
    refresh, retain,
    read: (key: string) => entries.get(key)?.value,
    snapshot: () => revision,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}
