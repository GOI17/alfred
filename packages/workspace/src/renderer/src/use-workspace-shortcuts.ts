import { useEffect, useEffectEvent } from 'react'

type Shortcuts = {
  authenticated: boolean
  addTerminal: () => void
  newConversation: () => void
  nextPane: () => boolean
  search: () => void
  togglePalette: () => void
}

export function useWorkspaceShortcuts({ authenticated, addTerminal, newConversation, nextPane, search, togglePalette }: Shortcuts) {
  const paneShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === '%' || event.key === '"') { event.preventDefault(); addTerminal() }
    if (event.key === 'c') { event.preventDefault(); newConversation() }
    if (event.key === 'o' && nextPane()) event.preventDefault()
  })
  const globalShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (!authenticated || !(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== 'p' || event.isComposing) return
    if (!event.shiftKey && (event.repeat || document.querySelector('[role="dialog"]'))) return
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat) { if (event.shiftKey) togglePalette(); else search() }
  })
  useEffect(() => {
    let prefix = false
    let timer: ReturnType<typeof setTimeout>
    const handler = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.key.toLowerCase() === 'b') {
        event.preventDefault()
        prefix = true
        clearTimeout(timer)
        timer = setTimeout(() => { prefix = false }, 1500)
        return
      }
      if (prefix) { prefix = false; paneShortcut(event) }
      globalShortcut(event)
    }
    window.addEventListener('keydown', handler, true)
    return () => { clearTimeout(timer); window.removeEventListener('keydown', handler, true) }
  }, [])
}
