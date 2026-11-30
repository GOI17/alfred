import { useContext, useId, useLayoutEffect, useRef, type ButtonHTMLAttributes } from 'react'
import { Undo2, ArrowLeft, type WorkspaceIcon } from './icon'
import { CommandScope, workspaceCommands } from '../../command-registry'
import AtlassianButton from '@atlaskit/button/new'

type Variant = 'default' | 'secondary' | 'ghost' | 'danger'
type Size = 'default' | 'icon' | 'small' | 'action-row'
const appearances = { default: 'primary', secondary: 'default', ghost: 'subtle', danger: 'danger' } as const

export function Button({
  variant = 'default',
  size = 'default',
  disabled,
  children,
  command,
  commandIcon,
  defaultAction,
  confirmOnFocus,
  cancelAction,
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className'> & { variant?: Variant; size?: Size; command?: string | false; commandIcon?: WorkspaceIcon; defaultAction?: boolean; confirmOnFocus?: boolean; cancelAction?: boolean }) {
  const id = useId()
  const scope = useContext(CommandScope)
  const element = useRef<HTMLButtonElement>(null)
  const label = command === false ? undefined : command || props['aria-label'] || props.title || (typeof children === 'string' ? children : undefined)
  const current = useRef({ label, disabled, commandIcon })
  useLayoutEffect(() => { current.current = { label, disabled, commandIcon } })
  useLayoutEffect(() => workspaceCommands.register(`button-${id}`, {
    scope,
    available: () => !!current.current.label && !!element.current?.isConnected && !element.current.closest('[role="dialog"]') && !!element.current.getClientRects().length,
    command: () => ({ id: `button-${id}`, label: current.current.label || '', icon: current.current.commandIcon, disabled: current.current.disabled || element.current?.getAttribute('aria-disabled') === 'true', run: () => element.current?.click() }),
  }), [id, scope])
  const shortcut = cancelAction ? 'Backspace' : defaultAction || confirmOnFocus ? 'Enter' : undefined
  const ShortcutIcon = cancelAction ? ArrowLeft : Undo2
  return <AtlassianButton type="button" {...props} ref={element} isDisabled={disabled}
    appearance={appearances[variant]} spacing={size === 'small' ? 'compact' : 'default'}
    data-dialog-default={defaultAction || undefined} data-dialog-cancel={cancelAction || undefined}
    aria-keyshortcuts={shortcut ?? props['aria-keyshortcuts']}
    data-alfred-primary={variant === 'default' || undefined} data-alfred-button={size}><span className="alfred-button-content">{children}{shortcut && <kbd title={shortcut} aria-hidden="true"><ShortcutIcon size={14} /></kbd>}</span></AtlassianButton>
}
