import { useEffect, useState } from 'react'
import { Button } from './components/ui/button'
import { Dialog } from './components/ui/dialog'
import { useUI } from './ui-preferences'

type InstallChoice = { outcome: 'accepted' | 'dismissed' }
interface InstallPrompt extends Event {
  prompt(): Promise<InstallChoice | undefined>
  userChoice?: Promise<InstallChoice>
}

const reminderKey = 'alfred.webapp.installReminderAfter'
const reminderDelay = 30 * 24 * 60 * 60 * 1000
const displayMode = '(display-mode: standalone), (display-mode: window-controls-overlay), (display-mode: minimal-ui)'

function isInstallPrompt(event: Event): event is InstallPrompt {
  return 'prompt' in event && typeof event.prompt === 'function'
}

function inAppWindow() {
  return matchMedia(displayMode).matches || ('standalone' in navigator && navigator.standalone === true)
}

function manualInstallMethod() {
  const ua = navigator.userAgent
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios'
  if (/Android/.test(ua) && /Chrome|Firefox|EdgA|SamsungBrowser/.test(ua)) return 'android'
  if (/Edg\//.test(ua)) return 'edge'
  if (/Chrome\//.test(ua)) return 'chrome'
  if (/Macintosh/.test(ua) && Number(/Version\/(\d+).*Safari/.exec(ua)?.[1]) >= 17) return 'safari'
}

export function useWebappInstall(authenticated: boolean) {
  const { t } = useUI()
  const [standalone, setStandalone] = useState(inAppWindow)
  const [installed, setInstalled] = useState(false)
  const [prompt, setPrompt] = useState<InstallPrompt>()
  const [showHelp, setShowHelp] = useState(false)
  const [busy, setBusy] = useState(false)
  const [dismissed, setDismissed] = useState(() => {
    try { return Number(localStorage.getItem(reminderKey)) > Date.now() }
    catch { return false }
  })
  useEffect(() => {
    const query = matchMedia(displayMode)
    function updateMode() { setStandalone(inAppWindow()) }
    function offer(event: Event) {
      if (!isInstallPrompt(event)) return
      event.preventDefault()
      setPrompt(event)
    }
    function done() { setInstalled(true); setPrompt(undefined); setShowHelp(false) }
    query.addEventListener('change', updateMode)
    window.addEventListener('beforeinstallprompt', offer)
    window.addEventListener('appinstalled', done)
    return () => {
      query.removeEventListener('change', updateMode)
      window.removeEventListener('beforeinstallprompt', offer)
      window.removeEventListener('appinstalled', done)
    }
  }, [])
  useEffect(() => {
    if (authenticated && window.isSecureContext && 'serviceWorker' in navigator)
      void navigator.serviceWorker.register('/sw.js').catch(() => { /* installation remains optional */ })
  }, [authenticated])

  const manual = manualInstallMethod()
  const available = authenticated && window.isSecureContext && !standalone && !installed && !!(prompt || manual)
  const title = t('Install Alfred Workspace', 'Instala Alfred Workspace')
  function dismiss() {
    setDismissed(true)
    try { localStorage.setItem(reminderKey, String(Date.now() + reminderDelay)) } catch { /* hide for this view */ }
  }
  async function install() {
    if (!available || busy) return
    if (!prompt) { setShowHelp(true); return }
    setBusy(true)
    try {
      const choice = await prompt.prompt() ?? await prompt.userChoice
      if (choice?.outcome === 'accepted') setInstalled(true)
      else if (choice?.outcome === 'dismissed') dismiss()
    } catch {
      if (manual) setShowHelp(true)
    } finally { setPrompt(current => current === prompt ? undefined : current); setBusy(false) }
  }
  const instructions = {
    ios: t('Open the Share menu and choose Add to Home Screen. If unavailable, open this address in Safari.', 'Abre Compartir y elige Añadir a pantalla de inicio. Si no aparece, abre esta dirección en Safari.'),
    android: t('Open the browser menu and choose Install app or Add to Home screen.', 'Abre el menú del navegador y elige Instalar aplicación o Añadir a la pantalla de inicio.'),
    chrome: t('Open Chrome’s menu and choose Cast, save and share → Install page as app.', 'Abre el menú de Chrome y elige Enviar, guardar y compartir → Instalar página como aplicación.'),
    edge: t('Open the Edge menu and choose Apps → Install this site as an app.', 'Abre el menú de Edge y elige Aplicaciones → Instalar este sitio como aplicación.'),
    safari: t('In Safari, choose File → Add to Dock.', 'En Safari, elige Archivo → Añadir al Dock.'),
  }
  const banner = available && !dismissed ? <aside className="connection-banner install-banner" aria-label={title}>
    <div><strong>{title}</strong><div>{t('Open it from your desktop or home screen in its own window.', 'Ábrelo desde tu escritorio o pantalla de inicio en una ventana propia.')}</div></div>
    <div className="install-banner-actions">
      <Button command={false} size="small" disabled={busy} onClick={() => void install()}>{prompt ? t('Install', 'Instalar') : t('How to install', 'Cómo instalar')}</Button>
      <Button command={false} variant="ghost" size="small" onClick={dismiss}>{t('Not now', 'Ahora no')}</Button>
    </div>
  </aside> : null
  const help = available && showHelp && manual ? <Dialog title={title} description={instructions[manual]} open onClose={() => setShowHelp(false)}><div className="dialog-actions"><Button onClick={() => setShowHelp(false)}>{t('Close', 'Cerrar')}</Button></div></Dialog> : null
  return { available, title, install, banner, help }
}
