// Quotes travel as ordinary Markdown, so drafts, queues and stored history retain
// both the quoted context and its source without a separate persistence format.
export const QUOTE_PREFIX = '#chat-quote='
export type ChatQuote = { messageId: string; block: number; start: number; text: string }
export function quoteHref(quote: ChatQuote) {
  // encodeURIComponent leaves parentheses unescaped, which can close a Markdown link.
  return QUOTE_PREFIX + encodeURIComponent(JSON.stringify(quote)).replace(/[!'()*]/g, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
}
export function parseQuote(href: string): ChatQuote | null {
  if (!href.startsWith(QUOTE_PREFIX) || href.length > 100000) return null
  try {
    const value = JSON.parse(decodeURIComponent(href.slice(QUOTE_PREFIX.length)))
    if (!value || typeof value.messageId !== 'string' || !value.messageId || value.messageId.length > 200 ||
      !Number.isSafeInteger(value.block) || value.block < 0 || !Number.isSafeInteger(value.start) || value.start < 0 ||
      typeof value.text !== 'string' || !value.text.trim() || value.text.length > 8000) return null
    return { messageId: value.messageId, block: value.block, start: value.start, text: value.text }
  } catch { return null }
}
// Keep selected Markdown/HTML as literal text, not active links or formatting.
const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\\`*_{}\[\]()!#|~]/g, '\\$&')
const quoteBody = (quote: ChatQuote) => `> ${escape(quote.text).split(/\r?\n/).join('\n> ')}\n>\n`
export function quoteMarkdown(quote: ChatQuote, label: string) {
  return `${quoteBody(quote)}> [${escape(label)}](${quoteHref(quote)})`
}

type DraftQuote = { quote: ChatQuote; markdown: string }
export function splitChatDraft(draft: string): { text: string; quotes: DraftQuote[] } {
  if (!draft.includes(QUOTE_PREFIX)) return { text: draft, quotes: [] }
  const quotes: DraftQuote[] = []
  let text = '', cursor = 0
  for (const match of draft.matchAll(/^> \[[^\n]*\]\((#chat-quote=[^)\s]+)\)$/gm)) {
    const end = match.index + match[0].length
    if (end !== draft.length && !draft.startsWith('\n\n', end)) continue
    const quote = parseQuote(match[1])
    if (!quote) continue
    const body = quoteBody(quote)
    const start = match.index - body.length
    // Only lift complete, generated quote blocks out of the editable prompt.
    if (start < cursor || (start !== 0 && draft.slice(start - 2, start) !== '\n\n') || draft.slice(start, match.index) !== body) continue
    text += draft.slice(cursor, Math.max(cursor, start - 2))
    quotes.push({ quote, markdown: draft.slice(start, end) })
    cursor = end + (!text && draft.startsWith('\n\n', end) ? 2 : 0)
  }
  return { text: text + draft.slice(cursor), quotes }
}

export function joinChatDraft(text: string, quotes: DraftQuote[]) {
  return [text, ...quotes.map(quote => quote.markdown)].filter(Boolean).join('\n\n')
}

export function quoteRange(root: HTMLElement, quote: ChatQuote): Range | null {
  // Exact offsets distinguish repeated text. Never highlight a different match.
  if (root.textContent?.slice(quote.start, quote.start + quote.text.length) !== quote.text) return null
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let offset = 0, started = false
  while (walker.nextNode()) {
    const node = walker.currentNode, length = node.textContent?.length || 0
    if (!started && quote.start < offset + length) {
      range.setStart(node, quote.start - offset); started = true
    }
    const end = quote.start + quote.text.length
    if (started && end <= offset + length) { range.setEnd(node, end - offset); return range }
    offset += length
  }
  return null
}
