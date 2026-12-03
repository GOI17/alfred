import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { parseQuote, QUOTE_PREFIX, quoteMarkdown, quoteRange, type ChatQuote } from './chat-quotes'
import { useUI } from './ui-preferences'
import { Button } from './components/ui/button'
import { MessageSquarePlus } from './components/ui/icon'

type Props = {
  scroller: RefObject<HTMLDivElement | null>
  disabled: boolean
  onAdd: (text: string) => void
  onNavigate: () => void
}
export function ChatQuotes({ scroller, disabled, onAdd, onNavigate }: Props) {
  const { t } = useUI()
  const [pending, setPending] = useState<{ quote: ChatQuote; range: Range } | null>(null)
  const [notice, setNotice] = useState('')
  const popup = useRef<HTMLDivElement>(null)
  const callbacks = useRef({ onAdd, onNavigate, t })
  callbacks.current = { onAdd, onNavigate, t }
  useLayoutEffect(() => {
    const action = popup.current, viewport = scroller.current
    if (!pending || disabled || !action || !viewport) return
    const { range } = pending
    const visual = window.visualViewport
    const touch = matchMedia('(pointer: coarse)')
    const place = () => {
      const inset = 8
      const left = visual?.offsetLeft ?? 0, top = visual?.offsetTop ?? 0
      const width = visual?.width ?? document.documentElement.clientWidth
      const height = visual?.height ?? document.documentElement.clientHeight
      const right = left + width, bottom = top + height
      const clip = viewport.getBoundingClientRect()
      // Anchor to a visible line, not the union of the selection's rectangles:
      // a wrapped selection can extend beyond the scrolled history.
      const lines = Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0 &&
        rect.right > Math.max(left, clip.left) && rect.left < Math.min(right, clip.right) &&
        rect.bottom > Math.max(top, clip.top) && rect.top < Math.min(bottom, clip.bottom))
      const anchor = touch.matches ? lines.at(-1) : lines[0]
      if (!anchor) { action.style.visibility = 'hidden'; return }
      action.style.maxWidth = `${Math.max(0, width - 2 * inset)}px`
      const { width: actionWidth, height: actionHeight } = action.getBoundingClientRect()
      const above = anchor.top - actionHeight - inset, below = anchor.bottom + inset
      const fitsAbove = above >= top + inset, fitsBelow = below + actionHeight <= bottom - inset
      // Stay below on touch when possible so the native selection menu can sit above.
      const y = fitsBelow && (touch.matches || !fitsAbove) ? below : above
      action.style.left = `${Math.max(left + inset, Math.min(anchor.left, right - actionWidth - inset))}px`
      action.style.top = `${Math.max(top + inset, Math.min(y, bottom - actionHeight - inset))}px`
      action.style.visibility = 'visible'
    }
    let frame = 0
    const schedule = () => {
      if (frame) return
      frame = requestAnimationFrame(() => { frame = 0; place() })
    }
    place()
    const observer = new ResizeObserver(schedule)
    observer.observe(viewport); observer.observe(action)
    window.addEventListener('scroll', schedule, true)
    window.addEventListener('resize', schedule)
    visual?.addEventListener('scroll', schedule)
    visual?.addEventListener('resize', schedule)
    return () => {
      cancelAnimationFrame(frame); observer.disconnect()
      window.removeEventListener('scroll', schedule, true)
      window.removeEventListener('resize', schedule)
      visual?.removeEventListener('scroll', schedule)
      visual?.removeEventListener('resize', schedule)
    }
  }, [pending, disabled, scroller])
  useEffect(() => {
    const viewport = scroller.current
    const panel = viewport?.closest('.chat-panel')
    if (!viewport || !panel) return
    let frame = 0, timer = 0, navigating = false
    let target: HTMLElement | null = null
    let selectedRange: Range | null = null
    const clear = () => {
      cancelAnimationFrame(frame); window.clearTimeout(timer)
      target?.removeAttribute('data-navigation-target'); target = null
      navigating = false
      const selection = window.getSelection()
      if (selectedRange && selection?.rangeCount && selection.getRangeAt(0) === selectedRange) selection.removeAllRanges()
      selectedRange = null
    }
    const update = () => {
      if (navigating || disabled) { setPending(null); return }
      const selection = window.getSelection()
      if (!selection || selection.isCollapsed || selection.rangeCount !== 1) { setPending(null); return }
      const range = selection.getRangeAt(0)
      const element = range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer as Element : range.startContainer.parentElement
      const block = element?.closest<HTMLElement>('.markdown')
      const slot = block?.closest<HTMLElement>('.message-slot')
      if (!block || !slot || !viewport.contains(slot) || !block.contains(range.endContainer) || !slot.dataset.messageId) { setPending(null); return }
      const prefix = document.createRange()
      prefix.selectNodeContents(block); prefix.setEnd(range.startContainer, range.startOffset)
      const text = range.toString()
      if (!text.trim() || text.length > 8000) { setPending(null); return }
      setPending({ quote: { messageId: slot.dataset.messageId, block: Array.from(slot.querySelectorAll('.markdown')).indexOf(block), start: prefix.toString().length, text }, range })
    }
    const dismiss = () => setPending(null)
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { dismiss(); clear() } }
    const pointer = (event: PointerEvent) => { if (!popup.current?.contains(event.target as Node)) { clear(); dismiss() } }
    const click = (event: Event) => {
      const link = event.target instanceof Element ? event.target.closest('a') : null
      if (link?.closest('.chat-panel') !== panel) return
      const href = link?.getAttribute('href') || ''
      if (!href.startsWith(QUOTE_PREFIX)) return
      event.preventDefault(); event.stopPropagation(); clear(); dismiss(); setNotice('')
      const quote = parseQuote(href)
      const slot = quote && Array.from(viewport.querySelectorAll<HTMLElement>('.message-slot')).find(node => node.dataset.messageId === quote.messageId)
      if (!slot || !quote) { setNotice(callbacks.current.t('Quote source unavailable.', 'El origen de la cita no está disponible.')); return }
      navigating = true; target = slot
      callbacks.current.onNavigate()
      flushSync(() => slot.dispatchEvent(new Event('reveal-message')))
      slot.dataset.navigationTarget = 'true'
      // Markdown can still be loading after revealing a virtualized message.
      let attempts = 0
      const reveal = () => {
        const block = slot.querySelectorAll<HTMLElement>('.markdown')[quote.block]
        const details = block?.closest('details')
        if (details) details.open = true
        const range = block && quoteRange(block, quote)
        const rect = range?.getBoundingClientRect() || slot.getBoundingClientRect()
        viewport.scrollTop += rect.top - viewport.getBoundingClientRect().top - 48
        if (range) {
          const selection = window.getSelection()
          selection?.removeAllRanges(); selection?.addRange(range); selectedRange = selection?.rangeCount ? selection.getRangeAt(0) : null
        } else if (++attempts < 60) { frame = requestAnimationFrame(reveal); return }
        else setNotice(callbacks.current.t('Source message found; the selected text has changed.', 'Mensaje de origen encontrado; el texto seleccionado ha cambiado.'))
        timer = window.setTimeout(clear, 3000)
      }
      reveal()
    }
    document.addEventListener('selectionchange', update)
    document.addEventListener('pointerdown', pointer)
    document.addEventListener('keydown', key)
    panel.addEventListener('click', click)
    viewport.addEventListener('wheel', clear, { passive: true })
    return () => {
      clear()
      document.removeEventListener('selectionchange', update)
      document.removeEventListener('pointerdown', pointer)
      document.removeEventListener('keydown', key)
      panel.removeEventListener('click', click)
      viewport.removeEventListener('wheel', clear)
    }
  }, [scroller, disabled])
  return <>
    {notice && <span role="status" style={{ position: 'absolute', bottom: 8, left: 16, background: 'var(--surface)', padding: 8 }}>{notice}</span>}
    {!disabled && pending && createPortal(<div ref={popup} className="chat-quote-action" onPointerDown={event => event.preventDefault()}>
      <Button type="button" variant="secondary" command={false} onClick={() => {
        const markdown = quoteMarkdown(pending.quote, t('View source', 'Ver origen'))
        // Clear the history selection before transferring focus, not after the
        // browser has started editing in the textarea.
        window.getSelection()?.removeAllRanges()
        setPending(null); setNotice('')
        callbacks.current.onAdd(markdown)
      }}><MessageSquarePlus size={16} aria-hidden="true" />{t('Add to chat', 'Añadir al chat')}</Button>
    </div>, document.body)}
  </>
}
