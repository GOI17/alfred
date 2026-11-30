import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useUI } from '../../ui-preferences'
import { X } from './icon'
import { Button } from './button'

type Props = {
  open: boolean
  onClose: () => void
  title: string
  description: string
  className?: string
  children: ReactNode
  onOpenAutoFocus?: (event: Event) => void
  onCloseAutoFocus?: (event: Event) => void
}

function OpenDialog({ onClose, title, description, className, children, onOpenAutoFocus, onCloseAutoFocus }: Omit<Props, 'open'>) {
  const { t } = useUI()
  const modal = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const titleId = useId()
  const descriptionId = useId()
  const callbacks = useRef({ onOpenAutoFocus, onCloseAutoFocus })
  useLayoutEffect(() => { callbacks.current = { onOpenAutoFocus, onCloseAutoFocus } })
  useLayoutEffect(() => {
    const node = modal.current!
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    node.showModal()
    const event = new Event('openAutoFocus', { cancelable: true })
    callbacks.current.onOpenAutoFocus?.(event)
    if (!event.defaultPrevented) (node.querySelector<HTMLElement>('[data-dialog-focus]') || heading.current)?.focus({ preventScroll: true })
    return () => {
      node.close()
      queueMicrotask(() => {
        if (node.open) return
        const event = new Event('closeAutoFocus', { cancelable: true })
        callbacks.current.onCloseAutoFocus?.(event)
        if (!event.defaultPrevented && document.activeElement === document.body && opener?.isConnected) opener.focus({ preventScroll: true })
      })
    }
  }, [])
  return createPortal(<dialog ref={modal} className={className ? `workspace-dialog ${className}` : 'workspace-dialog'} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={description ? descriptionId : undefined}
    onSubmit={(event) => event.stopPropagation()}
    onCancel={(event) => { if (event.target === event.currentTarget) { event.preventDefault(); event.stopPropagation(); onClose() } }}
    onKeyDownCapture={(event) => {
      // Some select widgets consume Escape even when their listbox is closed.
      const target = event.target
      if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing && target instanceof HTMLElement &&
          target.closest('dialog') === event.currentTarget && target.closest('[role="combobox"][aria-expanded="false"]')) {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }
    }}
    onKeyDown={(event) => {
      const target = event.target
      const node = event.currentTarget
      if (!(target instanceof HTMLElement) || target.closest('dialog') !== node || event.defaultPrevented) return
      if (event.key === 'Tab') {
        const stops = Array.from(node.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], summary, [tabindex], [contenteditable="true"]'))
          .filter((item) => item.tabIndex >= 0 && !item.matches(':disabled,[aria-disabled="true"]') && item.getClientRects().length > 0 && getComputedStyle(item).visibility !== 'hidden')
        const first = stops[0], last = stops.at(-1)
        if (!first || (event.shiftKey ? target === first || !stops.includes(target) : target === last)) {
          event.preventDefault(); (event.shiftKey ? last : first)?.focus()
        }
        return
      }
      if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      if (event.key !== 'Enter' && event.key !== 'Backspace') return
      const cancelling = event.key === 'Backspace'
      if (cancelling) {
        // Backspace must still edit text and stay inside custom picker widgets.
        if (target.isContentEditable || target.closest('input:not([type="checkbox"], [type="radio"]), textarea, select, [role="textbox"], [role="searchbox"], [role="combobox"], [role="listbox"], [role="menu"], [aria-expanded="true"]')) return
      } else if (target.isContentEditable || target.closest('button, a, summary, select, textarea, [role="combobox"]')) {
        // Preserve native activation, open pickers, and multiline editing.
        return
      }
      const action = node.querySelector<HTMLButtonElement>(cancelling ? 'button[data-dialog-cancel]' : 'button[data-dialog-default]')
      if (!action) return
      event.preventDefault()
      event.stopPropagation()
      if (event.repeat) return
      if (!action.matches(':disabled,[aria-disabled="true"]') && action.getClientRects().length && getComputedStyle(action).visibility !== 'hidden') action.click()
    }}>
    <header className="dialog-heading ads-dialog-heading">
      <h2 id={titleId} ref={heading} tabIndex={-1}>{title}</h2>
      <Button variant="ghost" size="icon" aria-label={t('Close', 'Cerrar')} onClick={onClose}><X size={18} /></Button>
    </header>
    <div className="ads-dialog-body">
      {description && <p id={descriptionId} className="muted workspace-dialog-description">{description}</p>}
      {children}
    </div>
  </dialog>, document.body)
}

export function Dialog({ open, ...props }: Props) {
  return open ? <OpenDialog {...props} /> : null
}
