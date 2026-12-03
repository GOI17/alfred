import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUpRight, Globe } from './components/ui/icon'
import { useUI } from './ui-preferences'
import { openBrowserLink } from './open-browser-link'

export function ChatWebLink({ href, conversationId, children, className, title }: {
  href: string; conversationId: string; children: ReactNode; className?: string; title?: string
}) {
  const { t } = useUI()
  const link = useRef<HTMLAnchorElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [point, setPoint] = useState<{ x: number; y: number }>()
  const close = () => {
    setPoint(undefined)
    link.current?.focus({ preventScroll: true })
  }
  const openFromKeyboard = () => {
    const rect = link.current?.getBoundingClientRect()
    if (rect) setPoint({ x: rect.left, y: rect.bottom })
  }
  useLayoutEffect(() => {
    if (!point || !menu.current) return
    const element = menu.current
    const { width, height } = element.getBoundingClientRect()
    element.style.left = `${Math.max(8, Math.min(point.x, innerWidth - width - 8))}px`
    element.style.top = `${Math.max(8, Math.min(point.y, innerHeight - height - 8))}px`
    element.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true })
    const dismiss = (event: Event) => { if (!(event.target instanceof Node) || !element.contains(event.target)) setPoint(undefined) }
    document.addEventListener('pointerdown', dismiss, true)
    window.addEventListener('resize', dismiss)
    window.addEventListener('scroll', dismiss, true)
    return () => {
      document.removeEventListener('pointerdown', dismiss, true)
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('scroll', dismiss, true)
    }
  }, [point])
  return <>
    <a ref={link} href={href} className={className} title={title} target="_blank" rel="noopener noreferrer" aria-haspopup="menu" aria-expanded={!!point}
      onContextMenu={event => {
        event.preventDefault()
        if (event.clientX || event.clientY) setPoint({ x: event.clientX, y: event.clientY })
        else openFromKeyboard()
      }} onKeyDown={event => {
        if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
        event.preventDefault()
        openFromKeyboard()
      }}>{children}</a>
    {point && createPortal(<div ref={menu} className="chat-link-menu" role="menu" aria-label={t('Open link', 'Abrir enlace')}
      onContextMenu={event => event.preventDefault()}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setPoint(undefined) }}
      onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return }
        if (event.key === 'Tab') { close(); return }
        if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'))
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (items.findIndex(item => item === document.activeElement) + items.length + (event.key === 'ArrowDown' ? 1 : -1)) % items.length
        items[next]?.focus({ preventScroll: true })
      }}>
      <a href={href} target="_blank" rel="noopener noreferrer" role="menuitem" tabIndex={-1} onClick={close}><ArrowUpRight size={15} />{t('Open in default browser', 'Abrir en el navegador predeterminado')}</a>
      <button type="button" role="menuitem" tabIndex={-1} onClick={() => {
        close()
        openBrowserLink({ conversationId, url: href })
      }}><Globe size={15} />{t('Open in Alfred Workspace', 'Abrir en Alfred Workspace')}</button>
    </div>, document.body)}
  </>
}
