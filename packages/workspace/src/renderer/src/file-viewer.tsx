import { attachLocalFile } from './local-file-attachment'
import { memo, lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Maximize2, Minimize2, Minus, ChevronDown, ChevronRight, FileIcon } from './components/ui/icon'
import { api, errorMessage, localWorkspaceRuntime } from './api'
import { useUI } from './ui-preferences'
import { Button } from './components/ui/button'
import './assets/panel-content.css'
import './assets/file-viewer.css'
const Editor = lazy(() => import('./file-editor'))
type Listing = { entries: { name: string; directory: boolean; path?: string }[]; truncated: boolean }
const Folder = memo(function Folder({ base, path, select, activePath }: { base: string; path: string; select: (path: string) => void; activePath: string }) {
  const { t } = useUI()
  const [listing, setListing] = useState<Listing>()
  const [error, setError] = useState('')
  const [expanded, setExpanded] = useState<string[]>([])
  const activeFile = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const prefix = path === '.' ? '' : `${path}/`
    if (!activePath.startsWith(prefix)) return
    const relative = activePath.slice(prefix.length)
    const separator = relative.indexOf('/')
    if (separator < 0) return
    const ancestor = listing?.entries.find(entry => entry.path && activePath.startsWith(`${entry.path}/`))?.path || `${prefix}${relative.slice(0, separator)}`
    setExpanded(items => items.includes(ancestor) ? items : [...items, ancestor])
  }, [activePath, path, listing])
  useEffect(() => {
    activeFile.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activePath, listing])
  useEffect(() => {
    const controller = new AbortController()
    void api<Listing>(`${base}/tree?path=${encodeURIComponent(path)}`, undefined, undefined, controller.signal).then(result => { if (!controller.signal.aborted) setListing(result) }).catch(e => { if (!controller.signal.aborted) setError(errorMessage(e)) })
    return () => controller.abort()
  }, [base, path])
  return <ul className="file-tree">{error ? <li role="alert">{error}</li> : !listing ? <li>{t('Loading…', 'Cargando…')}</li> : <>{listing.entries.map(entry => {
    const child = entry.path ?? (path === '.' ? entry.name : `${path}/${entry.name}`)
    const open = expanded.includes(child)
    const active = !entry.directory && child === activePath
    return <li key={child}><button ref={active ? activeFile : undefined} title={child} aria-current={active ? 'true' : undefined} aria-expanded={entry.directory ? open : undefined} onClick={() => entry.directory ? setExpanded(items => open ? items.filter(item => item !== child) : [...items, child]) : select(child)}>{entry.directory ? (open ? <ChevronDown size={12} /> : <ChevronRight size={12} />) : <FileIcon size={12} />}{entry.name}</button>{entry.directory && open && <Folder base={base} path={child} select={select} activePath={activePath} />}</li>
  })}{listing.truncated && <li>{t('Limited to 500 entries.', 'Limitado a 500 entradas.')}</li>}</>}</ul>
})
export default function FileViewer({ conversationId, close, openFile }: { conversationId: string; close: () => void; openFile?: { path: string } }) {
  const { t } = useUI()
  const local = !!localWorkspaceRuntime()
  const picker = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const base = `/conversations/${conversationId}/viewer`
  const [maximized, setMaximized] = useState(false)
  const [path, setPath] = useState(openFile?.path || '')
  useEffect(() => { if (openFile) setPath(openFile.path) }, [openFile])
  const [loaded, setLoaded] = useState<{ path: string; content: string; revision?: number }>()
  const content = loaded?.path === path ? loaded.content : undefined
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const cache = useRef(new Map<string, { content: string; scroll: number }>())
  useEffect(() => {
    setError(''); setActionError(''); setLoaded(undefined); setDraft(undefined)
    if (!path) return
    const controller = new AbortController()
    const cached = cache.current.get(path)
    if (cached && !local) setLoaded({ path, content: cached.content })
    else void api<{ content: string; revision?: number }>(`${base}/content?path=${encodeURIComponent(path)}`, undefined, undefined, controller.signal).then(result => {
      if (controller.signal.aborted) return
      if (cache.current.size >= 5) cache.current.delete(cache.current.keys().next().value!)
      cache.current.set(path, { content: result.content, scroll: 0 }); setLoaded({ path, ...result })
    }).catch(e => { if (!controller.signal.aborted) setError(errorMessage(e)) })
    return () => controller.abort()
  }, [base, path, revision, local])
  const dirty = draft !== undefined && draft !== content
  const activeRevision = loaded?.path === path ? loaded.revision : undefined
  const contentUrl = `${base}/content?path=${encodeURIComponent(path)}`
  function run(action: () => Promise<void>) {
    setBusy(true); setActionError('')
    void action().catch(error => setActionError(errorMessage(error))).finally(() => setBusy(false))
  }
  function refresh() { cache.current.clear(); setLoaded(undefined); setRevision(v => v + 1) }
  return <section className="file-viewer" data-maximized={maximized} aria-label={t('Files', 'Archivos')}>
    <div className="tool-dock-heading">
      <span>{t('Files', 'Archivos')}</span>
      <div className="tool-dock-actions">
        <Button variant="ghost" size="icon" aria-label={maximized ? t('Restore Files', 'Restaurar Archivos') : t('Maximize Files', 'Maximizar Archivos')} aria-pressed={maximized} onClick={() => setMaximized(value => !value)}>
          {maximized ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
        </Button>
        <Button variant="ghost" size="icon" aria-label={t('Hide Files', 'Ocultar Archivos')} disabled={busy || dirty} onClick={close}><Minus size={15} /></Button>
      </div>
    </div>
    <div className="file-viewer-toolbar">
      {local ? <><input ref={picker} type="file" aria-label={t('Import text file', 'Importar archivo de texto')} hidden onChange={event => {
        const file = event.target.files?.[0]; event.target.value = ''
        if (!file) return
        run(async () => {
          if (file.size > 64 * 1024) throw new Error(t('Choose a UTF-8 file up to 64 KiB.', 'Elige un archivo UTF-8 de hasta 64 KiB.'))
          const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer())
          const result = await api<{ path: string }>(`${base}/import`, { name: file.name, text })
          setPath(result.path); refresh()
        })
      }} /><Button variant="secondary" size="small" disabled={busy || dirty} onClick={() => picker.current?.click()}>{t('Import copy', 'Importar copia')}</Button></> : <span>{t('Read only', 'Solo lectura')}</span>}
      <Button variant="ghost" size="small" disabled={busy || dirty} onClick={refresh}>{t('Refresh', 'Actualizar')}</Button>
    </div>
    {local && activeRevision !== undefined && <div className="file-viewer-toolbar">
      <Button size="small" disabled={busy || !dirty} onClick={() => run(async () => {
        const result = await api<{ revision: number }>(contentUrl, { revision: activeRevision, text: draft }, 'PUT')
        setLoaded({ path, content: draft!, revision: result.revision }); setDraft(undefined)
      })}>{t('Save file', 'Guardar archivo')}</Button>
      <Button variant="ghost" size="small" disabled={busy || dirty} onClick={() => run(async () => { await api(`${base}/export?path=${encodeURIComponent(path)}`, {}) })}>{t('Export copy', 'Exportar copia')}</Button>
      <Button variant="ghost" size="small" disabled={busy || dirty} onClick={() => { attachLocalFile(conversationId, { path, revision: activeRevision }); close() }}>{t('Attach to chat', 'Adjuntar al chat')}</Button>
      {dirty && <Button variant="ghost" size="small" disabled={busy} onClick={refresh}>{t('Discard edits', 'Descartar edición')}</Button>}
    </div>}
    {actionError && <p role="alert">{actionError}</p>}
    <div className="file-viewer-body"><nav aria-label={t('File tree', 'Árbol de archivos')}><Folder key={revision} base={base} path="." select={next => {
      if (busy || dirty) return
      setPath(next)
    }} activePath={path} /></nav><div className="file-preview"><div className="file-preview-path" title={path}>{path || t('Select a file', 'Selecciona un archivo')}{content !== undefined && <Button variant="ghost" size="small" onClick={() => { void navigator.clipboard.writeText(content).catch(e => setError(errorMessage(e))) }}>{t('Copy', 'Copiar')}</Button>}</div>{error ? <p role="alert">{error}</p> : content !== undefined ? <Suspense fallback={<p>{t('Loading viewer…', 'Cargando visor…')}</p>}><Editor key={`${path}:${revision}`} path={path} content={content} onEdit={local ? setDraft : undefined} scroll={cache.current.get(path)?.scroll || 0} saveScroll={scroll => { const item = cache.current.get(path); if (item) item.scroll = scroll }} /></Suspense> : path && <p>{t('Loading…', 'Cargando…')}</p>}</div></div>
  </section>
}
