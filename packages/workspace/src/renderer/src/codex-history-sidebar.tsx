import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import AtlassianButton from '@atlaskit/button/new'
import DropdownMenu, { DropdownItem, DropdownItemCheckbox, DropdownItemCheckboxGroup, DropdownItemGroup } from '@atlaskit/dropdown-menu'
import type { CodexMessage, CodexThread, CodexThreadPage, CodexTranscriptPage } from '../../shared/codex-history'
import type { Project, Worktree } from '../../shared/contracts'
import { useCodexHistoryPreferences } from './codex-history-preferences'
import { api, errorMessage } from './api'
import { Button } from './components/ui/button'
import { ChevronDown, Ellipsis, RefreshCw } from './components/ui/icon'
import { ProviderLogo } from './components/provider-logo'
import { MessageList, type DisplayMessage } from './chat-messages'
import { MessageNavigation } from './message-navigation'
import { useUI } from './ui-preferences'
import './assets/codex-history.css'

type Page<T> = { items: T[]; nextCursor: string | null }
type Request = { cursor: string | null }
const firstRequest: Request = { cursor: null }
const listPage = (path: string, signal: AbortSignal): Promise<Page<CodexThread>> =>
  api<CodexThreadPage>(path, undefined, 'GET', signal).then(({ threads, nextCursor }) => ({ items: threads, nextCursor }))
const transcriptPage = (path: string, signal: AbortSignal): Promise<Page<CodexMessage>> =>
  api<CodexTranscriptPage>(path, undefined, 'GET', signal).then(({ messages, nextCursor }) => ({ items: messages, nextCursor }))

// Key callers by filter or thread ID so switching views clears old pages and cancels requests.
function usePages<T>(path: string, load: (path: string, signal: AbortSignal) => Promise<Page<T>>) {
  const [request, setRequest] = useState(firstRequest)
  const [result, setResult] = useState<{ request: Request; items: T[]; nextCursor: string | null; error?: string }>()
  useEffect(() => {
    const controller = new AbortController()
    const url = request.cursor === null ? path : `${path}${path.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(request.cursor)}`
    void load(url, controller.signal).then(page => {
      if (controller.signal.aborted) return
      setResult(previous => ({ request, nextCursor: page.nextCursor, items: request.cursor === null ? page.items : [...(previous?.items ?? []), ...page.items] }))
    }).catch(error => {
      if (controller.signal.aborted) return
      setResult(previous => ({ request, items: previous?.items ?? [], nextCursor: null, error: errorMessage(error) }))
    })
    return () => controller.abort()
  }, [path, load, request])
  const busy = result?.request !== request
  return {
    items: result?.items ?? [], busy, error: busy ? undefined : result?.error,
    hasMore: result?.nextCursor != null,
    more: () => { if (!busy && result?.nextCursor != null) setRequest({ cursor: result.nextCursor }) },
    retry: () => setRequest({ ...request }),
  }
}

export type CodexScope = { projectId: string; workspacePath: string }
const query = (scope: CodexScope) => new URLSearchParams(scope).toString()

export function useCodexConversation(project: Project | undefined, workspacePath: string, worktrees: readonly Worktree[]) {
  const { enabled } = useCodexHistoryPreferences()
  const [selection, setSelection] = useState<{ scope: CodexScope; thread: CodexThread }>()
  const scope = enabled && project && (workspacePath === project.path || worktrees.some(tree => tree.path === workspacePath))
    ? { projectId: project.id, workspacePath } : undefined
  const thread = scope && selection?.scope.projectId === scope.projectId && selection.scope.workspacePath === scope.workspacePath
    ? selection.thread : undefined
  useEffect(() => { if (!thread) setSelection(undefined) }, [thread])
  return { scope, thread, select: (thread: CodexThread) => { if (scope) setSelection({ scope, thread }) }, clear: () => setSelection(undefined) }
}

export function CodexHistoryTitle({ thread }: { thread: CodexThread }) {
  const { t } = useUI()
  return <div className="conversation-title">
    <span title={thread.title}>{thread.title || t('Untitled session', 'Sesión sin título')}</span>
    <small className="codex-history-badge">{t('Codex · Read only', 'Codex · Solo lectura')}</small>
  </div>
}

export function CodexHistoryPanel({ scope, thread }: { scope: CodexScope; thread: CodexThread }) {
  const { t } = useUI()
  const { items, busy, error, hasMore, more, retry } = usePages(`/codex-history/threads/${encodeURIComponent(thread.id)}?${query(scope)}`, transcriptPage)
  const messages = useMemo<DisplayMessage[]>(() => items.map((message, index) => ({ ...message, id: `${thread.id}:${index}` })), [items, thread.id])
  const scroller = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  useEffect(() => { scroller.current?.focus({ preventScroll: true }) }, [])
  const latest = useCallback(() => {
    const viewport = scroller.current
    if (!viewport) return
    viewport.dispatchEvent(new Event('chat-follow-latest'))
    viewport.scrollTop = viewport.scrollHeight
    viewport.focus({ preventScroll: true })
  }, [])
  return <div className="chat-studio" data-inspector-open={false} data-codex-transcript>
    <div className="studio-chat">
      <div className="chat-panel">
        <div className="message-history">
          <div className="messages" ref={scroller} tabIndex={0} role="region" aria-label={t('Conversation history', 'Historial de conversación')}>
            <div ref={content} style={{ display: 'flow-root' }}>
              <MessageList messages={messages} scroller={scroller} assistantName="Codex" />
              <div className="codex-history-status">
                {!busy && !error && !hasMore && !messages.length && <p>{t('No text messages in this session.', 'Esta sesión no contiene mensajes de texto.')}</p>}
                {busy && <p role="status">{t('Loading messages…', 'Cargando mensajes…')}</p>}
                {error && <><p role="alert" className="error-text">{error}</p><Button onClick={retry}>{t('Retry', 'Reintentar')}</Button></>}
                {hasMore && <Button variant="secondary" disabled={busy} onClick={() => { more(); scroller.current?.focus({ preventScroll: true }) }}>{t('Load more messages', 'Cargar más mensajes')}</Button>}
              </div>
            </div>
          </div>
          <MessageNavigation messages={messages} assistantName="Codex" scroller={scroller} content={content} onLatest={latest} />
        </div>
      </div>
    </div>
  </div>
}

function Sessions({ scope, archived, selected, open }: { scope: CodexScope; archived: boolean; selected?: string; open: (thread: CodexThread) => void }) {
  const { t, language } = useUI()
  const { items, busy, error, hasMore, more, retry } = usePages(`/codex-history/threads?${query(scope)}&archived=${archived}`, listPage)
  const dates = new Intl.DateTimeFormat(language, { dateStyle: 'medium' })
  return <>
    {[...new Map(items.map(thread => [thread.id, thread])).values()].map(thread => {
      const title = thread.title || t('Untitled session', 'Sesión sin título')
      const active = selected === thread.id
      return <div key={thread.id} className="conversation-row" data-active={active}>
        <button type="button" aria-current={active ? 'page' : undefined} onClick={() => open(thread)} title={title}>
          <ProviderLogo provider="openai" decorative />
          <span className="conversation-summary"><span>{title}</span><small className="conversation-status">{dates.format(thread.updatedAt * 1000)}</small></span>
        </button>
      </div>
    })}
    {busy && <p className="sidebar-empty" role="status">{t('Loading Codex sessions…', 'Cargando sesiones de Codex…')}</p>}
    {error && <><p role="alert" className="sidebar-empty error-text">{error}</p><button type="button" className="sidebar-text-button" onClick={retry}>{t('Retry', 'Reintentar')}</button></>}
    {!busy && !error && !items.length && !hasMore && <p className="sidebar-empty">{archived ? t('No archived Codex sessions here.', 'No hay sesiones archivadas de Codex aquí.') : t('No Codex sessions in this workspace.', 'No hay sesiones de Codex en este espacio.')}</p>}
    {hasMore && <button type="button" className="sidebar-text-button" disabled={busy} onClick={more}>{t('Load more sessions', 'Cargar más sesiones')}</button>}
  </>
}

export function CodexHistorySidebar({ scope, selected, open }: { scope: CodexScope; selected?: string; open: (thread: CodexThread) => void }) {
  const { t } = useUI()
  const heading = useId()
  const list = useId()
  const [expanded, setExpanded] = useState(true)
  const [menuOpen, setMenuOpen] = useState(false)
  const [archived, setArchived] = useState(false)
  const [refresh, setRefresh] = useState(0)
  return <section className="codex-history-sidebar" aria-labelledby={heading}>
    <div className="codex-history-heading spaces-heading">
      <h2>
        <button type="button" className="codex-history-disclosure" aria-expanded={expanded} aria-controls={list}
          onClick={() => { setMenuOpen(false); setExpanded(value => !value) }}>
          <ChevronDown size={12} />
          <span>
            <span id={heading}>{t('Codex sessions', 'Sesiones de Codex')}</span>
            {archived && <small className="codex-history-filter">{t('Archived', 'Archivadas')}</small>}
          </span>
        </button>
      </h2>
      {expanded && <DropdownMenu isOpen={menuOpen} onOpenChange={({ isOpen }) => setMenuOpen(isOpen)} placement="bottom-end"
        trigger={({ triggerRef, ...props }) => <AtlassianButton {...props} ref={triggerRef} appearance="subtle" data-alfred-button="icon"
          aria-label={t('Codex session actions', 'Acciones de sesiones de Codex')}><Ellipsis size={16} /></AtlassianButton>}>
        <DropdownItemGroup>
          <DropdownItem elemBefore={<RefreshCw size={14} />} onClick={() => { setMenuOpen(false); setRefresh(value => value + 1) }}>{t('Refresh sessions', 'Actualizar sesiones')}</DropdownItem>
        </DropdownItemGroup>
        <DropdownItemCheckboxGroup id={`${list}-filters`}>
          <DropdownItemCheckbox id="archived" isSelected={archived} onClick={() => { setMenuOpen(false); setArchived(value => !value) }}>{t('Show archived', 'Mostrar archivadas')}</DropdownItemCheckbox>
        </DropdownItemCheckboxGroup>
      </DropdownMenu>}
    </div>
    <div id={list} className="conversation-list" hidden={!expanded}>
      <Sessions key={`${archived}:${refresh}`} scope={scope} archived={archived} selected={selected} open={open} />
    </div>
  </section>
}
