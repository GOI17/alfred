import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { isLoopbackHost } from '../../shared/loopback-host'
import { api, errorMessage } from './api'
import { useUI } from './ui-preferences'

const path = '/codex-history'
const Preferences = createContext<{ enabled?: boolean; local: boolean; busy: boolean; error: string; change?: (enabled: boolean) => void }>({ local: false, busy: false, error: '' })

export function CodexHistoryPreferences({ children }: { children: ReactNode }) {
  const local = isLoopbackHost(location.hostname)
  const [enabled, setEnabled] = useState<boolean>()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (!local) return
    const controller = new AbortController()
    void api<{ enabled: boolean }>(path, undefined, 'GET', controller.signal).then(result => {
      if (!controller.signal.aborted) setEnabled(result.enabled)
    }).catch(error => { if (!controller.signal.aborted) setError(errorMessage(error)) })
    return () => controller.abort()
  }, [local])
  async function change(next: boolean) {
    if (!local || saving || enabled === undefined) return
    setSaving(true)
    setError('')
    try { setEnabled((await api<{ enabled: boolean }>(path, { enabled: next }, 'PUT')).enabled) }
    catch (error) { setError(errorMessage(error)) }
    finally { setSaving(false) }
  }
  return <Preferences.Provider value={{ local, enabled, busy: saving, error, change }}>{children}</Preferences.Provider>
}

export function useCodexHistoryPreferences() { return useContext(Preferences) }

export function CodexHistorySetting() {
  const { t } = useUI()
  const { enabled, local, busy, error, change } = useCodexHistoryPreferences()
  return <div className="codex-history-setting">
    <label className="harness-checkbox"><input type="checkbox" disabled={enabled === undefined || busy} checked={enabled === true} onChange={event => change?.(event.target.checked)} />
      {t('Show Codex chats', 'Mostrar chats de Codex')}
    </label>
    <p className="field-note">{local
      ? t('Automatically discover local Codex sessions. Alfred shows them in read-only mode without importing them.', 'Descubre automáticamente las sesiones locales de Codex. Alfred las muestra en modo de solo lectura sin importarlas.')
      : t('Open Alfred at its local address to view Codex history.', 'Abre Alfred desde su dirección local para ver el historial de Codex.')}</p>
    {error && <p role="alert" className="error-text">{error}</p>}
  </div>
}
