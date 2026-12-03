import { lazy, Suspense, type Dispatch, type SetStateAction } from 'react'
import { MessageSquare, Terminal, Globe, ClipboardList, Maximize2, Minimize2, Plus, X, Minus, ChevronUp } from './components/ui/icon'
import type { Conversation, Layout, Pane, PublicState } from '../../shared/contracts'
import { panes } from '../../shared/contracts'
import { ChatStudio } from './chat-studio'
import { Button } from './components/ui/button'
import { useUI } from './ui-preferences'
import './assets/panel-content.css'

const TerminalPanel = lazy(() => import('./terminal-panel').then((module) => ({ default: module.TerminalPanel })))
const BrowserPanel = lazy(() => import('./browser-panel').then((module) => ({ default: module.BrowserPanel })))
const DelegatedWorkPanel = lazy(() => import('./delegated-work-panel').then(module => ({ default: module.DelegatedWorkPanel })))
export type ToolKind = Exclude<Pane['kind'], 'chat'>
export type ToolVisibility = Record<ToolKind, boolean>
export const paneLabels = { chat: 'Conversation', terminal: 'Terminal', browser: 'Browser', git: 'Delegated work' }
export const paneIcons = { chat: MessageSquare, terminal: Terminal, browser: Globe, git: ClipboardList }
export function replaceNode(layout: Layout, id: string, replacement: Layout): Layout {
  if (layout.id === id) return replacement
  if (layout.type === 'pane') return layout
  return { ...layout, children: [replaceNode(layout.children[0], id, replacement), replaceNode(layout.children[1], id, replacement)] }
}
export function removePane(layout: Layout, id: string): Layout {
  if (layout.type === 'pane') return layout
  if (layout.children[0].id === id) return layout.children[1]
  if (layout.children[1].id === id) return layout.children[0]
  return { ...layout, children: [removePane(layout.children[0], id), removePane(layout.children[1], id)] }
}
export function PanelLayout({ chatOptions, pinnedIds, workspaceName, onActiveChatChange, floatingIds, setFloatingIds, mobile, conversation, state, active, setActive, update, settings, visible, toggle, maximized, maximize, addTerminal, busy, workConversation, gitDetailsRequest, onOpenGit }: {
  chatOptions: Conversation[]
  pinnedIds: ReadonlySet<string>
  workspaceName?: string
  onActiveChatChange?: (id: string) => void
  floatingIds?: string[]
  setFloatingIds?: Dispatch<SetStateAction<string[]>>
  mobile: boolean
  conversation: Conversation
  state: PublicState
  active: string
  setActive: (id: string) => void
  update: (layout: Layout) => void
  settings: () => void
  visible: ToolVisibility
  toggle: (kind: ToolKind) => void
  maximized: ToolKind | null
  maximize: (kind: ToolKind) => void
  addTerminal: () => void
  busy: boolean
  workConversation: Conversation
  gitDetailsRequest?: { id: string }
  onOpenGit: (id: string) => void
}) {
  const { t } = useUI()
  // The inspector is available even during approvals, without changing the saved layout.
  const leaves = panes(conversation.layout).filter(pane => pane.kind !== 'git' && (!mobile || pane.kind === 'chat'))
  const workIsGit = !workConversation.workspaceGroupId && state.projects.some(project => project.id === workConversation.projectId && project.kind === 'git')
  const terminals = leaves.filter((pane) => pane.kind === 'terminal')
  const selectedTerminal = terminals.find((pane) => pane.id === active)?.id || terminals[0]?.id
  const terminalMinimized = !visible.terminal
  function content(pane: Pane) {
    return <Suspense fallback={<p className="muted">Opening tool…</p>}>
      {pane.kind === 'chat' ? <ChatStudio chatOptions={chatOptions} pinnedIds={pinnedIds} workspaceName={workspaceName} onOpenGit={onOpenGit} onActiveChatChange={onActiveChatChange} floatingIds={floatingIds} setFloatingIds={setFloatingIds} conversation={conversation} state={state} agent={state.agents[conversation.id]} settings={settings} />
        : pane.kind === 'terminal' ? <TerminalPanel conversationId={conversation.id} paneId={pane.id} />
        : <BrowserPanel endpoint={`/conversations/${conversation.id}/browser/${pane.id}`} active={visible.browser && (maximized === null || maximized === 'browser') && (leaves.find((item) => item.kind === 'browser' && item.id === active) || leaves.find((item) => item.kind === 'browser'))?.id === pane.id} />}
    </Suspense>
  }
  const label = (kind: ToolKind) => kind === 'git' ? t('Delegated work', 'Trabajo delegado') : paneLabels[kind]
  function controls(kind: ToolKind) {
    const minimized = kind === 'terminal' && terminalMinimized
    return <div className="tool-dock-actions">
      <Button variant="ghost" size="icon" aria-label={`${maximized === kind ? t('Restore', 'Restaurar') : t('Maximize', 'Maximizar')} ${label(kind)}`} aria-pressed={maximized === kind} onClick={() => {
        if (minimized) toggle(kind)
        maximize(kind)
      }}>
        {maximized === kind ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
      </Button>
      <Button variant="ghost" size="icon" aria-label={kind === 'terminal' ? (minimized ? 'Expand Terminal' : 'Minimize Terminal') : `${t('Hide', 'Ocultar')} ${label(kind)}`} aria-expanded={kind === 'terminal' ? !minimized : undefined} onClick={() => toggle(kind)}>
        {minimized ? <ChevronUp size={15} /> : <Minus size={15} />}
      </Button>
    </div>
  }
  return <div className="tool-workspace" data-maximized={maximized || ''}>
    <div className="tool-workspace-upper" hidden={maximized === 'terminal'}>
      <div className="tool-chat-area" hidden={maximized !== null}>
        {leaves.filter((pane) => pane.kind === 'chat').map((pane) => <section key={pane.id} className="pane-content" data-pane-id={pane.id} onFocusCapture={() => setActive(pane.id)}>{content(pane)}</section>)}
      </div>
      {(['browser'] as const).map((kind) => {
        const toolPanes = leaves.filter((pane) => pane.kind === kind)
        if (!toolPanes.length) return null
        return <section key={kind} className="tool-side-dock" aria-label={label(kind)} hidden={!visible[kind] || (maximized !== null && maximized !== kind)}>
          <div className="tool-dock-heading"><span>{label(kind)}</span>{controls(kind)}</div>
          {toolPanes.length > 1 && <div className="tool-tabs" aria-label={`Sessions for ${label(kind)}`}>
            {toolPanes.map((pane, index) => <button key={pane.id} onClick={() => setActive(pane.id)} aria-pressed={(toolPanes.find((item) => item.id === active) || toolPanes[0]).id === pane.id}>{label(kind)} {index + 1}</button>)}
          </div>}
          {toolPanes.map((pane) => <div key={pane.id} className="pane-content tool-session" data-pane-id={pane.id} hidden={(toolPanes.find((item) => item.id === active) || toolPanes[0]).id !== pane.id}>{content(pane)}</div>)}
        </section>
      })}
      <section className="tool-side-dock" aria-label={label('git')} hidden={!visible.git || (maximized !== null && maximized !== 'git')}>
        <div className="tool-dock-heading"><span>{label('git')}</span>{controls('git')}</div>
        <div className="pane-content tool-session"><Suspense fallback={<p className="muted">{t('Opening tool…', 'Abriendo herramienta…')}</p>}>
          <DelegatedWorkPanel key={workConversation.id} conversation={workConversation} agent={state.agents[workConversation.id]} active={visible.git && (maximized === null || maximized === 'git')} isGit={workIsGit} provider={state.providers.find(item => item.id === workConversation.lastProvider)?.id ?? state.providers[0]?.id} gitDetailsRequest={gitDetailsRequest?.id === workConversation.id ? gitDetailsRequest : undefined} />
        </Suspense></div>
      </section>
    </div>
    {terminals.length > 0 && <section className="terminal-dock" aria-label="Terminal" data-minimized={terminalMinimized} hidden={maximized !== null && maximized !== 'terminal'}>
      <div className="tool-dock-heading">
        <div className="tool-tabs" role="tablist" aria-label="Terminals">
          {terminals.map((pane, index) => <div className="terminal-tab" key={pane.id}>
            <button role="tab" id={`tab-${pane.id}`} aria-controls={`session-${pane.id}`} aria-selected={selectedTerminal === pane.id} onClick={() => {
              setActive(pane.id)
              if (terminalMinimized) toggle('terminal')
            }} onKeyDown={(event) => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
              event.preventDefault()
              const next = event.key === 'Home' ? 0 : event.key === 'End' ? terminals.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + terminals.length) % terminals.length
              setActive(terminals[next].id)
              document.getElementById(`tab-${terminals[next].id}`)?.focus()
            }}>Terminal {index + 1}</button>
            <Button variant="ghost" size="icon" disabled={busy} aria-label={`Close terminal ${index + 1}`} onClick={() => {
              if (selectedTerminal === pane.id) setActive(terminals.find((item) => item.id !== pane.id)?.id || leaves.find((item) => item.kind === 'chat')!.id)
              update(removePane(conversation.layout, pane.id))
            }}><X size={13} /></Button>
          </div>)}
        </div>
        <Button variant="ghost" size="icon" disabled={busy || leaves.length >= 8} aria-label="New terminal tab" onClick={addTerminal}><Plus size={15} /></Button>
        {controls('terminal')}
      </div>
      {/* Keep xterm and its PTY connection mounted while the dock is minimized. */}
      {terminals.map((pane) => <div key={pane.id} id={`session-${pane.id}`} role="tabpanel" aria-labelledby={`tab-${pane.id}`} className="pane-content tool-session" data-pane-id={pane.id} hidden={terminalMinimized || selectedTerminal !== pane.id}>{content(pane)}</div>)}
    </section>}
  </div>
}
