import { createContext } from 'react'
import type { WorkspaceIcon } from './components/ui/icon'

export const CommandScope = createContext<string | undefined>(undefined)
export const OpenCommandPalette = createContext<((conversationId: string) => void) | null>(null)

export type WorkspaceCommand = { id: string; label: string; run: () => void; disabled?: boolean; icon?: WorkspaceIcon }
type Registration = { scope?: string; command: () => WorkspaceCommand; available: () => boolean }

// Components own their commands and unregister on unmount. No document traversal,
// synthetic event objects or retained references to removed UI controls.
export class CommandRegistry {
  private entries = new Map<string, Registration>()
  register(id: string, registration: Registration) {
    this.entries.set(id, registration)
    return () => { if (this.entries.get(id) === registration) this.entries.delete(id) }
  }
  commands(scope?: string): WorkspaceCommand[] {
    return Array.from(this.entries).filter(([, entry]) => (!entry.scope || entry.scope === scope) && entry.available()).map(([id, entry]) => {
      const command = entry.command()
      return { ...command, run: () => {
        // Recheck permissions/disabled state when executing, not just when opening.
        if (this.entries.get(id) !== entry || !entry.available()) return
        const current = entry.command()
        if (!current.disabled) current.run()
      } }
    })
  }
}
export const workspaceCommands = new CommandRegistry()
