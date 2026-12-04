import { describe, expect, it } from 'vitest'
import { joinChatDraft, parseQuote, quoteHref, quoteMarkdown, splitChatDraft } from '../src/renderer/src/chat-quotes'

describe('chat quotes', () => {
  const quote = { messageId: 'message-1', block: 2, start: 31, text: 'Texto repetido 🐈\nOtra línea' }
  it('preserves source identity, offsets and Unicode through Markdown links', () => {
    expect(parseQuote(quoteHref(quote))).toEqual(quote)
    expect(quoteMarkdown(quote, 'Ver origen')).toContain(`[Ver origen](${quoteHref(quote)})`)
  })
  it('encodes parentheses so selected text cannot terminate a Markdown link', () => {
    const selected = { ...quote, text: 'Unbalanced ) and (( with !*\'' }
    const href = quoteHref(selected)
    expect(href).not.toMatch(/[()!*']/)
    expect(parseQuote(href)).toEqual(selected)
  })
  it('rejects malformed and unbounded anchors', () => {
    for (const href of ['https://example.com', '#chat-quote=%', '#chat-quote=null', '#chat-quote={}',
      quoteHref({ ...quote, start: -1 }), quoteHref({ ...quote, block: 0.5 }),
      quoteHref({ ...quote, text: ' ' }), quoteHref({ ...quote, text: 'a'.repeat(8001) })]) expect(parseQuote(href)).toBeNull()
  })
  it('quotes text literally rather than injecting links, HTML or formatting', () => {
    const markdown = quoteMarkdown({ ...quote, text: '[evil](https://example.com)\n<script> & **bold**' }, 'Ver origen')
    expect(markdown).toContain('> \\[evil\\]\\(https://example.com\\)\n> &lt;script&gt; &amp; \\*\\*bold\\*\\*')
  })
  it('keeps the prompt separate from multiple quotes without changing their serialization', () => {
    const second = { ...quote, start: 90, text: '[literal] & <tag>\n\n**not bold**' }
    const firstBlock = quoteMarkdown(quote, 'Source')
    const secondBlock = quoteMarkdown(second, 'Ver origen')
    const prompt = 'Compare the two excerpts.\n'
    const draft = [prompt, firstBlock, secondBlock].join('\n\n')
    const { text, quotes } = splitChatDraft(draft)
    expect(text).toBe(prompt)
    expect(quotes.map(item => item.quote)).toEqual([quote, second])
    expect(joinChatDraft(text, quotes)).toBe(draft)
    expect(joinChatDraft('New prompt', quotes.slice(1))).toBe(`New prompt\n\n${secondBlock}`)
  })
  it('restores quotes from older drafts with text typed after the quote', () => {
    const markdown = quoteMarkdown(quote, 'Source')
    expect(splitChatDraft(`${markdown}\n\nQuestion?`)).toEqual({ text: 'Question?', quotes: [{ quote, markdown }] })
    expect(splitChatDraft(`${markdown}\n\n${markdown}\n\n`).text).toBe('')
    expect(splitChatDraft(`Before\n\n${markdown}\n\nAfter`).text).toBe('Before\n\nAfter')
  })
  it('does not lift ordinary or incomplete Markdown quotes into cards', () => {
    const draft = `> A regular quote\n\n> Different body\n>\n> [Source](${quoteHref(quote)})\n\n> [Broken](#chat-quote=%)`
    expect(splitChatDraft(draft)).toEqual({ text: draft, quotes: [] })
  })
})
