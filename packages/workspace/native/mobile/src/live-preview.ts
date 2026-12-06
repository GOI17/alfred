const branch = 'issue-265-ios-live-preview'
const fixture = 'docs/workspace-mobile-live-preview.json'
export const livePreviewURL = `https://raw.githubusercontent.com/GOI17/alfred/${branch}/${fixture}`
export const livePreviewAPI = `https://api.github.com/repos/GOI17/alfred/contents/${fixture}`

export function mountLivePreview() {
  const badge = document.createElement('div')
  badge.setAttribute('role', 'status')
  badge.textContent = 'Conectando con la prueba en vivo…'
  Object.assign(badge.style, {
    position: 'fixed',
    top: 'calc(env(safe-area-inset-top) + 8px)',
    left: '50%',
    transform: 'translateX(-50%)',
    zIndex: '1100',
    maxWidth: 'calc(100% - 32px)',
    borderRadius: '10px',
    padding: '6px 10px',
    backgroundColor: '#173e34',
    color: '#fff',
    font: '600 13px system-ui, sans-serif',
    textAlign: 'center',
    overflowWrap: 'anywhere',
    pointerEvents: 'none',
  })
  document.body.append(badge)

  let pending = false
  let apiRetryAt = 0
  async function refresh() {
    if (document.hidden || pending) return
    pending = true
    const request = new AbortController()
    const timeout = window.setTimeout(() => request.abort(), 4500)
    try {
      const now = Date.now()
      const options: RequestInit = {
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: request.signal,
      }
      let response: Response | undefined
      if (now >= apiRetryAt) {
        response = await fetch(`${livePreviewAPI}?ref=${branch}&t=${now}`, {
          ...options,
          headers: { Accept: 'application/vnd.github.raw+json' },
        }).catch(() => undefined)
        if (response?.status === 403 || response?.status === 429) {
          const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000
          apiRetryAt = Math.max(now + 60_000, Number.isFinite(reset) ? reset : 0)
        }
      }
      if (!response?.ok) response = await fetch(`${livePreviewURL}?t=${now}`, options)
      if (!response.ok) return
      const data: unknown = await response.json()
      if (typeof data !== 'object' || data === null || !('label' in data) || typeof data.label !== 'string') return
      const label = data.label.trim()
      if (label && label.length <= 120 && label !== badge.textContent) badge.textContent = label
    } catch {
      // Keep the last valid label while offline or while the fixture is unavailable.
    } finally {
      window.clearTimeout(timeout)
      pending = false
    }
  }

  window.setInterval(refresh, 2500)
  document.addEventListener('visibilitychange', refresh)
  void refresh()
}
