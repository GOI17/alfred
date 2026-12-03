import { Children, isValidElement, memo, useMemo, useEffect, useRef, useState, type ReactNode } from 'react'
import Markdown, { defaultUrlTransform, type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import { openWorkspaceFile } from './open-file'
import { useUI } from './ui-preferences'
import { localFilePath } from './local-file-path'
import { ChatWebLink } from './chat-web-link'
import { workspaceBrowserUrl } from '../../shared/contracts'
import { QUOTE_PREFIX } from './chat-quotes'
import './assets/markdown.css'

function CodeBlock({ children }: { children?: ReactNode }) {
  const content = useRef<HTMLPreElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [status, setStatus] = useState('Copy')
  useEffect(() => () => clearTimeout(timer.current), [])
  async function copy() {
    try {
      await navigator.clipboard.writeText(content.current?.textContent || '')
      setStatus('Copied')
    } catch { setStatus('Could not copy') }
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setStatus('Copy'), 2500)
  }
  const code = Children.toArray(children).find(child => isValidElement<{ className?: string }>(child) && child.props.className?.includes('language-'))
  const language = isValidElement<{ className?: string }>(code) ? code.props.className?.match(/language-([^\s]+)/)?.[1] || 'text' : 'text'
  return <section className="code-editor" aria-label="Code block">
    <header className="code-editor-toolbar"><span>{language}</span><button type="button" onClick={() => void copy()} aria-label="Copy code"><span aria-live="polite">{status}</span></button></header>
    <pre ref={content} tabIndex={0} aria-label="Code, horizontal scrolling">{children}</pre>
  </section>
}

function FileLink({ href, children, conversationId }: { href?: string; children?: ReactNode; conversationId?: string }) {
  const { t } = useUI()
  if (href?.startsWith(QUOTE_PREFIX)) return <a href={href}>{children}</a>
  const path = localFilePath(href || '')
  if (!path) {
    if (conversationId && href && workspaceBrowserUrl.safeParse(href).success)
      return <ChatWebLink href={href} conversationId={conversationId}>{children}</ChatWebLink>
    return <a href={href} target="_blank" rel="noreferrer">{children}</a>
  }
  if (!conversationId) return <span title={path}>{children}</span>
  return <button type="button" title={`${t('Open in Files', 'Abrir en Archivos')}: ${path}`} onClick={() => openWorkspaceFile(conversationId, path)} style={{ display: 'inline', padding: 0, minHeight: 0, border: 0, borderRadius: 0, background: 'transparent', color: 'inherit', font: 'inherit', textAlign: 'inherit', textDecoration: 'underline', textUnderlineOffset: '3px', cursor: 'pointer', overflowWrap: 'anywhere' }}>{children}</button>
}

const components: Components = {
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  table: ({ children }) => <div className="markdown-table-scroll" tabIndex={0} role="region" aria-label="Table, horizontal scrolling"><table>{children}</table></div>,
  img: ({ alt, src }) => <a href={src} target="_blank" rel="noreferrer">{alt || 'View image'}</a>,
}

export default memo(function MessageMarkdown({ children, conversationId }: { children: string; conversationId?: string }) {
  const linkedComponents = useMemo<Components>(() => ({ ...components,
    a: ({ children, href }) => <FileLink href={href} conversationId={conversationId}>{children}</FileLink>,
    img: ({ alt, src }) => <FileLink href={src} conversationId={conversationId}>{alt || 'View image'}</FileLink>,
  }), [conversationId])
  return <Markdown remarkPlugins={[remarkGfm]} rehypePlugins={[[rehypeHighlight, { detect: false, ignoreMissing: true }]]}
    urlTransform={(url, key, node) => ((node.tagName === 'a' && key === 'href') || (node.tagName === 'img' && key === 'src')) && localFilePath(url) ? url : defaultUrlTransform(url)}
    components={linkedComponents} skipHtml>{children}</Markdown>
})
