type BrowserLink = { conversationId: string; url: string }
const eventName = 'alfred:open-browser-link'

export function openBrowserLink(request: BrowserLink) {
  window.dispatchEvent(new CustomEvent(eventName, { detail: request }))
}

export function onOpenBrowserLink(open: (request: BrowserLink) => void) {
  const listener = (event: Event) => {
    if (event instanceof CustomEvent && typeof event.detail?.conversationId === 'string' && typeof event.detail?.url === 'string') open(event.detail)
  }
  window.addEventListener(eventName, listener)
  return () => window.removeEventListener(eventName, listener)
}
