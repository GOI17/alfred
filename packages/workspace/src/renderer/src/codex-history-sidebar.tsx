import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CodexMessage, CodexThread, CodexThreadPage, CodexTranscriptPage } from '../../shared/codex-history'
import type { Project, Worktree } from '../../shared/contracts'
import { useCodexHistoryPreferences } from './codex-history-preferences'
import { api, errorMessage } from './api'
import { Button } from './components/ui/button'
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
    retry: () => setRequest({ ...request }), refresh: () => { setResult(undefined); setRequest({ cursor: null }) },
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
  const { items, busy, error, hasMore, more, retry, refresh } = usePages(`/codex-history/threads?${query(scope)}&archived=${archived}`, listPage)
  const dates = new Intl.DateTimeFormat(language, { dateStyle: 'medium' })
  return <>
    <Button variant="ghost" size="small" command={false} disabled={busy} onClick={refresh}>{t('Refresh sessions', 'Actualizar sesiones')}</Button>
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
    {busy && <p role="status">{t('Loading Codex sessions…', 'Cargando sesiones de Codex…')}</p>}
    {error && <><p role="alert" className="error-text">{error}</p><Button variant="secondary" size="small" command={false} onClick={retry}>{t('Retry', 'Reintentar')}</Button></>}
    {!busy && !error && !items.length && !hasMore && <p>{archived ? t('No archived Codex sessions here.', 'No hay sesiones archivadas de Codex aquí.') : t('No Codex sessions in this workspace.', 'No hay sesiones de Codex en este espacio.')}</p>}
    {hasMore && <Button variant="secondary" size="small" command={false} disabled={busy} onClick={more}>{t('Load more sessions', 'Cargar más sesiones')}</Button>}
  </>
}

export function CodexHistorySidebar({ scope, selected, open }: { scope: CodexScope; selected?: string; open: (thread: CodexThread) => void }) {
  const { t } = useUI()
  const [archived, setArchived] = useState(false)
  return <details className="codex-history-sidebar" open>
    <summary>{t('Codex sessions', 'Sesiones de Codex')}</summary>
    <label className="codex-archive-toggle"><input type="checkbox" checked={archived} onChange={event => setArchived(event.target.checked)} />{t('Show archived', 'Mostrar archivadas')}</label>
    <Sessions key={String(archived)} scope={scope} archived={archived} selected={selected} open={open} />
  </details>
}
