import DropdownMenu, { DropdownItem, DropdownItemGroup } from '@atlaskit/dropdown-menu'
import AtlassianButton from '@atlaskit/button/new'
import { layoutKey, point, pointMap, stringList, usePersistentLayout } from './use-persistent-layout'
import { createPortal } from 'react-dom'
import { createContext, useContext, useEffect, useRef, useState, type Dispatch, type SetStateAction, type ReactNode, type PointerEvent, type CSSProperties } from 'react'
import { TableColumnAddLeft, TableColumnAddRight, TableColumnMoveLeft, TableColumnMoveRight, Columns2, Dashboard, Pin, X, Maximize2, Minimize2, Minus, Plus } from './components/ui/icon'
import type { Conversation } from '../../shared/contracts'
import { Button } from './components/ui/button'
import { useUI } from './ui-preferences'
import './assets/chat-deck.css'

const desktopCanvas = '(min-width: 701px)'
const minZoom = 0.5
const maxZoom = 1.5
type Camera = { x: number; y: number; zoom?: number }
const validCamera = (value: unknown): value is Camera => point(value) &&
  (!('zoom' in value) || (typeof value.zoom === 'number' && value.zoom >= minZoom && value.zoom <= maxZoom))

function zoomCamera(camera: Camera, zoom: number, x: number, y: number): Camera {
  const nextZoom = Math.min(maxZoom, Math.max(minZoom, zoom))
  const ratio = nextZoom / (camera.zoom ?? 1)
  return { x: x - (x - camera.x) * ratio, y: y - (y - camera.y) * ratio, zoom: nextZoom }
}

const floatingEdges = ['top', 'right', 'bottom', 'left'] as const

export const ChatHeaderTarget = createContext<HTMLElement | null>(null)

export function ChatColumnPicker({ options, onSelect, pinnedIds, mode, side }: {
  options: { id: string; title: string }[]
  onSelect: (id: string) => void
  pinnedIds?: ReadonlySet<string>
} & ({ mode: 'canvas'; side?: never } | { mode?: 'column'; side: 'left' | 'right' })) {
  const { t } = useUI()
  const [open, setOpen] = useState(false)
  const canvas = mode === 'canvas'
  const label = canvas ? t('Add floating chat', 'Agregar chat flotante')
    : side === 'left' ? t('Add column left', 'Agregar columna a la izquierda')
      : t('Add column right', 'Agregar columna a la derecha')
  const Icon = canvas ? Plus : side === 'left' ? TableColumnAddLeft : TableColumnAddRight
  const pinned = options.filter((item) => pinnedIds?.has(item.id))
  const related = options.filter((item) => !pinnedIds?.has(item.id))
  const item = (option: (typeof options)[number]) => <DropdownItem key={option.id}
    elemBefore={pinnedIds?.has(option.id) ? <Pin size={14} aria-hidden="true" /> : undefined}
    onClick={() => { setOpen(false); onSelect(option.id) }}>{option.title}</DropdownItem>
  return <DropdownMenu shouldRenderToParent={canvas} isOpen={open && options.length > 0} onOpenChange={({ isOpen }) => setOpen(isOpen)} placement={canvas ? 'top-end' : side === 'left' ? 'bottom-start' : 'bottom-end'}
    trigger={({ triggerRef, ...props }) => <AtlassianButton {...props} ref={triggerRef}
      appearance={canvas ? 'primary' : 'subtle'} data-alfred-button="icon" data-chat-picker-trigger data-floating-chat-add={canvas || undefined}
      isDisabled={!options.length} aria-label={label} title={canvas && !options.length ? t('No more chats to add', 'No hay más chats para agregar') : label}>
      <span className="alfred-button-content"><Icon size={canvas ? 22 : 16} aria-hidden="true" /></span>
    </AtlassianButton>}>
    {related.length > 0 && <DropdownItemGroup title={pinned.length ? t('Related', 'Relacionadas') : undefined}>{related.map(item)}</DropdownItemGroup>}
    {pinned.length > 0 && <DropdownItemGroup title={t('Pinned', 'Fijadas')}>{pinned.map(item)}</DropdownItemGroup>}
  </DropdownMenu>
}

/** Layout is persisted per workspace. Closing a column never deletes a conversation. */
export function ChatDeck({ conversation, conversations, pinnedIds, render, floatingIds, setFloatingIds, onActiveChatChange }: {
  onActiveChatChange?: (id: string) => void
  floatingIds?: string[]
  setFloatingIds?: Dispatch<SetStateAction<string[]>>
  conversation: Conversation
  conversations: Conversation[]
  pinnedIds: ReadonlySet<string>
  render: (conversation: Conversation) => ReactNode
}) {
  const { t } = useUI()
  const headerTarget = useContext(ChatHeaderTarget)
  const inHeader = (content: ReactNode) => headerTarget ? createPortal(content, headerTarget) : content
  const key = (part: string) => conversation.workspaceGroupId ? layoutKey(conversation.workspaceGroupId, '', part) : layoutKey(conversation.projectId, conversation.workspacePath, part)
  const [ids, setIds] = usePersistentLayout<string[]>(key('columns'), [], stringList)
  const [columnOrder, setColumnOrder] = usePersistentLayout<string[]>(key('column-order'), [], stringList)
  const [localFloating, setLocalFloating] = useState<string[]>([])
  const floating = floatingIds ?? localFloating
  const setFloating = setFloatingIds ?? setLocalFloating
  const [focused, setFocused] = usePersistentLayout<string>(key('focused'), conversation.id, (value): value is string => typeof value === 'string')
  const [positions, setPositions] = usePersistentLayout<Record<string, { x: number; y: number }>>(key('positions'), {}, pointMap)
  const [camera, setCamera] = usePersistentLayout<Camera>(key('camera'), { x: 0, y: 0 }, validCamera)
  const zoom = camera.zoom ?? 1
  const [sizes, setSizes] = usePersistentLayout<Record<string, { x: number; y: number }>>(key('sizes'), {}, pointMap)
  const [maximizedId, setMaximizedId] = useState<string | null>(null)
  const previousFloating = useRef(floating)
  const pan = useRef<{ x: number; y: number; camera: Camera } | null>(null)
  const drag = useRef<{ id: string; pointerId: number; x: number; y: number; origin: { x: number; y: number } } | null>(null)
  const [dragged, setDragged] = useState<{ id: string; x: number; y: number } | null>(null)
  const positionFor = (id: string) => (dragged?.id === id ? dragged : positions[id]) || { x: 16 + Math.max(0, floating.indexOf(id)) * 24, y: 16 + Math.max(0, floating.indexOf(id)) * 24 }
  useEffect(() => {
    const last = floating[floating.length - 1]
    if (last) {
      if (previousFloating.current.join('\0') !== floating.join('\0')) {
        setFocused(last)
        setMaximizedId((current) => current === last ? current : null)
      }
      setPositions((current) => current[last] ? current : {
        ...current,
        [last]: { x: (24 + ((floating.length - 1) % 6) * 28 - camera.x) / zoom, y: (24 + ((floating.length - 1) % 6) * 28 - camera.y) / zoom },
      })
    }
    previousFloating.current = floating
  }, [floating])
  const root = useRef<HTMLDivElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const isFloating = floating.length > 0
  useEffect(() => {
    const node = viewport.current
    if (!node || !isFloating) return
    const desktop = window.matchMedia(desktopCanvas)
    function wheel(event: WheelEvent) {
      if (!node || !event.cancelable || !desktop.matches) return
      const zooming = event.ctrlKey || event.metaKey
      // Leave ordinary scrolling inside a window to its chat, code blocks and editor.
      const target = event.target instanceof Element ? event.target : null
      if (!zooming && !event.shiftKey && target?.closest('.chat-column') && !target.closest('.chat-float-edge')) return
      event.preventDefault()
      if (pan.current || drag.current || node.dataset.maximized === 'true') return
      const mode = event.deltaMode
      const unit = mode === WheelEvent.DOM_DELTA_LINE ? 16 : mode === WheelEvent.DOM_DELTA_PAGE ? node.clientHeight : 1
      const dx = event.deltaX * unit
      const dy = event.deltaY * unit
      if (zooming) {
        const bounds = node.getBoundingClientRect()
        setCamera((current) => zoomCamera(current, (current.zoom ?? 1) * Math.exp(-dy * 0.002), event.clientX - bounds.left, event.clientY - bounds.top))
      } else {
        setCamera((current) => ({ ...current, x: current.x - (event.shiftKey ? dx || dy : dx), y: current.y - (event.shiftKey ? 0 : dy) }))
      }
    }
    node.addEventListener('wheel', wheel, { passive: false })
    return () => node.removeEventListener('wheel', wheel)
  }, [isFloating, setCamera])
  useEffect(() => {
    function saveSizes() {
      if (!window.matchMedia(desktopCanvas).matches) return
      const updates: Record<string, { x: number; y: number }> = {}
      root.current?.querySelectorAll<HTMLElement>('[data-floating="true"]:not([data-maximized="true"])').forEach((element) => {
        if (element.dataset.chatColumn && element.offsetWidth > 0 && element.offsetHeight > 0) {
          updates[element.dataset.chatColumn] = { x: element.offsetWidth, y: element.offsetHeight }
        }
      })
      if (Object.keys(updates).length) setSizes((current) => ({ ...current, ...updates }))
    }
    window.addEventListener('pointerup', saveSizes)
    return () => window.removeEventListener('pointerup', saveSizes)
  }, [setSizes])
  const available = conversations.filter((item) => item.id !== conversation.id)
  const openIds = new Set([conversation.id, ...ids, ...floating])
  const chatsById = new Map([conversation, ...available].map((chat) => [chat.id, chat]))
  const chats = [...new Set([...columnOrder, ...openIds])].flatMap((id) => {
    const chat = openIds.has(id) ? chatsById.get(id) : undefined
    return chat ? [chat] : []
  })
  const columnOptions = available.filter((item) => !openIds.has(item.id))
  const active = floating.length
    ? (floating.includes(focused) ? focused : floating[floating.length - 1])
    : (chats.some((item) => item.id === focused) ? focused : conversation.id)
  const floatOptions = [conversation, ...available].filter((item) => !floating.includes(item.id))
  const maximized = isFloating && maximizedId === active && chats.some((chat) => chat.id === active)
  useEffect(() => { onActiveChatChange?.(active) }, [active, onActiveChatChange])
  function reveal(id: string, asFloating = floating.length > 0) {
    if (id !== maximizedId) setMaximizedId(null)
    if (asFloating) {
      const position = positionFor(id)
      setPositions((current) => current[id] ? current : { ...current, [id]: position })
      setFloating((current) => current.includes(id) ? current : [...current, id])
      setCamera((current) => ({ ...current, x: 24 - position.x * (current.zoom ?? 1), y: 24 - position.y * (current.zoom ?? 1) }))
    }
    setFocused(id)
    requestAnimationFrame(() => {
      const column = Array.from(root.current?.querySelectorAll<HTMLElement>('[data-chat-column]') || []).find((item) => item.dataset.chatColumn === id)
      if (!asFloating || !window.matchMedia(desktopCanvas).matches) column?.scrollIntoView({ block: 'nearest', inline: 'center' })
      column?.focus({ preventScroll: true })
    })
  }
  function addColumn(id: string, anchor: string, side: 'left' | 'right') {
    if (openIds.has(id)) return
    const ordered = chats.map((chat) => chat.id)
    const index = ordered.findIndex((item) => item === anchor)
    ordered.splice(index < 0 ? ordered.length : index + (side === 'right' ? 1 : 0), 0, id)
    setIds((current) => [...current, id])
    setColumnOrder(ordered)
    reveal(id, false)
  }
  function moveColumn(index: number, offset: -1 | 1) {
    const next = index + offset
    if (next < 0 || next >= chats.length) return
    const ordered = chats.map((chat) => chat.id)
    const moved = ordered[index]
    ordered[index] = ordered[next]
    ordered[next] = moved
    setColumnOrder(ordered)
    reveal(moved, false)
  }
  function closeChat(id: string) {
    const remaining = floating.filter((item) => item !== id)
    if (maximizedId === id) setMaximizedId(null)
    setIds((current) => current.filter((item) => item !== id))
    setFloating((current) => current.filter((item) => item !== id))
    reveal(remaining.at(-1) ?? conversation.id, remaining.length > 0)
  }
  function toggleMaximized(id: string) {
    if (!maximized || maximizedId !== id) {
      setFocused(id)
      setMaximizedId(id)
      return
    }
    // Restore the default dimensions rather than an earlier manually resized size.
    setSizes((current) => {
      const next = { ...current }
      delete next[id]
      return next
    })
    setMaximizedId(null)
  }
  function floatColumns() {
    // Offset the windows so every chat has an exposed edge, with the active one on top.
    const ordered = [...chats.filter((chat) => chat.id !== active).map((chat) => chat.id), active]
    const step = Math.min(28, 144 / Math.max(1, ordered.length - 1))
    setPositions((current) => ({ ...current, ...Object.fromEntries(ordered.map((id, index) => [id, {
      x: (24 + index * step - camera.x) / zoom, y: (24 + index * step - camera.y) / zoom,
    }])) }))
    setFloating(ordered)
  }
  function showColumns() {
    setMaximizedId(null)
    setIds(chats.filter((chat) => floating.includes(chat.id) && chat.id !== conversation.id).map((chat) => chat.id))
    setFloating([])
    reveal(active, false)
  }
  function startDrag(event: PointerEvent<HTMLDivElement>, id: string) {
    if (event.button !== 0 || drag.current) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { id, pointerId: event.pointerId, x: event.clientX, y: event.clientY, origin: positionFor(id) }
  }
  function dragPosition(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current
    if (!start || start.pointerId !== event.pointerId) return
    return { id: start.id, x: start.origin.x + (event.clientX - start.x) / zoom, y: start.origin.y + (event.clientY - start.y) / zoom }
  }
  function stopDrag(event: PointerEvent<HTMLDivElement>, commit: boolean) {
    const position = dragPosition(event)
    if (!position) return
    drag.current = null
    setDragged(null)
    if (commit) setPositions((current) => ({ ...current, [position.id]: { x: position.x, y: position.y } }))
  }
  function dragHandle(id: string) {
    return {
      onPointerDown: (event: PointerEvent<HTMLDivElement>) => startDrag(event, id),
      onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
        const position = dragPosition(event)
        if (position) setDragged(position)
      },
      onPointerUp: (event: PointerEvent<HTMLDivElement>) => stopDrag(event, true),
      onPointerCancel: (event: PointerEvent<HTMLDivElement>) => stopDrag(event, false),
      onLostPointerCapture: (event: PointerEvent<HTMLDivElement>) => stopDrag(event, false),
    }
  }
  function adjustZoom(change: number | null) {
    const node = viewport.current
    if (!node) return
    setCamera((current) => zoomCamera(current, change === null ? 1 : (current.zoom ?? 1) + change, node.clientWidth / 2, node.clientHeight / 2))
  }

  const layoutLabel = isFloating ? t('Switch to column view', 'Cambiar a vista en columnas') : t('Switch to floating view', 'Cambiar a vista flotante')
  return <div className="chat-deck" ref={root}>
    {inHeader(<div className="chat-deck-toolbar" data-canvas={isFloating} aria-label={t('Chat layout', 'Disposición de chats')}>
      <Button data-chat-float-control variant="ghost" size="icon"
        aria-label={layoutLabel} title={layoutLabel}
        onClick={isFloating ? showColumns : floatColumns}>
        {isFloating ? <Columns2 size={16} aria-hidden="true" /> : <Dashboard size={16} aria-hidden="true" />}
      </Button>
    </div>)}
    {isFloating && <div className="chat-canvas-dock">
      {!maximized && <div className="chat-canvas-controls">
        <div className="chat-canvas-zoom" role="group" aria-label={t('Canvas zoom', 'Zoom del lienzo')}>
          <Button variant="ghost" size="icon" aria-label={t('Zoom out', 'Alejar')} disabled={zoom <= minZoom} onClick={() => adjustZoom(-0.1)}><Minus size={14} aria-hidden="true" /></Button>
          <Button variant="ghost" aria-label={t('Reset zoom', 'Restablecer zoom')} title={t('Reset zoom', 'Restablecer zoom')} onClick={() => adjustZoom(null)}>{Math.round(zoom * 100)}%</Button>
          <Button variant="ghost" size="icon" aria-label={t('Zoom in', 'Acercar')} disabled={zoom >= maxZoom} onClick={() => adjustZoom(0.1)}><Plus size={14} aria-hidden="true" /></Button>
        </div>
      </div>}
      <ChatColumnPicker mode="canvas" pinnedIds={pinnedIds} options={floatOptions} onSelect={(id) => reveal(id, true)} />
    </div>}
    <div className="chat-columns" ref={viewport} data-canvas={isFloating} data-multiple={chats.length > 1} data-maximized={maximized}
      style={isFloating ? { backgroundPosition: `${camera.x}px ${camera.y}px`, backgroundSize: `${24 * zoom}px ${24 * zoom}px`, '--chat-canvas-zoom': zoom === 1 ? 'none' : zoom } as CSSProperties : undefined}
      tabIndex={floating.length ? 0 : undefined}
      aria-label={floating.length ? t('Chat canvas', 'Lienzo de chats') : undefined}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || !isFloating || maximized) return
        const delta = { ArrowLeft: [80, 0], ArrowRight: [-80, 0], ArrowUp: [0, 80], ArrowDown: [0, -80] }[event.key]
        if (!delta) return
        event.preventDefault()
        setCamera((current) => ({ ...current, x: current.x + delta[0], y: current.y + delta[1] }))
      }}
      onPointerDown={(event) => {
        if (!isFloating || maximized || event.target !== event.currentTarget || event.button !== 0) return
        pan.current = { x: event.clientX, y: event.clientY, camera }
        event.currentTarget.setPointerCapture(event.pointerId)
        event.currentTarget.focus()
      }}
      onPointerMove={(event) => {
        const start = pan.current
        if (start) setCamera({ ...start.camera, x: start.camera.x + event.clientX - start.x, y: start.camera.y + event.clientY - start.y })
      }}
      onPointerUp={() => { pan.current = null }} onPointerCancel={() => { pan.current = null }} onLostPointerCapture={() => { pan.current = null }}>

      {chats.map((chat, index) => {
        const isWindow = floating.includes(chat.id)
        const expanded = maximized && maximizedId === chat.id
        const resizeLabel = expanded ? t('Restore default size', 'Restaurar tamaño predeterminado') : t('Maximize chat', 'Maximizar chat')
        return <section key={chat.id} className="chat-column" tabIndex={-1} data-chat-column={chat.id} data-floating={isWindow} data-maximized={expanded} data-focused={active === chat.id} aria-label={chat.title} style={isWindow && !expanded ? { width: sizes[chat.id]?.x, height: sizes[chat.id]?.y, left: positionFor(chat.id).x * zoom + camera.x, top: positionFor(chat.id).y * zoom + camera.y, zIndex: active === chat.id ? 6 + floating.length : 5 + floating.indexOf(chat.id) } : undefined} onPointerDownCapture={() => setFocused(chat.id)} onFocusCapture={(event) => {
          // A closing picker restores focus to its original trigger. Do not
          // mistake that for switching back to the source column.
          if (!(event.target instanceof Element && event.target.closest('[data-chat-picker-trigger]'))) setFocused(chat.id)
        }}>
          {!isFloating && chat.id !== conversation.id && (!headerTarget || active === chat.id) && inHeader(<div className="chat-column-heading">
            <Button variant="ghost" size="icon" title={t('Close column', 'Cerrar columna')} aria-label={`${t('Close column', 'Cerrar columna')}: ${chat.title}`} onClick={() => closeChat(chat.id)}><X size={15} aria-hidden="true" /></Button>
          </div>)}
          {!isFloating && (chats.length > 1 || columnOptions.length > 0) && <div className="chat-column-heading chat-column-actions" role="group"
            aria-label={`${t('Column actions', 'Acciones de columna')}: ${chat.title}`}>
            <ChatColumnPicker side="left" pinnedIds={pinnedIds} options={columnOptions} onSelect={(id) => addColumn(id, chat.id, 'left')} />
            <Button variant="ghost" size="icon" disabled={index === 0} aria-label={t('Move column left', 'Mover columna a la izquierda')}
              title={t('Move column left', 'Mover columna a la izquierda')} onClick={() => moveColumn(index, -1)}><TableColumnMoveLeft size={16} aria-hidden="true" /></Button>
            <Button variant="ghost" size="icon" disabled={index === chats.length - 1} aria-label={t('Move column right', 'Mover columna a la derecha')}
              title={t('Move column right', 'Mover columna a la derecha')} onClick={() => moveColumn(index, 1)}><TableColumnMoveRight size={16} aria-hidden="true" /></Button>
            <ChatColumnPicker side="right" pinnedIds={pinnedIds} options={columnOptions} onSelect={(id) => addColumn(id, chat.id, 'right')} />
          </div>}
          {isWindow && <div className="chat-float-titlebar">
            <div className="chat-float-title" title={chat.title} {...(!expanded ? dragHandle(chat.id) : {})}>{chat.title}</div>
            <div className="chat-float-actions">
              <Button variant="ghost" size="icon" title={resizeLabel} aria-label={`${resizeLabel}: ${chat.title}`} onClick={() => toggleMaximized(chat.id)}>
                {expanded ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}
              </Button>
              <Button variant="ghost" size="icon" title={t('Close floating chat', 'Cerrar chat flotante')} aria-label={`${t('Close floating chat', 'Cerrar chat flotante')}: ${chat.title}`} onClick={() => closeChat(chat.id)}><X size={16} aria-hidden="true" /></Button>
            </div>
          </div>}
          <div className="chat-column-body">{render(chat)}</div>
          {isWindow && !expanded && floatingEdges.map((edge) => <div key={edge} className="chat-float-edge" data-edge={edge} aria-hidden="true" {...dragHandle(chat.id)} />)}
        </section>
      })}
    </div>
  </div>
}
