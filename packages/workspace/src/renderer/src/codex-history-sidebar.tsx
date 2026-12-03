import { useEffect, useState } from 'react'
import type { CodexMessage, CodexThread, CodexThreadPage, CodexTranscriptPage } from '../../shared/codex-history'
import type { Project } from '../../shared/contracts'
import { api, errorMessage } from './api'
import { Button } from './components/ui/button'
import { Dialog } from './components/ui/dialog'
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

function Transcript({ thread, close }: { thread: CodexThread; close: () => void }) {
  const { t } = useUI()
  const { items, busy, error, hasMore, more, retry } = usePages(`/codex-history/threads/${encodeURIComponent(thread.id)}`, transcriptPage)
  return <Dialog open onClose={close} className="codex-transcript" title={thread.title || t('Untitled session', 'Sesión sin título')}
    description={t('Codex · Read-only session', 'Codex · Sesión de solo lectura')}>
    <ol className="codex-message-list" aria-label={t('Messages', 'Mensajes')}>
      {items.map((message, index) => <li key={index}>
        <strong>{message.role === 'assistant' ? 'Codex' : t('You', 'Tú')}</strong>
        <p className="codex-message-text">{message.text}</p>
        {message.truncated && <small>{t('Message shortened for display.', 'Mensaje abreviado para mostrarlo aquí.')}</small>}
      </li>)}
    </ol>
    {!busy && !error && !hasMore && !items.length && <p>{t('No text messages in this session.', 'Esta sesión no contiene mensajes de texto.')}</p>}
    {busy && <p role="status">{t('Loading messages…', 'Cargando mensajes…')}</p>}
    {error && <><p role="alert" className="error-text">{error}</p><Button onClick={retry}>{t('Retry', 'Reintentar')}</Button></>}
    {hasMore && <Button variant="secondary" disabled={busy} onClick={more}>{t('Load more messages', 'Cargar más mensajes')}</Button>}
  </Dialog>
}

function Sessions({ archived, projects, open }: { archived: boolean; projects: Project[]; open: (thread: CodexThread) => void }) {
  const { t, language } = useUI()
  const { items, busy, error, hasMore, more, retry, refresh } = usePages(`/codex-history/threads?archived=${archived}`, listPage)
  const groups = new Map<string, { label: string; threads: CodexThread[] }>()
  const projectNames = new Map(projects.map(project => [project.id, project.name]))
  const unmatched = { label: t('Unmatched sessions', 'Sesiones sin proyecto'), threads: [] as CodexThread[] }
  for (const thread of new Map(items.map(thread => [thread.id, thread])).values()) {
    const workspace = thread.workspace
    const name = workspace && projectNames.get(workspace.projectId)
    if (!name || !workspace) { unmatched.threads.push(thread); continue }
    const key = JSON.stringify([workspace.projectId, workspace.path])
    const label = [name, workspace.branch].filter(Boolean).join(' / ')
    let group = groups.get(key)
    if (!group) { group = { label, threads: [] }; groups.set(key, group) }
    group.threads.push(thread)
  }
  if (unmatched.threads.length) groups.set('', unmatched)
  const dates = new Intl.DateTimeFormat(language, { dateStyle: 'medium' })
  return <>
    <Button variant="ghost" size="small" command={false} disabled={busy} onClick={refresh}>{t('Refresh sessions', 'Actualizar sesiones')}</Button>
    {[...groups].map(([key, group]) => <section key={key} className="codex-session-group" aria-label={group.label}>
      <h4 title={group.label}>{group.label}</h4>
      {group.threads.map(thread => <div key={thread.id} className="conversation-row">
        <button type="button" aria-haspopup="dialog" onClick={() => open(thread)} title={thread.title || thread.cwd}>
          <span className="conversation-summary"><span>{thread.title || t('Untitled session', 'Sesión sin título')}</span><small className="conversation-status">{dates.format(thread.updatedAt * 1000)}</small></span>
        </button>
      </div>)}
    </section>)}
    {busy && <p role="status">{t('Loading Codex sessions…', 'Cargando sesiones de Codex…')}</p>}
    {error && <><p role="alert" className="error-text">{error}</p><Button variant="secondary" size="small" command={false} onClick={retry}>{t('Retry', 'Reintentar')}</Button></>}
    {!busy && !error && !items.length && !hasMore && <p>{archived ? t('No archived Codex sessions.', 'No hay sesiones archivadas de Codex.') : t('No local Codex sessions found.', 'No se encontraron sesiones locales de Codex.')}</p>}
    {hasMore && <Button variant="secondary" size="small" command={false} disabled={busy} onClick={more}>{t('Load more sessions', 'Cargar más sesiones')}</Button>}
  </>
}

export function CodexHistorySidebar({ projects }: { projects: Project[] }) {
  const { t } = useUI()
  const [archived, setArchived] = useState(false)
  const [thread, setThread] = useState<CodexThread>()
  return <details className="codex-history-sidebar" open>
    <summary>{t('Codex sessions', 'Sesiones de Codex')}</summary>
    <label className="codex-archive-toggle"><input type="checkbox" checked={archived} onChange={event => setArchived(event.target.checked)} />{t('Show archived', 'Mostrar archivadas')}</label>
    <Sessions key={String(archived)} archived={archived} projects={projects} open={setThread} />
    {thread && <Transcript key={thread.id} thread={thread} close={() => setThread(undefined)} />}
  </details>
}
