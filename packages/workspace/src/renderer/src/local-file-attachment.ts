export type LocalAttachment = { path: string; revision: number }
type Listener = (file: LocalAttachment) => void
const listeners = new Map<string, Set<Listener>>()
export function attachLocalFile(conversationId: string, file: LocalAttachment) {
  listeners.get(conversationId)?.forEach(listener => listener(file))
}
export function onLocalFileAttached(conversationId: string, listener: Listener) {
  const current = listeners.get(conversationId) ?? new Set<Listener>()
  current.add(listener); listeners.set(conversationId, current)
  return () => { current.delete(listener); if (!current.size) listeners.delete(conversationId) }
}
