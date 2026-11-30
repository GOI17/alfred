import { useTunnelStatus, type TunnelStatus } from './use-tunnel-status'
import { lazy, Suspense, useEffect, useEffectEvent, useRef, useState } from 'react'
const QRCodeSVG = lazy(() => import('qrcode.react').then(module => ({ default: module.QRCodeSVG })))
import { ArrowUpRight, ScanQrCode, Copy } from './components/ui/icon'
import { api, errorMessage } from './api'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'
import { Dialog } from './components/ui/dialog'
import { useUI } from './ui-preferences'
import { readClipboardCode, readConnectionCode } from './connection-code'
const ConnectionQrScanner = lazy(() => import('./connection-qr-scanner').then(module => ({ default: module.ConnectionQrScanner })))

export function Login({ connected }: { connected: () => Promise<void> }) {
  const { t } = useUI()
  const [code, setCode] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [fromLink, setFromLink] = useState(false)
  const [copied, setCopied] = useState(false)
  const [scanned, setScanned] = useState(false)
  const standalone = window.matchMedia('(display-mode: standalone)').matches || ('standalone' in navigator && navigator.standalone === true)
  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.slice(1))
    const incoming = params.get('connectionCode')
    if (!incoming) return
    setCode(incoming)
    setFromLink(true)
    params.delete('connectionCode')
    const hash = params.toString()
    window.history.replaceState(null, '', window.location.pathname + window.location.search + (hash ? '#' + hash : ''))
  }, [])
  function parse(value: string, linkOnly = false) {
    const result = readConnectionCode(value, window.location.origin, linkOnly)
    if (result.error) {
      setError(result.error === 'different-server'
        ? t('This link belongs to another server. Open Alfred installed from the same address shown on your computer.', 'Este enlace pertenece a otro servidor. Abre Alfred instalado desde la misma dirección que muestra tu computadora.')
        : t('Use an Alfred connection QR, or paste a valid connection code or link.', 'Usa un QR de conexión de Alfred, o pega un código o enlace de conexión válido.'))
      return
    }
    setError('')
    return result.code
  }
  const inFlight = useRef(false)
  const lastAttempt = useRef('')
  async function connect(value: string) {
    await api('/auth', { code: value })
    await connected()
  }
  async function fromClipboard(automatic: boolean) {
    if (inFlight.current || (automatic && (code || scanning || fromLink ||
      !document.hasFocus() || document.visibilityState !== 'visible' ||
      new URLSearchParams(window.location.hash.slice(1)).has('connectionCode')))) return
    inFlight.current = true
    if (!automatic) { setBusy(true); setError('') }
    try {
      if (automatic) {
        // @ts-expect-error Chromium supports this permission, but lib.dom omits it.
        const permission = await navigator.permissions?.query({ name: 'clipboard-read' })
        if (permission?.state !== 'granted' || !document.hasFocus()) return
      }
      const result = readClipboardCode(await navigator.clipboard.readText(), window.location.origin)
      if (!result.code) {
        if (!automatic) setError(result.error === 'different-server'
          ? t('This code belongs to another Workspace address.', 'Este código pertenece a otra dirección de Workspace.')
          : t('No Alfred code found. Run alfred workspace token copy, or paste a code manually.', 'No se encontró un código de Alfred. Ejecuta alfred workspace token copy o pega un código manualmente.'))
        return
      }
      if (automatic && lastAttempt.current === result.code) return
      lastAttempt.current = result.code
      setBusy(true)
      setError('')
      try { await connect(result.code) }
      catch (error) { setError(errorMessage(error)) }
    } catch {
      if (!automatic) setError(t('Clipboard access is unavailable. Paste the code into the field below.', 'No se pudo acceder al portapapeles. Pega el código en el campo de abajo.'))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }
  const readOnFocus = useEffectEvent(() => { void fromClipboard(true) })
  useEffect(() => {
    function onFocus() { readOnFocus() }
    onFocus()
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [])
  return (
    <div className="login-screen">
      <div className="login-card">
        <span className="brand-mark">a·</span>
        <p className="eyebrow">{t('YOUR WORKSPACE, WITH YOU', 'TU WORKSPACE, CONTIGO')}</p>
        <h1>{t('Welcome back.', 'Te damos la bienvenida.')}</h1>
        <p>{t('Scan the QR from Connect phone on your computer, or enter the server code.', 'Escanea el QR de Conectar teléfono en tu computadora, o introduce el código del servidor.')}</p>
        <div className="login-scan"><Button variant="secondary" disabled={busy} onClick={() => void fromClipboard(false)}>
          <Copy size={18} />{t('Paste code', 'Pegar código')}
        </Button><Button variant="secondary" disabled={busy} onClick={() => { setError(''); setScanning(true) }}>
          <ScanQrCode size={18} />{t('Scan QR', 'Escanear QR')}
        </Button></div>
        {!standalone && !fromLink && <p className="field-note">{t('To connect the installed app, open Alfred from your Home Screen and scan the QR there.', 'Para conectar la app instalada, abre Alfred desde la pantalla de inicio y escanea el QR allí.')}</p>}
        {fromLink && !standalone && <div className="connection-handoff">
          <p>{t('Already opened the QR in your browser? Copy the code, open Alfred from your Home Screen, and paste it to connect there. The code works once and expires after 5 minutes.', '¿Ya abriste el QR en el navegador? Copia el código, abre Alfred desde la pantalla de inicio y pégalo para conectar allí. El código funciona una vez y caduca a los 5 minutos.')}</p>
          <Button variant="secondary" disabled={busy} onClick={async () => {
            const parsed = parse(code)
            if (!parsed) return
            try { await navigator.clipboard.writeText(parsed); setCopied(true) }
            catch { setError(t('Could not copy. Open Alfred from your Home Screen and use Scan QR.', 'No se pudo copiar. Abre Alfred desde la pantalla de inicio y usa Escanear QR.')) }
          }}><Copy size={16} />{copied ? t('Code copied', 'Código copiado') : t('Copy connection code', 'Copiar código de conexión')}</Button>
        </div>}
        <form
          onSubmit={async (event) => {
            event.preventDefault()
            if (inFlight.current) return
            const parsed = parse(code)
            if (!parsed) return
            inFlight.current = true
            setBusy(true)
            try {
              await connect(parsed)
            } catch (error) {
              setError(errorMessage(error))
            } finally {
              inFlight.current = false
              setBusy(false)
            }
          }}
        >
          <label>
            {t('Connection code', 'Código de conexión')}
            <Input
              required
              type="password"
              value={code}
              onChange={(event) => { setCode(event.target.value); setCopied(false); setScanned(false) }}
              placeholder={t('Code or connection link', 'Código o enlace de conexión')}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-describedby="connection-code-help"
            />
          </label>
          <p id="connection-code-help" className="field-note">{t('You can also paste the link copied from the QR.', 'También puedes pegar el enlace copiado del QR.')}</p>
          {scanned && <p role="status">{t('QR ready. Tap Enter my workspace to connect.', 'QR listo. Pulsa Entrar a mi workspace para conectar.')}</p>}
          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" disabled={busy}>
            {busy ? t('Connecting…', 'Conectando…') : t('Enter my workspace', 'Entrar a mi workspace')}
            <ArrowUpRight size={16} />
          </Button>
        </form>
        {scanning && <Suspense fallback={<p role="status">{t('Loading scanner…', 'Cargando escáner…')}</p>}><ConnectionQrScanner onClose={() => setScanning(false)} onError={(message) => { setScanning(false); setError(message) }} onRead={(value) => {
          setScanning(false)
          const parsed = parse(value, true)
          if (parsed) { setCode(parsed); setScanned(true); setCopied(false) }
        }} /></Suspense>}
      </div>
    </div>
  )
}
export function PhoneDialog({ onClose }: { onClose: () => void }) {
  const { t } = useUI()
  const { tunnel, setTunnel, error } = useTunnelStatus()
  const [actionError, setActionError] = useState('')
  const [invitation, setInvitation] = useState('')
  const managed = tunnel?.mode === 'managed'
  const needsInvitation = managed && tunnel?.needsInvitation
  const [busy, setBusy] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [pairing, setPairing] = useState<{ url: string; expiresAt: number }>()
  const [pairingError, setPairingError] = useState('')
  const [generation, setGeneration] = useState(0)
  useEffect(() => {
    setPairing(undefined)
    setPairingError('')
    if (tunnel?.state !== 'connected') return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    void api<{ url: string; expiresAt: number }>('/connection/pairing', {}, 'POST', controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        setPairing(result)
        timer = setTimeout(() => setPairing(undefined), Math.max(0, result.expiresAt - Date.now()))
      })
      .catch((error) => { if (!controller.signal.aborted) setPairingError(errorMessage(error)) })
    return () => { controller.abort(); clearTimeout(timer) }
  }, [tunnel?.state, generation])
  async function change(connect: boolean) {
    setBusy(true)
    setActionError('')
    try {
      setTunnel(await api<TunnelStatus>('/connection/tunnel', connect
        ? { confirmed: true, ...(needsInvitation ? { invitation: invitation.trim() } : {}) }
        : undefined, connect ? 'POST' : 'DELETE'))
      setConfirmed(false)
      setInvitation('')
    } catch (error) { setActionError(errorMessage(error)) }
    finally { setBusy(false) }
  }
  const labels = {
    disabled: t('Unavailable', 'No disponible'),
    stopped: t('Disconnected', 'Desconectado'),
    connecting: t('Connecting…', 'Conectando…'),
    connected: t('Connected', 'Conectado'),
    stopping: t('Disconnecting…', 'Desconectando…'),
    error: t('Connection error', 'Error de conexión'),
  }
  const canActivate = tunnel?.state === 'stopped' || tunnel?.state === 'error'
  return (
    <Dialog open onClose={onClose} title={t('Your workspace on your phone', 'Tu workspace en el móvil')}
      description={t('Access your workspace securely from another network.', 'Accede a tu workspace de forma segura desde otra red.')}>
      <p role="status">{tunnel ? labels[tunnel.state] : t('Checking connection…', 'Comprobando la conexión…')}</p>
      {tunnel?.state === 'disabled' ? (
        <p>{t('Remote access is not available with this Workspace configuration. See the documentation for advanced setup.', 'El acceso remoto no está disponible con esta configuración de Workspace. Consulta la documentación para la configuración avanzada.')}</p>
      ) : tunnel && (
        <>
          {tunnel.url && <p><a className="text-link" href={tunnel.url} target="_blank" rel="noreferrer">{tunnel.url}</a></p>}
          {tunnel.state === 'connected' && (
            <section aria-label="Pair your phone" style={{ display: 'grid', justifyItems: 'center', gap: 12 }}>
              {pairing ? <>
                <div style={{ background: '#fff', padding: 16, borderRadius: 12 }}>
                  <Suspense fallback={<div style={{ width: 208, height: 208 }} role="status">{t('Loading QR…', 'Cargando QR…')}</div>}><QRCodeSVG value={pairing.url} size={208} marginSize={2} title="Scan to connect to Alfred" /></Suspense>
                </div>
                <p className="field-note">{t('Installed Alfred? Open it from your Home Screen, tap Scan QR on the welcome screen, then Enter my workspace. This connects inside the installed app.', '¿Ya instalaste Alfred? Ábrelo desde la pantalla de inicio, pulsa Escanear QR en la pantalla de bienvenida y después Entrar a mi workspace. Así conectas dentro de la app instalada.')}</p>
                <p className="field-note">{t('Scanning with the iPhone Camera opens the browser. You can copy the code there and paste it in Alfred instead. This QR expires in 5 minutes and works once. Do not share it.', 'Escanear con la Cámara del iPhone abre el navegador. Desde allí puedes copiar el código y pegarlo en Alfred. Este QR caduca a los 5 minutos y funciona una vez. No lo compartas.')}</p>
              </> : <p role="status">Generate a new QR if it expired or was already used.</p>}
              {pairingError && <p className="error-text" role="alert">{pairingError}</p>}
              <Button variant="secondary" onClick={() => setGeneration((value) => value + 1)}>Generate new QR</Button>
            </section>
          )}
          <p className="field-note">{t('Keep this computer on and connected. Closing this dialog does not disconnect remote access.', 'Mantén esta computadora encendida y conectada. Cerrar este diálogo no desconecta el acceso remoto.')}</p>
          {canActivate && needsInvitation && (
            <label>
              {t('Pilot invitation', 'Invitación al piloto')}
              <Input type="password" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={100}
                value={invitation} onChange={event => setInvitation(event.target.value)} />
              <span className="field-note">{t('Only required on first activation.', 'Solo se requiere en la primera activación.')}</span>
            </label>
          )}
          {canActivate && (
            <>
              <label style={{ gridTemplateColumns: '20px minmax(0, 1fr)', alignItems: 'start', gap: '10px', cursor: 'pointer' }}>
                <input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)}
                  style={{ width: '20px', height: '20px', margin: '2px 0 0', accentColor: 'var(--primary)' }} />
                <span>{t('I authorize access over the internet. Access still requires authentication.', 'Autorizo el acceso desde Internet. Alfred seguirá exigiendo autenticación.')}</span>
              </label>
              <details className="field-note"><summary>{t('Connection privacy', 'Privacidad de la conexión')}</summary>
                {t('Cloudflare transports the connection and terminates public HTTPS. Alfred still requires device authentication.', 'Cloudflare transporta la conexión y termina el HTTPS público. Alfred sigue exigiendo autenticar cada dispositivo.')}
              </details>
            </>
          )}
          <div className="dialog-actions">
            {canActivate && <Button confirmOnFocus disabled={busy || !confirmed || (needsInvitation && !/^[A-Za-z0-9_-]{43}$/.test(invitation.trim()))}
              onClick={() => void change(true)}>{t('Enable remote access', 'Activar acceso remoto')}</Button>}
            <Button confirmOnFocus variant="secondary" disabled={busy || ['stopped', 'stopping'].includes(tunnel.state)}
              onClick={() => void change(false)}>{t('Disconnect', 'Desconectar')}</Button>
          </div>
        </>
      )}
      {(actionError || error || tunnel?.error) && <p className="error-text" role="alert">{actionError || error || tunnel?.error}</p>}
      <div className="dialog-actions"><Button cancelAction onClick={onClose}>{t('Close', 'Cerrar')}</Button></div>
    </Dialog>
  )
}
