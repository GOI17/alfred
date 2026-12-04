import { ExternalFileAccess, type FileSuggestions } from './external-file-access'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Bot, ClipboardList, Code, Compass, FileSearch, FileText, FolderOpen, Headphones, MessageSquare, Plug, Settings, Sparkles, X, type WorkspaceIcon } from './components/ui/icon'
import { Button } from './components/ui/button'
import { joinChatDraft, quoteHref, splitChatDraft } from './chat-quotes'
import { api, errorMessage, localWorkspaceRuntime } from './api'
import { useUI } from './ui-preferences'
import type { HarnessCatalog, HarnessResource, HarnessSelection } from '../../shared/harnesses'
import { liveRefresh } from './live-refresh'
import './assets/chat-quotes.css'

type Suggestion = { name: string; description: string; text: string; icon?: WorkspaceIcon }
const harnessResourceIcons = {
  command: Code, skill: Sparkles, agent: Bot, instruction: FileText, mcp: Plug,
} satisfies Record<HarnessResource['kind'], WorkspaceIcon>

type Props = {
  conversationId: string; value: string; onChange: (value: string) => void
  sending: boolean; busy: boolean; onSend: () => void; settings: () => void
  onVoice: () => void
  onLocalAttachment?: (path: string) => void
  history?: string[]
  harness?: HarnessSelection
}
export function ComposerInput({ conversationId, value: draft, onChange: onDraftChange, sending, busy, onSend, settings, onVoice, onLocalAttachment, harness, history = [] }: Props) {
  const { t } = useUI()
  const local = !!localWorkspaceRuntime()
  const { text: value, quotes } = useMemo(() => splitChatDraft(draft), [draft])
  const onChange = (text: string) => onDraftChange(joinChatDraft(text, quotes))
  const [harnessResources, setHarnessResources] = useState<{ conversation: string; harness: string; resources: HarnessResource[] }>()
  const [harnessError, setHarnessError] = useState('')
  useEffect(() => {
    if (!harness) return
    return liveRefresh(async (signal) => {
      const catalog = await api<HarnessCatalog>(`/conversations/${conversationId}/harnesses`, undefined, 'GET', signal)
      if (!signal.aborted) {
        setHarnessResources({ conversation: conversationId, harness: harness.id, resources: catalog.resources.filter((item) => item.harness === harness.id && item.invocation && item.usable && !item.shadowedBy) })
        setHarnessError('')
      }
    }, (error) => setHarnessError(errorMessage(error)), 15000)
  }, [conversationId, harness?.id])
  const commands: Suggestion[] = [
    { name: '/cd', icon: FolderOpen, description: t('Change this conversation’s folder', 'Cambiar la carpeta de esta conversación'), text: '/cd ' },
    { name: '/explore', icon: Compass, description: t('Explore the project', 'Explorar el proyecto'), text: t('Explore this project and explain its structure.', 'Explora este proyecto y explica su estructura.') },
    { name: '/plan', icon: ClipboardList, description: t('Prepare a plan', 'Preparar un plan'), text: t('Help me plan the following feature: ', 'Ayúdame a planear la siguiente funcionalidad: ') },
    { name: '/review', icon: FileSearch, description: t('Review code', 'Revisar código'), text: t('Review the code and suggest improvements: ', 'Revisa el código y sugiere mejoras: ') },
    { name: '/voice', icon: Headphones, description: t('Start a spoken conversation', 'Iniciar conversación hablada'), text: '/voice' },
    { name: '/settings', icon: Settings, description: t('Open settings', 'Abrir ajustes'), text: '' },
    ...(harnessResources?.conversation === conversationId && harnessResources.harness === harness?.id ? harnessResources.resources.map((resource) => ({ name: resource.invocation!, description: resource.description, text: resource.invocation + ' ', icon: harnessResourceIcons[resource.kind] })) : []),
  ].filter(command => !local || (command.name !== '/cd' && command.name !== '/voice'))
  const historyCursor = useRef<{ entries: string[]; index: number; draft: string; value: string } | null>(null)
  useEffect(() => { historyCursor.current = null }, [conversationId, sending])
  const input = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const element = input.current
    if (!element) return
    const resize = () => {
      element.style.height = 'auto'
      element.style.height = `${element.scrollHeight}px`
    }
    resize()
    // Observe width only: height changes from auto-sizing must not loop.
    let width = element.getBoundingClientRect().width
    let frame = 0
    const observer = new ResizeObserver(() => {
      const next = element.getBoundingClientRect().width
      if (next !== width) { width = next; cancelAnimationFrame(frame); frame = requestAnimationFrame(resize) }
    })
    observer.observe(element)
    window.addEventListener('resize', resize)
    return () => { observer.disconnect(); cancelAnimationFrame(frame); window.removeEventListener('resize', resize) }
  }, [value])
  const suggestions = useRef<HTMLDivElement>(null)
  const suggestionScroll = useRef<HTMLDivElement>(null)
  const activeOption = useRef<HTMLButtonElement>(null)
  const id = useId()
  const [caret, setCaret] = useState(value.length)
  const [focused, setFocused] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [selected, setSelected] = useState(0)
  const [result, setResult] = useState<FileSuggestions & { key: string; error?: string }>({ key: '', files: [] })
  const [searchRevision, setSearchRevision] = useState(0)
  const currentSearch = useRef('')
  const match = /(?:^|\s)([@/])([^\s@/]*)$/.exec(value.slice(0, caret))
  const fileMatch = /(?:^|\s)@([^\s@]*)$/.exec(value.slice(0, caret))
  const directoryMatch = !local && /^\/cd[ \t]+([^\n]*)$/.exec(value.slice(0, caret))
  const marker = directoryMatch ? 'directory' : fileMatch ? '@' : match?.[1]
  const query = directoryMatch ? directoryMatch[1] : fileMatch ? fileMatch[1] : match?.[2] || ''
  const open = focused && !dismissed && !sending && !!marker
  const [position, setPosition] = useState({ left: 0, bottom: 0, width: 0, maxHeight: 260 })
  useLayoutEffect(() => {
    if (!open) return
    const update = () => {
      const rect = input.current?.getBoundingClientRect()
      if (!rect) return
      setPosition({ left: rect.left, bottom: window.innerHeight - rect.top + 6,
        width: rect.width, maxHeight: Math.max(0, Math.min(260, rect.top - 14)) })
    }
    update()
    window.addEventListener('resize', update)
    const onScroll = (event: Event) => {
      if (!(event.target instanceof Node && suggestions.current?.contains(event.target))) update()
    }
    window.addEventListener('scroll', onScroll, true)
    const observer = new ResizeObserver(update)
    if (input.current) observer.observe(input.current)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', onScroll, true)
      observer.disconnect()
    }
  }, [open])
  const key = `${conversationId}:${marker}:${query}`
  currentSearch.current = key
  useEffect(() => {
    if (!open || (marker !== '@' && marker !== 'directory')) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      void api<FileSuggestions>(`/conversations/${conversationId}/${marker === 'directory' ? 'directories' : 'files'}?query=${encodeURIComponent(query)}`, undefined, undefined, controller.signal)
        .then((data) => { if (!controller.signal.aborted) setResult({ key, ...data }) })
        .catch((error) => { if (!controller.signal.aborted) setResult({ key, files: [], error: errorMessage(error) }) })
    }, 180)
    return () => { clearTimeout(timer); controller.abort() }
  }, [open, marker, query, conversationId, key, searchRevision])
  const items: Suggestion[] = marker === 'directory'
    ? (result.key === key ? result.files : []).map((path) => ({ name: path, description: t('Folder', 'Carpeta'), text: path }))
    : marker === '@'
    ? (result.key === key ? result.files : []).map((path) => ({ name: path, description: t('Workspace file', 'Archivo del espacio'), text: `@${JSON.stringify(path)} ` }))
    : commands.filter((command) => command.name.toLowerCase().includes(query.toLowerCase()))
  const active = Math.min(selected, Math.max(0, items.length - 1))
  useLayoutEffect(() => {
    const container = suggestionScroll.current
    const option = activeOption.current
    if (!open || !container || !option) return
    // Scroll only the popup, never the chat or the page, and retain input focus.
    const bounds = container.getBoundingClientRect()
    const item = option.getBoundingClientRect()
    const style = getComputedStyle(container)
    const inset = Math.min(Number.parseFloat(style.paddingBlockStart), Math.max(0, (container.clientHeight - item.height) / 2))
    const top = bounds.top + container.clientTop + inset
    const bottom = bounds.top + container.clientTop + container.clientHeight - inset
    if (active === 0) container.scrollTop = 0
    else if (item.top < top) container.scrollTop -= top - item.top
    else if (item.bottom > bottom) container.scrollTop += item.bottom - bottom
  }, [open, active, key, items.length, position.maxHeight])
  function choose(index: number) {
    const item = items[index]
    if (!item) return
    const start = caret - query.length - (marker === 'directory' ? 0 : 1)
    if (marker === '/' && item.name === '/voice' && start === 0 && caret === value.length && !quotes.length) { onVoice(); return }
    const attachment = marker === '@' && onLocalAttachment
    const inserted = attachment ? '' : item.text
    if (attachment) attachment(item.name)
    onChange(value.slice(0, start) + inserted + value.slice(caret))
    setCaret(start + inserted.length)
    setSelected(0)
    setDismissed(!(marker === '/' && item.name === '/cd'))
    if (item.name === '/settings' && marker === '/') { settings(); return }
    requestAnimationFrame(() => {
      input.current?.focus()
      input.current?.setSelectionRange(start + inserted.length, start + inserted.length)
    })
  }
  const listLabel = marker === 'directory' ? t('Folders', 'Carpetas') : marker === '@' ? t('Project files', 'Archivos del proyecto') : t('Commands', 'Comandos')
  return <>
    {!!quotes.length && <ul className="composer-quotes" role="list" aria-label={t('Pending quotes', 'Citas pendientes')}>
      {quotes.map(({ quote }, index) => <li className="composer-quote" key={`${quote.messageId}:${quote.block}:${quote.start}:${index}`}>
        <MessageSquare size={16} aria-hidden="true" />
        <div className="composer-quote-content">
          <a href={quoteHref(quote)}>{t('View source', 'Ver origen')}</a>
          <blockquote>{quote.text}</blockquote>
        </div>
        <Button type="button" variant="ghost" size="icon" command={false} disabled={sending}
          title={t('Remove quote', 'Quitar cita')} aria-label={`${t('Remove quote', 'Quitar cita')} ${index + 1}`} onClick={() => {
            onDraftChange(joinChatDraft(value, quotes.filter((_, i) => i !== index)))
            input.current?.focus({ preventScroll: true })
          }}><X size={14} aria-hidden="true" /></Button>
      </li>)}
    </ul>}
    <div className="composer-input">
    {open && createPortal(<div className="composer-suggestions" ref={suggestions} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget) && event.relatedTarget !== input.current) { setFocused(false); setDismissed(true) } }} onMouseDown={(event) => { if (!(event.target instanceof HTMLButtonElement)) event.preventDefault() }} style={position}>
      <div className="composer-suggestions-heading">
        <strong>{listLabel}</strong>
        <span>{t('↑ ↓ select · Enter accept · Esc close', '↑ ↓ seleccionar · Enter aceptar · Esc cerrar')}</span>
      </div>
      <div className="composer-suggestions-scroll" ref={suggestionScroll}>
        {marker === '/' && harness && harnessError && <p role="status">{t('Could not refresh harness commands.', 'No se pudieron actualizar los comandos del harness.')}</p>}
        <div id={id} role="listbox" aria-label={listLabel}>
          {items.map((item, index) => {
            const Icon = item.icon
            return <button ref={active === index ? activeOption : undefined} id={`${id}-${index}`} key={item.name} type="button" role="option" aria-selected={active === index}
              className="composer-suggestion"
              onMouseDown={(event) => event.preventDefault()} onClick={() => choose(index)}>
              {Icon && <Icon aria-hidden="true" size={16} />}
              <span className="composer-suggestion-label"><strong>{marker === '/' ? item.name.replace(/^\//, '') : item.name}</strong><small>{item.description}</small></span>
            </button>
          })}
        </div>
        {marker === '@' && result.key === key && (result.authorization || result.authorizedFolder) && <ExternalFileAccess key={key} conversationId={conversationId} result={result}
          cancel={() => { input.current?.focus(); setDismissed(true) }}
          refresh={() => {
            if (currentSearch.current !== key) return
            setResult({ key: '', files: [] }); setSelected(0); setSearchRevision(revision => revision + 1)
            input.current?.focus(); setFocused(true); setDismissed(false)
          }}
          pick={(path) => {
            if (currentSearch.current !== key) return
            const start = caret - query.length
            onChange(value.slice(0, start) + path + value.slice(caret))
            setCaret(start + path.length); setSelected(0)
            requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(start + path.length, start + path.length) })
          }} />}
        {!items.length && !(marker === '@' && result.key === key && result.authorization) && <p role="status">{(marker === '@' || marker === 'directory') && result.key !== key ? t('Searching paths…', 'Buscando rutas…') : result.key === key && (marker === '@' || marker === 'directory') && result.error ? result.error : t('No matches.', 'Sin coincidencias.')}</p>}
        {(marker === '@' || marker === 'directory') && result.key === key && result.truncated && <small>{t('List truncated; type a path to narrow the search.', 'Lista truncada; escribe una ruta para acotar la búsqueda.')}</small>}
      </div>
    </div>, document.body)}
    <textarea ref={input} className="textarea" aria-label={t('Message for Alfred', 'Mensaje para Alfred')} value={value} maxLength={local ? 4000 : undefined} readOnly={sending} aria-busy={sending}
      aria-autocomplete="list" aria-controls={open ? id : undefined} aria-expanded={open} aria-activedescendant={open && items.length ? `${id}-${active}` : undefined}
      placeholder={!local && busy ? t('Type to queue a message…', 'Escribe para poner un mensaje en cola…') : t('Type / for commands or @ for files…', 'Escribe / para comandos o @ para archivos…')} rows={2}
      onFocus={() => { setFocused(true); setDismissed(false) }} onBlur={(event) => { if (!suggestions.current?.contains(event.relatedTarget)) { setFocused(false); setDismissed(true) } }}
      onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
      onChange={(event) => { onChange(event.target.value); setCaret(event.target.selectionStart); setDismissed(false); setSelected(0) }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Tab' && open && items.length && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) {
          event.preventDefault(); choose(active); return
        }
        if (event.key === 'Tab') {
          const element = event.currentTarget
          const start = element.selectionStart
          const lineStart = value.lastIndexOf('\n', start - 1) + 1
          // Preserve native focus navigation unless indenting a new blank line.
          if (!sending && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey &&
            start === element.selectionEnd && lineStart > 0 && /^[\t ]*$/.test(value.slice(lineStart, start))) {
            event.preventDefault()
            onChange(value.slice(0, start) + '\t' + value.slice(start))
            setCaret(start + 1); setDismissed(true)
            requestAnimationFrame(() => element.setSelectionRange(start + 1, start + 1))
          }
          return
        }
        if (open) {
          if (event.key === 'Escape') { event.preventDefault(); setDismissed(true); return }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault(); setSelected(items.length ? (active + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length : 0); return
          }
          if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); if (items.length) choose(active); return }
        }
        if (!sending && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey &&
          (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
          const element = event.currentTarget
          const up = event.key === 'ArrowUp'
          if (element.selectionStart === element.selectionEnd &&
            (!value.includes('\n') || element.selectionStart === (up ? 0 : value.length))) {
            // Snapshot entries so live conversation updates cannot move the cursor.
            if (historyCursor.current?.value !== draft) historyCursor.current = null
            let cursor = historyCursor.current
            if (!cursor && up && history.length) {
              cursor = { entries: [...history], index: history.length, draft, value: draft }
              historyCursor.current = cursor
            }
            if (cursor) {
              event.preventDefault()
              cursor.index = Math.max(0, Math.min(cursor.entries.length, cursor.index + (up ? -1 : 1)))
              const next = cursor.entries[cursor.index] ?? cursor.draft
              cursor.value = next
              onDraftChange(next)
              const position = up ? 0 : splitChatDraft(next).text.length
              setCaret(position); setDismissed(true)
              if (cursor.index === cursor.entries.length) historyCursor.current = null
              requestAnimationFrame(() => element.setSelectionRange(position, position))
              return
            }
          }
        }
        if (event.key === 'Enter' && !event.shiftKey && !matchMedia('(pointer: coarse)').matches) { event.preventDefault(); onSend() }
      }} />
    </div>
  </>
}
