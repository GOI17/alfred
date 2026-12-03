import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, ArrowUpRight, RotateCw, Globe, ShieldAlert } from './components/ui/icon'
import { workspaceBrowserUrl } from '../../shared/contracts'
import { socketUrl } from './api'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'
import { useUI } from './ui-preferences'

export function BrowserPanel({
  endpoint,
  onOpen,
  onTitle,
  busy,
  shown,
}: {
  endpoint?: string
  onOpen: (address: string) => Promise<void>
  onTitle: (title: string) => void
  busy: boolean
  shown: boolean
}) {
  const { t } = useUI()
  const updateTitle = useEffectEvent((value: string) => onTitle(value))
  const socket = useRef<WebSocket>(null),
    canvas = useRef<HTMLDivElement>(null),
    image = useRef<HTMLImageElement>(null),
    viewport = useRef({ width: 1100, height: 760 }),
    frame = useRef('')
  const [address, setAddress] = useState(''),
    [url, setUrl] = useState(''),
    [insecure, setInsecure] = useState(false),
    [error, setError] = useState(''),
    [text, setText] = useState(''),
    [online, setOnline] = useState(false)
  const touch = useRef({ x: 0, y: 0, moved: false })
  const send = (value: unknown) => {
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify(value))
  }
  const [pageVisible, setPageVisible] = useState(() => !document.hidden)
  useEffect(() => {
    const update = () => setPageVisible(!document.hidden)
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  useEffect(() => {
    if (!endpoint || !pageVisible || !shown) return
    const urlForSocket = socketUrl(endpoint)
    let disposed = false,
      retry: ReturnType<typeof setTimeout> | undefined
    const resize = () => {
      if (canvas.current && canvas.current.clientWidth > 0 && canvas.current.clientHeight > 0)
        send({
          type: 'resize',
          width: Math.max(320, Math.min(1920, Math.floor(canvas.current.clientWidth))),
          height: Math.max(240, Math.min(1080, Math.floor(canvas.current.clientHeight))),
        })
    }
    function connect() {
      let firstLocation = true
      const current = new WebSocket(urlForSocket)
      socket.current = current
      current.binaryType = 'blob'
      current.onmessage = (event) => {
        if (disposed) return
        if (event.data instanceof Blob) {
          const next = URL.createObjectURL(event.data)
          if (image.current) image.current.src = next
          URL.revokeObjectURL(frame.current)
          frame.current = next
        } else {
          const message = JSON.parse(event.data)
          if (message.type === 'ready') { setOnline(true); resize() }
          if (message.type === 'location') {
            if (firstLocation) {
              setInsecure(message.insecure)
              firstLocation = false
            }
            setUrl(message.url)
            if (workspaceBrowserUrl.safeParse(message.url).success) updateTitle(message.title || new URL(message.url).host)
            viewport.current = { width: message.width, height: message.height }
          }
          if (message.type === 'error') {
            setError(message.message)
            if (message.url) setAddress(message.url)
          }
        }
      }
      current.onclose = (event) => {
        if (disposed) return
        setOnline(false)
        if (!disposed && event.code !== 1011) retry = setTimeout(connect, 2000)
      }
    }
    connect()
    const observer = new ResizeObserver(resize)
    if (canvas.current) observer.observe(canvas.current)
    return () => {
      disposed = true
      clearTimeout(retry)
      observer.disconnect()
      if (socket.current) {
        socket.current.onmessage = null
        socket.current.onclose = null
        socket.current.close()
        socket.current = null
      }
      setOnline(false)
      URL.revokeObjectURL(frame.current)
    }
  }, [endpoint, pageVisible, shown])
  useEffect(() => {
    if (/^https?:\/\//i.test(url)) setAddress(url)
  }, [url])
  const hasPage = workspaceBrowserUrl.safeParse(url).success
  function navigate() {
    if (!address.trim()) return
    setError('')
    if (!endpoint) void onOpen(address.trim())
    else send({ type: 'navigate', url: address, insecure })
  }
  return (
    <div className="browser-panel">
      <form
        className="browser-toolbar"
        onSubmit={(event) => {
          event.preventDefault()
          navigate()
        }}
      >
        <Button
          variant="ghost"
          size="icon"
          disabled={!online} aria-label={t('Back', 'Atrás')} title={t('Back', 'Atrás')}
          onClick={() => send({ type: 'back' })}
        >
          <ArrowLeft size={15} />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          disabled={!online} aria-label={t('Forward', 'Adelante')} title={t('Forward', 'Adelante')}
          onClick={() => send({ type: 'forward' })}
        >
          <ArrowRight size={15} />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          disabled={!online} aria-label={t('Reload page', 'Recargar página')} title={t('Reload page', 'Recargar página')}
          onClick={() => {
            setError('')
            send({ type: 'reload' })
          }}
        >
          <RotateCw size={14} />
        </Button>
        <Input
          aria-label={t('Web address', 'Dirección web')}
          inputMode="url"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          placeholder={t('Enter a URL', 'Escribe una URL')}
        />
        <Button type="submit" variant="ghost" size="icon" aria-label={t('Open address', 'Abrir dirección')}
          disabled={busy || (!!endpoint && !online) || !address.trim()} title={t('Open address', 'Abrir dirección')}>
          <ArrowRight size={15} />
        </Button>
        {hasPage && <a className="browser-external" href={url} target="_blank" rel="noopener noreferrer"
          title={t('Open in default browser', 'Abrir en el navegador predeterminado')} aria-label={t('Open in default browser', 'Abrir en el navegador predeterminado')}><ArrowUpRight size={15} /></a>}
        {endpoint && <details className="browser-options">
          <summary aria-label={t('Browser security', 'Seguridad del navegador')} title={t('Browser security', 'Seguridad del navegador')}><ShieldAlert size={15} /></summary>
          <label><input type="checkbox" checked={insecure} onChange={(event) => setInsecure(event.target.checked)} />
            {t('Allow self-signed certificates for this tab', 'Permitir certificados autofirmados en esta pestaña')}
          </label>
        </details>}
      </form>
      {error && (
        <div className="browser-error" role="alert">
          {error}
        </div>
      )}
      <div
        className="browser-canvas"
        ref={canvas}
        onWheel={(event) => {
          send({ type: 'scroll', x: event.deltaX, y: event.deltaY })
        }}
        onTouchStart={(event) => {
          touch.current = { x: event.touches[0].clientX, y: event.touches[0].clientY, moved: false }
        }}
        onTouchMove={(event) => {
          const point = event.touches[0]
          const delta = touch.current.y - point.clientY
          if (Math.abs(delta) > 3) {
            touch.current.moved = true
            send({ type: 'scroll', x: 0, y: delta })
            touch.current.y = point.clientY
          }
        }}
      >
        <img
          ref={image}
          className="browser-image"
          alt={t('Interactive web page', 'Página web interactiva')}
          tabIndex={0}
          data-visible={hasPage}
          onClick={(event) => {
            if (touch.current.moved) {
              touch.current.moved = false
              return
            }
            const bounds = event.currentTarget.getBoundingClientRect()
            send({
              type: 'click',
              x: ((event.clientX - bounds.left) * viewport.current.width) / bounds.width,
              y: ((event.clientY - bounds.top) * viewport.current.height) / bounds.height,
            })
            event.currentTarget.focus()
          }}
          onPaste={(event) => {
            event.preventDefault()
            send({ type: 'text', text: event.clipboardData.getData('text/plain').slice(0, 10000) })
          }}
          onKeyDown={(event) => {
            if (event.key === 'Tab' || ((event.ctrlKey || event.metaKey) && /^v$/i.test(event.key))) return
            event.preventDefault()
            if (event.key.length === 1 && !event.ctrlKey && !event.metaKey)
              send({ type: 'text', text: event.key })
            else {
              const modifier = navigator.userAgent.includes('Mac') ? event.metaKey : event.ctrlKey
              send({
                type: 'key',
                key: `${modifier ? 'Control+' : ''}${event.altKey ? 'Alt+' : ''}${event.shiftKey ? 'Shift+' : ''}${event.key}`,
              })
            }
          }}
        />
        {!hasPage && (
          <div className="browser-placeholder">
            <Globe size={34} />
            <h3>{endpoint && !online && !error ? t('Connecting…', 'Conectando…') : t('Open a page', 'Abre una página')}</h3>
            <p>{t('Enter a URL to browse beside your conversation.', 'Escribe una URL para navegar junto a tu conversación.')}</p>
          </div>
        )}
      </div>
      {online && hasPage && <form
        className="browser-text-entry"
        onSubmit={(event) => {
          event.preventDefault()
          send({ type: 'text', text })
          setText('')
        }}
      >
        <Input
          aria-label={t('Text for the page', 'Texto para la página')}
          placeholder={t('Type in the selected field…', 'Escribe en el campo seleccionado…')}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <Button variant="ghost" size="small" type="submit">
          {t('Type', 'Escribir')}
        </Button>
        <Button variant="ghost" size="small" onClick={() => send({ type: 'key', key: 'Enter' })}>
          Enter
        </Button>
      </form>}
    </div>
  )
}
