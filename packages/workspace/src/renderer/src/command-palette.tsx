import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Globe, FolderOpen, Folder, GitBranch, GitFork, MessageSquare, MessageSquarePlus, MousePointer2, PanelLeft, Search, Settings, Smartphone, Terminal } from './components/ui/icon'
import { Dialog } from './components/ui/dialog'
import { useUI } from './ui-preferences'
import './assets/file-search.css'

import type { WorkspaceCommand } from './command-registry'
export type { WorkspaceCommand } from './command-registry'

const actionIcons = {
  'new-chat': MessageSquarePlus, 'add-space': Folder, settings: Settings,
  sidebar: PanelLeft, files: FolderOpen, terminal: Terminal, browser: Globe,
  git: GitBranch, 'new-terminal': Terminal, 'new-worktree': GitFork, phone: Smartphone,
} as const
function iconFor(command: WorkspaceCommand) {
  if (command.icon) return command.icon
  if (command.id in actionIcons) return actionIcons[command.id as keyof typeof actionIcons]
  if (command.id.startsWith('search-')) return Search
  if (command.id.startsWith('space-')) return FolderOpen
  if (command.id.startsWith('tree-')) return GitBranch
  if (command.id.startsWith('chat-')) return MessageSquare
  return MousePointer2
}

const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

export default function CommandPalette({ commands, close }: { commands: WorkspaceCommand[]; close: () => void }) {
  const { t } = useUI()
  const input = useRef<HTMLInputElement>(null)
  const id = useId()
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const indexed = useMemo(() => commands.map(command => ({ command, label: normalize(command.label) })), [commands])
  const results = useMemo(() => {
    const words = normalize(query).split(/\s+/).filter(Boolean)
    return indexed.filter(item => words.every(word => item.label.includes(word))).map(item => item.command)
  }, [indexed, query])
  useEffect(() => { document.getElementById(`${id}-${selected}`)?.scrollIntoView({ block: 'nearest' }) }, [id, selected, query])
  function run(command: WorkspaceCommand) {
    if (command.disabled) return
    // Release the modal without losing user activation for native file pickers.
    flushSync(close)
    command.run()
  }
  return <Dialog open onClose={close} onOpenAutoFocus={event => { event.preventDefault(); input.current?.focus() }} title={t('Command palette', 'Paleta de comandos')} description={t('Workspace and current view actions. ↑ ↓ to navigate, Enter to run.', 'Acciones del espacio y de la vista actual. ↑ ↓ para navegar, Enter para ejecutar.')}>
    <input ref={input} className="file-search-input" role="combobox" aria-label={t('Search commands', 'Buscar comandos')} aria-autocomplete="list" aria-expanded aria-controls={id} aria-activedescendant={results[selected] ? `${id}-${selected}` : undefined} placeholder={t('Search commands…', 'Buscar comandos…')} value={query} onChange={event => { setQuery(event.target.value); setSelected(0) }} onKeyDown={event => {
      if (event.nativeEvent.isComposing) return
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); if (results.length) setSelected(value => (value + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length) }
      if (event.key === 'Enter') { event.preventDefault(); if (!event.repeat && results[selected]) run(results[selected]) }
    }} />
    <div className="file-search-results" id={id} role="listbox" aria-label={t('Commands', 'Comandos')}>
      {results.map((command, index) => { const Icon = iconFor(command); return <div key={command.id} id={`${id}-${index}`} role="option" aria-selected={selected === index} aria-disabled={command.disabled || undefined} className="file-search-result command-palette-option" style={command.disabled ? { opacity: 0.45 } : undefined} onMouseDown={event => event.preventDefault()} onClick={() => run(command)}><Icon aria-hidden="true" size={16} /><span>{command.label}{command.disabled && ` — ${t('Unavailable', 'No disponible')}`}</span></div> })}
    </div>
    <p className="muted" role="status">{results.length ? t(`${results.length} commands`, `${results.length} comandos`) : t('No commands found.', 'No se encontraron comandos.')}</p>
  </Dialog>
}
