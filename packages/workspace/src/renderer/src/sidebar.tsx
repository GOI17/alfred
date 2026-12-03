import { useEffect, useRef, useState, type ReactNode, type CSSProperties } from 'react'
import { Folder, Plus, Settings2, X, PanelLeftClose, Pin, RefreshCw, PauseIcon, ErrorIcon, Check, OfflineIcon, ProjectIcon, type WorkspaceIcon } from './components/ui/icon'
import type { Conversation, Project, PublicState } from '../../shared/contracts'
import { Button } from './components/ui/button'
import { ProviderLogo } from './components/provider-logo'
import { ProjectGroups, type ProjectGroup } from './project-groups'
import { ProjectActions } from './components/project-actions'
import { hasUnseenCompletion } from './agent-completion'
import { WorkspaceAgentSummary } from './workspace-agent-summary'
import { useUI } from './ui-preferences'
import { SidebarResizer } from './sidebar-resizer'
import { CodexHistorySidebar, type CodexScope } from './codex-history-sidebar'
import type { CodexThread } from '../../shared/codex-history'
import './assets/spaces.css'

const spaceColors = ['#203e30', '#253b59', '#50334f', '#51402c', '#29494c']
function spaceIndex(id: string) {
  let hash = 0
  for (const character of id) hash = (hash * 31 + character.charCodeAt(0)) >>> 0
  return hash
}
function spaceColor(id: string) { return spaceColors[spaceIndex(id) % spaceColors.length] }
function calendarDay(time: number) {
  const date = new Date(time)
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000
}
function lastActivity(item: Conversation) {
  return [item.createdAt, ...item.messages.map((message) => message.createdAt)].reduce((latest, value) => {
    const time = Date.parse(value)
    return Number.isFinite(time) ? Math.max(latest, time) : latest
  }, -Infinity)
}
export function Sidebar({ state, project, conversation, workspacePath, connected, mobileOpen, selectProject, selectConversation, addSpace, choosingSpace, closeChooser, addProject, addConversation, removeProject, removeConversation, settings, close, desktopToggle, projectGroups, activeGroup, selectGroup, saveGroup, inScope, isProjectChat, canAddConversation, pinnedIds, togglePin, codexScope, codexThreadId, openCodexThread }: {
  codexScope?: CodexScope; codexThreadId?: string; openCodexThread: (thread: CodexThread) => void
  pinnedIds: ReadonlySet<string>; togglePin: (id: string) => void
  projectGroups: ProjectGroup[]; activeGroup?: ProjectGroup; selectGroup: (id: string) => void; saveGroup: (group: ProjectGroup) => Promise<boolean>
  inScope: (chat: Conversation) => boolean; isProjectChat: (chat: Conversation) => boolean; canAddConversation: boolean
  desktopToggle?: ReactNode
  state: PublicState; project?: Project; conversation?: Conversation; workspacePath: string; connected: boolean; mobileOpen: boolean
  selectProject: (id: string) => void; selectConversation: (id: string) => void;
  addSpace: () => void; choosingSpace: boolean; closeChooser: () => void; addProject: () => void; addConversation: () => void; removeProject: () => void
  removeConversation: (id: string) => void; settings: () => void; close: () => void
}) {
  const { t } = useUI()
  const conversationList = useRef<HTMLElement>(null)
  useEffect(() => {
    const list = conversationList.current
    const row = list?.querySelector<HTMLElement>('.conversation-row[data-active="true"]')
    if (!list || !row) return
    const bounds = list.getBoundingClientRect()
    const item = row.getBoundingClientRect()
    // Scroll only the list, without moving the canvas or stealing composer focus.
    if (item.top < bounds.top) list.scrollTop += item.top - bounds.top
    else if (item.bottom > bounds.bottom) list.scrollTop += item.bottom - bounds.bottom
  }, [conversation?.id, mobileOpen])
  const [mobile, setMobile] = useState(() => matchMedia('(max-width: 700px)').matches)
  const [today, setToday] = useState(() => calendarDay(Date.now()))
  useEffect(() => {
    const update = () => setToday(calendarDay(Date.now()))
    const timer = window.setInterval(update, 30000)
    window.addEventListener('focus', update)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', update) }
  }, [])
  useEffect(() => {
    const query = matchMedia('(max-width: 700px)')
    const update = () => setMobile(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  const projectState = { ...state, conversations: state.conversations.filter(isProjectChat) }
  const projectNames = new Map(state.projects.map((item) => [item.id, item.name]))
  const groupNames = new Map(projectGroups.map((group) => [group.id, group.name]))
  const spaceName = (item: Conversation) => (item.workspaceGroupId && groupNames.get(item.workspaceGroupId)) || projectNames.get(item.projectId)
  const conversations = state.conversations.filter((item) => inScope(item) && (activeGroup || item.projectId === project?.id && item.workspacePath === workspacePath))
  const pinnedConversations = state.conversations.filter((item) => pinnedIds.has(item.id) && spaceName(item))
  const groups: { key: string; label: string; items: Conversation[] }[] = [
    { key: 'pinned', label: t('Pinned', 'Fijadas'), items: [] },
    { key: 'today', label: t('Today', 'Hoy'), items: [] },
    { key: 'yesterday', label: t('Yesterday', 'Ayer'), items: [] },
    { key: 'week', label: t('Last 7 days', 'Últimos 7 días'), items: [] },
    { key: 'older', label: t('Older', 'Anteriores'), items: [] },
  ]
  const visibleConversations = [...pinnedConversations, ...conversations.filter((item) => !pinnedIds.has(item.id))]
  visibleConversations.map((item) => ({ item, time: lastActivity(item) })).sort((a, b) => (b.time - a.time) || a.item.id.localeCompare(b.item.id)).forEach(({ item, time }) => {
    const age = today - calendarDay(time)
    groups[pinnedIds.has(item.id) ? 0 : age <= 0 ? 1 : age === 1 ? 2 : age < 7 ? 3 : 4].items.push(item)
  })
  function historyStatus(chat: Conversation) {
    const current = state.agents[chat.id]?.status || 'idle'
    if (current === 'idle' && !hasUnseenCompletion(chat)) return null
    const status = !connected ? 'offline' : current === 'idle' ? 'done' : current
    const [Indicator, label] = ({
      running: [RefreshCw, t('Working', 'Trabajando')],
      waiting: [PauseIcon, t('Awaiting approval', 'Esperando aprobación')],
      error: [ErrorIcon, t('Error', 'Error')],
      done: [Check, t('Done', 'Finalizado')],
      offline: [OfflineIcon, t('Offline', 'Sin conexión')],
    } satisfies Record<typeof status, [WorkspaceIcon, string]>)[status]
    return <small className="conversation-status" data-status={status}><Indicator size={12} /> {label}</small>
  }
  const sidebarStyle: CSSProperties & { '--space-color': string } = { '--space-color': spaceColor(activeGroup?.id || project?.id || '') }
  return <>
    <button className="sidebar-scrim" data-open={mobileOpen} aria-label={t('Close sidebar', 'Cerrar barra lateral')} onClick={close} />
    <aside className="sidebar" style={sidebarStyle} data-open={mobileOpen} inert={mobile && !mobileOpen} aria-hidden={mobile && !mobileOpen}>
      <div className="brand"><span className="space-brand-mark" aria-hidden="true">a.</span><span>alfred</span>
        <Button variant="ghost" size="icon" onClick={settings} aria-label={t('Settings', 'Ajustes')} title={t('Settings', 'Ajustes')}><Settings2 size={16} /></Button>
        <span className="mobile-only"><Button variant="ghost" size="icon" onClick={close} aria-label={t('Close sidebar', 'Cerrar barra lateral')}><PanelLeftClose size={18} /></Button></span>
      </div>
      <div className="space-content" key={activeGroup?.id || project?.id || 'empty'}>
        {activeGroup || project || pinnedConversations.length ? <>
          {(activeGroup || project) && <div className="project-heading"><div className="space-overview-trigger" title={activeGroup?.name || project?.name}><span>{activeGroup?.name || project?.name}</span></div>{!activeGroup && <ProjectActions removeProject={removeProject} />}</div>}

          {(activeGroup || project) && <button type="button" className="new-conversation" disabled={!canAddConversation} onClick={addConversation}>
            <Plus size={16} />
            <span className="new-conversation-label">{t('New conversation', 'Nueva conversación')}</span>
          </button>}
          <div className="spaces-heading"><span>{t('Conversations', 'Conversaciones')}</span><span>{conversations.length}</span></div>
          <nav ref={conversationList} className="conversation-list" aria-label={t('Conversations', 'Conversaciones')}>
            {groups.filter((group) => group.items.length > 0).map((group) => <section key={group.key} aria-label={group.label} data-conversation-group={group.key}>
              <h3 className="spaces-heading" style={{ margin: '16px 0 6px', fontSize: 11, fontWeight: 600, letterSpacing: '.06em', textTransform: 'uppercase' }}>{group.label}</h3>
              {group.items.map((item) => <div key={item.id} className="conversation-row" data-active={conversation?.id === item.id}>
                <button onClick={() => selectConversation(item.id)} aria-current={conversation?.id === item.id ? 'page' : undefined} title={item.title}>
                  <ProviderLogo provider={item.lastProvider} />
                  <span className="conversation-summary"><span>{item.title}</span>{pinnedIds.has(item.id) && !conversations.includes(item) && <small className="conversation-status">{spaceName(item)}</small>}{historyStatus(item)}</span>
                </button>
                <Button variant="ghost" size="icon" aria-pressed={pinnedIds.has(item.id)} aria-label={`${pinnedIds.has(item.id) ? t('Unpin', 'Desfijar') : t('Pin', 'Fijar')} ${item.title}`} onClick={() => togglePin(item.id)}><Pin size={13} /></Button>
                <Button variant="ghost" size="icon" onClick={() => removeConversation(item.id)} aria-label={`${t('Delete conversation', 'Eliminar conversación')} ${item.title}`}><X size={13} /></Button>
              </div>)}
            </section>)}
            {!conversations.length && <p className="sidebar-empty">{!activeGroup && pinnedConversations.length ? t('No conversations in this worktree yet.', 'Todavía no hay conversaciones en este worktree.') : t('No conversations yet.', 'Todavía no hay conversaciones.')}</p>}
          </nav>
          {codexScope && <CodexHistorySidebar key={JSON.stringify(codexScope)} scope={codexScope} selected={codexThreadId} open={openCodexThread} />}
        </> : <button className="project-item" onClick={addSpace}><Folder size={18} /><span>{t('Your first space', 'Tu primer espacio')}</span></button>}
      </div>
      {!connected && <p className="sidebar-connection" role="status">{t('Reconnecting…', 'Reconectando…')}</p>}
      <ProjectGroups groups={projectGroups} active={activeGroup} selectGroup={selectGroup} saveGroup={saveGroup} choosingSpace={choosingSpace} closeChooser={closeChooser} addProject={addProject} addSpace={addSpace} projects={state.projects} current={project?.id} selectProject={selectProject} renderProject={(item, active, open) => (
        <WorkspaceAgentSummary key={item.id} state={projectState} connected={connected} projectId={item.id} label={item.name} selectConversation={selectConversation} dock>
          <button type="button" className="space-icon" data-active={active} aria-pressed={active} aria-label={item.name} onClick={open}>
            <ProjectIcon size={20} />
            <span className="space-initial" aria-hidden="true">{item.name.slice(0, 1).toUpperCase()}</span>
          </button>
        </WorkspaceAgentSummary>
      )} />
    </aside>
    <div className="sidebar-edge">
      <SidebarResizer />
      {desktopToggle}
    </div>
  </>
}
