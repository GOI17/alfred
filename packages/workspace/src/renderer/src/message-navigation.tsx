import { memo, useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal, flushSync } from 'react-dom'
import type { DisplayMessage } from './chat-messages'
import { useUI } from './ui-preferences'

type Props = { messages: readonly DisplayMessage[]; assistantName?: string; scroller: RefObject<HTMLDivElement | null>; content: RefObject<HTMLDivElement | null>; onNavigate?: () => void; onLatest: () => void }
const selector = '.message-slot[data-role="user"], .message-slot[data-role="assistant"]'
export const MessageNavigation = memo(function MessageNavigation({ messages, assistantName = 'Alfred', scroller, content, onNavigate, onLatest }: Props) {
  const { t } = useUI()
  const tooltipId = useId()
  const entries = messages.filter((message) => message.role === 'user' || message.role === 'assistant')
  // Refresh the DOM snapshot on replacement/reorder, but not on streaming text updates.
  const historyKey = JSON.stringify(entries.map(message => message.id))
  const [active, setActive] = useState(-1)
  const [preview, setPreview] = useState<{ label: string; left: number; top: number; index: number } | null>(null)
  const rail = useRef<HTMLElement>(null)
  const destination = useRef<{ node: HTMLElement; timer: number; tabIndex: string | null } | null>(null)
  function clearDestination() {
    const previous = destination.current
    if (!previous) return
    window.clearTimeout(previous.timer)
    previous.node.removeAttribute('data-navigation-target')
    if (previous.tabIndex === null) previous.node.removeAttribute('tabindex')
    else previous.node.setAttribute('tabindex', previous.tabIndex)
    destination.current = null
  }
  useEffect(() => () => clearDestination(), [])
  // Measure after the chat has restored its reading position in layout effects.
  useEffect(() => {
    const viewport = scroller.current, body = content.current
    if (!viewport || !body) return
    let frame = 0
    const nodes = body.querySelectorAll<HTMLElement>(selector)
    const update = () => {
      frame = 0
      // Lazy bodies above the destination may resize after the initial jump.
      const target = destination.current?.node
      if (target && body.contains(target)) {
        const delta = target.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 24
        if (Math.abs(delta) > 1) viewport.scrollTop += delta
      }
      const top = viewport.getBoundingClientRect().top + 32
      let index = nodes.length ? 0 : -1
      let low = 0, high = nodes.length - 1
      while (low <= high) {
        const middle = (low + high) >>> 1
        if (nodes[middle].getBoundingClientRect().top <= top) { index = middle; low = middle + 1 }
        else high = middle - 1
      }
      if (viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 2) index = nodes.length - 1
      setActive(index)
      // The rail scrolls independently. Reveal the current marker without scrolling
      // the chat or moving keyboard focus (scrollIntoView can move ancestors).
      const nav = rail.current, marker = nav?.children[index]
      if (nav && marker && nav.clientHeight && nav.scrollHeight > nav.clientHeight) {
        const start = nav.getBoundingClientRect().top + nav.clientTop
        const rect = marker.getBoundingClientRect()
        if (rect.top < start) nav.scrollTop += rect.top - start
        else if (rect.bottom > start + nav.clientHeight) nav.scrollTop += rect.bottom - start - nav.clientHeight
      }
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update) }
    viewport.addEventListener('scroll', schedule, { passive: true })
    const release = () => { clearDestination(); schedule() }
    const inputs = ['wheel', 'touchstart', 'pointerdown', 'keydown', 'chat-follow-latest'] as const
    for (const input of inputs) viewport.addEventListener(input, release, { passive: true })
    const observer = new ResizeObserver(schedule)
    observer.observe(viewport); observer.observe(body)
    if (rail.current) observer.observe(rail.current)
    update()
    return () => {
      viewport.removeEventListener('scroll', schedule)
      for (const input of inputs) viewport.removeEventListener(input, release)
      observer.disconnect(); cancelAnimationFrame(frame)
    }
  }, [historyKey, scroller, content])
  useLayoutEffect(() => {
    const dismiss = () => setPreview(null)
    const dismissOnScroll = (event: Event) => {
      if (event.target instanceof Node && event.target.contains(rail.current)) dismiss()
    }
    window.addEventListener('resize', dismiss)
    window.addEventListener('scroll', dismissOnScroll, true)
    return () => { window.removeEventListener('resize', dismiss); window.removeEventListener('scroll', dismissOnScroll, true) }
  }, [])
  function show(button: HTMLButtonElement, label: string, index: number) {
    const rect = button.getBoundingClientRect()
    setPreview({ label, index, left: Math.max(8, Math.min(rect.right + 10, window.innerWidth - 288)), top: Math.max(8, Math.min(rect.top, window.innerHeight - 130)) })
  }
  if (!entries.length) return null
  return <>
    <nav ref={rail} className="message-navigation" aria-label={`${t('Messages', 'Mensajes')}: ${active + 1} / ${entries.length}`}>
      {entries.map((message, index) => {
        const text = (message.text.trim() || message.attachments?.map((file) => file.name).join(', ') || t('Attachments', 'Adjuntos')).replace(/\s+/g, ' ')
        const excerpt = text.length > 160 ? `${text.slice(0, 157)}…` : text
        const label = `${index + 1} / ${entries.length} · ${message.role === 'user' ? t('You', 'Tú') : assistantName}: ${excerpt}`
        return <button key={message.id} type="button" aria-label={label} aria-describedby={preview?.index === index ? tooltipId : undefined} aria-current={index === active ? 'location' : undefined}
          onMouseEnter={(event) => show(event.currentTarget, label, index)} onMouseLeave={() => setPreview(null)}
          onFocus={(event) => show(event.currentTarget, label, index)} onBlur={() => setPreview(null)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') { setPreview(null); return }
            const buttons = rail.current?.querySelectorAll('button')
            if (!buttons) return
            const next = event.key === 'ArrowDown' ? Math.min(index + 1, buttons.length - 1) : event.key === 'ArrowUp' ? Math.max(index - 1, 0) : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : undefined
            if (next !== undefined) { event.preventDefault(); buttons[next]?.focus() }
          }}
          onClick={() => {
            const viewport = scroller.current, target = content.current?.querySelectorAll<HTMLElement>(selector)[index]
            if (!viewport || !target) return
            if (index === entries.length - 1) { setPreview(null); onLatest(); return }
            viewport.dispatchEvent(new Event('chat-follow-latest')) // Release any saved reading anchor before jumping.
            onNavigate?.()
            flushSync(() => target.dispatchEvent(new Event('reveal-message')))
            const tabIndex = target.getAttribute('tabindex')
            target.tabIndex = -1
            target.dataset.navigationTarget = 'true'
            viewport.scrollTop += target.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 24
            target.focus({ preventScroll: true })
            destination.current = { node: target, tabIndex, timer: window.setTimeout(clearDestination, 2400) }
            setPreview(null)
          }}><span aria-hidden="true" /></button>
      })}
    </nav>
    {preview && createPortal(<div id={tooltipId} role="tooltip" className="message-preview" style={{ left: preview.left, top: preview.top }}>{preview.label}</div>, document.body)}
  </>
})
