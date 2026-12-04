import { useRef, useState, type ReactNode } from 'react'
import type { BrowserDockState } from '../../shared/contracts'
import { api, errorMessage } from './api'
import { BrowserPanel } from './browser-panel'
import { Button } from './components/ui/button'
import { Globe, Plus, X } from './components/ui/icon'
import { useUI } from './ui-preferences'
import './assets/workspace-browser.css'

export function WorkspaceBrowser({ conversationId, dock, controls, shown }: {
  conversationId: string; dock?: BrowserDockState; controls: ReactNode; shown: boolean
}) {
  const { t } = useUI()
  const tabs = dock?.tabs ?? []
  const [selection, setSelection] = useState<{ id: string; latest?: string }>()
  const [titles, setTitles] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const tabList = useRef<HTMLDivElement>(null)
  const lastOpen = dock?.openTabId
  const active = tabs.find(tab => tab.id === (selection?.latest === lastOpen ? selection?.id : lastOpen)) ?? tabs.at(-1)
  const base = `/conversations/${conversationId}`
  async function change(action: () => Promise<unknown>) {
    setError('')
    setPending(true)
    try { await action() } catch (cause) { setError(errorMessage(cause)) }
    finally { setPending(false) }
  }
  function add(url?: string) {
    return change(() => api(`${base}/browser-tabs`, url ? { url } : {}))
  }
  function select(id: string) { setSelection({ id, latest: lastOpen }) }
  return <>
    <div className="tool-dock-heading workspace-browser-chrome">
      <div className="workspace-browser-tabs" role="tablist" aria-label={t('Browser tabs', 'Pestañas del navegador')} ref={tabList}>
        {tabs.map((tab, index) => <div className="workspace-browser-tab" key={tab.id} data-selected={tab.id === active?.id}>
          <button type="button" role="tab" id={`browser-tab-${tab.id}`} aria-controls={`browser-page-${tab.id}`} aria-selected={tab.id === active?.id}
            tabIndex={tab.id === active?.id ? 0 : -1} title={titles[tab.id] ?? tab.label} onClick={() => select(tab.id)} onKeyDown={event => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
              event.preventDefault()
              const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
              select(tabs[next].id)
              tabList.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()
            }}><Globe size={13} /><span>{titles[tab.id] ?? tab.label ?? t('New tab', 'Nueva pestaña')}</span></button>
          <Button variant="ghost" size="icon" command={false} disabled={pending} aria-label={`${t('Close tab', 'Cerrar pestaña')} ${index + 1}`} onClick={() => {
            if (tab.id === active?.id) {
              const neighbor = tabs[index + 1] ?? tabs[index - 1]
              if (neighbor) tabList.current?.querySelector<HTMLButtonElement>(`#browser-tab-${neighbor.id}`)?.focus()
            }
            void change(async () => {
              await api(`${base}/browser-tabs/${tab.id}`, undefined, 'DELETE')
              setTitles(previous => { const next = { ...previous }; delete next[tab.id]; return next })
            })
          }}><X size={12} /></Button>
        </div>)}
      </div>
      <Button variant="ghost" size="icon" disabled={pending || tabs.length >= 8} aria-label={t('New browser tab', 'Nueva pestaña del navegador')} title={t('New browser tab', 'Nueva pestaña del navegador')} onClick={() => void add()}><Plus size={16} /></Button>
      {controls}
    </div>
    {error && <div className="browser-error" role="alert">{error}</div>}
    <div className="pane-content tool-session" role={active ? 'tabpanel' : undefined} id={active && `browser-page-${active.id}`} aria-labelledby={active && `browser-tab-${active.id}`}>
      <BrowserPanel key={active?.id ?? 'empty'} endpoint={active && `${base}/browser/${active.id}`} onOpen={add} busy={pending} shown={shown}
        onTitle={(title) => {
          if (active) setTitles(previous => previous[active.id] === title ? previous : { ...previous, [active.id]: title })
        }} />
    </div>
  </>
}
