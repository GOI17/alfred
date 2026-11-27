import { takeMessageNavigation } from './search-message-navigation'
import { flushSync } from 'react-dom'
import { memo, useId, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { ArrowDown, ArrowUp, Square, Ellipsis, Sparkles, X, Mic, Paperclip } from 'lucide-react'
import type { AgentState, Conversation, PublicState, ProviderId } from '../../shared/contracts'
import { attachmentMediaType, MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES, MAX_TOTAL_ATTACHMENT_BYTES, type Attachment } from '../../shared/attachments'
import { errorMessage } from './api'
import { ChatRuntimeState, useChatRequest } from './chat-runtime-state'
import { Button } from './components/ui/button'
import { ApprovalCard } from './approval-card'
import { useDictation } from './use-dictation'
import { VoiceSettings } from './voice-settings'
import { VoiceSession } from './voice-session'
import { ComposerInput } from './composer-input'
import { ModelPicker } from './model-picker'
import { SubagentsPanel } from './subagents-panel'
import { VirtualMessage } from './virtual-message'
import { MessageNavigation } from './message-navigation'
import { ChatQuotes } from './quote-selection'
import { ContextPermissions } from './context-permissions'
import { useUI } from './ui-preferences'
import { useChatReading } from './use-chat-reading'
import './assets/attachments.css'
import './assets/message-queue.css'
import './assets/message-phases.css'

// Message rendering must remain available if the connection drops after startup.
import Markdown from './message-markdown'
type Props = { conversation: Conversation; state: PublicState; agent?: AgentState; settings: () => void }
export function ChatPanel(props: Props) { return <ConversationChat key={props.conversation.id} {...props} /> }
// Stable message references from incremental state updates skip historic Markdown work.
const ChatMessage = memo(function ChatMessage({ message, conversationId, active }: {
  message: Conversation['messages'][number]; conversationId: string; active: boolean
}) {
  const { t, language } = useUI()
  return <article className="message" data-role={message.role}>
            <div className="message-avatar">{message.role === 'user' ? t('You', 'Tú') : 'a·'}</div>
            <div className="message-content">
              <div className="message-heading">{message.role === 'user' ? t('You', 'Tú') : t('Assistant', 'Asistente')}<time>{new Date(message.createdAt).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' })}</time></div>
              {!!message.attachments?.length && <div className="attachment-list" aria-label={t('Attachments', 'Adjuntos')}>
                {message.attachments.map((file, index) => <a className="attachment-chip" key={index} download={file.name} href={`data:${file.mediaType};base64,${file.data}`} title={`${t('Download', 'Descargar')} ${file.name}`}><Paperclip size={14} /><span>{file.name}</span></a>)}
              </div>}
              {message.role === 'assistant' && message.segments?.length ? <div className="message-phases">
                {message.segments.some((segment) => segment.kind === 'activity') && <details className="message-activity" open={active ? true : undefined}>
                  <summary>{t('Activity', 'Actividad')}</summary>
                  {message.segments.filter((segment) => segment.kind === 'activity').map((segment, index) => <div className="markdown message-phase" key={index}><Markdown conversationId={conversationId}>{segment.text}</Markdown></div>)}
                </details>}
                {message.segments.filter((segment) => segment.kind !== 'activity').map((segment, index) => <section className="message-result" key={index}>
                  <h3>{segment.kind === 'result' ? t('Result', 'Resultado') : active ? t('Response in progress', 'Respuesta en curso') : t('Partial response', 'Respuesta parcial')}</h3>
                  <div className="markdown"><Markdown conversationId={conversationId}>{segment.text}</Markdown></div>
                </section>)}
              </div> : <div className="markdown"><Markdown conversationId={conversationId}>{message.text}</Markdown></div>}
              {message.notes.length > 0 && <details className="tool-notes"><summary>{t('Tool log and notices', 'Herramientas y avisos')} · {message.notes.length}</summary>{message.notes.map((note, index) => <p key={index}>{note}</p>)}</details>}
            </div>
          </article>
})
// Composer updates must not recreate the historic list or its children.
const MessageList = memo(function MessageList({ messages, conversationId, busy, scroller }: {
  messages: Conversation['messages']; conversationId: string; busy: boolean; scroller: RefObject<HTMLDivElement | null>
}) {
  return messages.map((message, index) => <MessageRow key={message.id} message={message} conversationId={conversationId}
    active={busy && index === messages.length - 1} scroller={scroller} initial={index >= messages.length - 8} />)
})
const MessageRow = memo(function MessageRow({ message, conversationId, active, scroller, initial }: {
  message: Conversation['messages'][number]; conversationId: string; active: boolean; scroller: RefObject<HTMLDivElement | null>; initial: boolean
}) {
  return <VirtualMessage id={message.id} role={message.role} scroller={scroller} initial={initial}>
    <ChatMessage message={message} conversationId={conversationId} active={active} />
  </VirtualMessage>
})
const emptyQueue: NonNullable<Conversation['queue']> = []
function ConversationChat({ conversation, state, agent, settings }: Props) {
  const controlsId = useId()
  const [compact, setCompact] = useState(() => matchMedia('(max-width: 570px)').matches)
  useEffect(() => {
    const media = matchMedia('(max-width: 570px)')
    const update = () => setCompact(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  const { t, replyVoice } = useUI()
  const [text, setText] = useState(() => { try { return sessionStorage.getItem(`alfred.draft.${conversation.id}`) || '' } catch { return '' } })
  const dictation = useDictation(words => setText(current => current + (current && !/\s$/.test(current) ? ' ' : '') + words))
  const [voice, setVoice] = useState(false)
  const dictationLabel = dictation.active ? t('Stop dictation', 'Detener dictado') : t('Dictate prompt', 'Dictar prompt')
  const [provider, setProvider] = useState<ProviderId>(conversation.lastProvider || state.providers[0]?.id || 'openai')
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const { request, perform, blocked: queueAction } = useChatRequest(conversation.id, setError)
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [reading, setReading] = useState(false)
  const [dragging, setDragging] = useState(false)
  const readingLock = useRef(false)
  const sendLock = useRef(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const composer = useRef<HTMLFormElement>(null)
  // Only request initial focus for empty conversations, never on message updates.
  const initiallyEmpty = useRef(!conversation.messages.length && !conversation.queue?.length)
  useEffect(() => {
    if (!initiallyEmpty.current) return
    const frame = requestAnimationFrame(() => {
      // Do not steal focus from a dialog opened while the chat mounts.
      if (document.querySelector('[role="dialog"]')) return
      composer.current?.querySelector('textarea')?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [])
  const messageContent = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const follow = useChatReading(conversation.id, scroller, messageContent)
  const [awayFromLatest, setAwayFromLatest] = useState(!follow.current)
  const stopFollowing = useCallback(() => { follow.current = false; setAwayFromLatest(true) }, [follow])
  useEffect(() => {
    let frame = 0
    const navigate = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const messageId = takeMessageNavigation(conversation.id)
        const viewport = scroller.current
        if (!messageId || !viewport) return
        const target = Array.from(viewport.querySelectorAll<HTMLElement>('[data-message-id]')).find(node => node.dataset.messageId === messageId)
        if (!target) return
        viewport.dispatchEvent(new Event('chat-follow-latest'))
        stopFollowing()
        flushSync(() => target.dispatchEvent(new Event('reveal-message')))
        target.tabIndex = -1
        target.focus({ preventScroll: true })
        target.scrollIntoView({ block: 'center', behavior: 'instant' })
      })
    }
    navigate()
    window.addEventListener('workspace-message-navigation', navigate)
    return () => { cancelAnimationFrame(frame); window.removeEventListener('workspace-message-navigation', navigate) }
  }, [conversation.id, stopFollowing])
  const busy = agent?.status === 'running' || agent?.status === 'waiting'
  const queue = conversation.queue || emptyQueue
  const history = useMemo(() => [...conversation.messages.filter(message => message.role === 'user'), ...queue]
    .map(message => message.text).filter(text => text.trim()), [conversation.messages, queue])
  const configured = state.providers.some((item) => item.id === provider)
  const canSend = !sending && !reading && !queueAction && (!!text.trim() || !!attachments.length)
  useEffect(() => { try { sessionStorage.setItem(`alfred.draft.${conversation.id}`, text) } catch { /* Storage may be unavailable. */ } }, [conversation.id, text])
  function scrollToLatest() { const element = scroller.current; if (element) element.scrollTop = element.scrollHeight }
  const resumeFollowing = useCallback(() => {
    const element = scroller.current
    if (!element) return
    element.dispatchEvent(new Event('chat-follow-latest'))
    follow.current = true
    setAwayFromLatest(false)
    scrollToLatest()
    // The invoking button disappears; keep keyboard focus in the history.
    element.focus({ preventScroll: true })
  }, [follow])
  useLayoutEffect(() => { if (follow.current) scrollToLatest() }, [conversation.messages, agent?.approval, agent?.status, queue, text, attachments, sending, error])
  useLayoutEffect(() => {
    const element = scroller.current, content = messageContent.current
    if (!element || !content) return
    const observer = new ResizeObserver(() => { if (follow.current) scrollToLatest() })
    observer.observe(element); observer.observe(content)
    return () => observer.disconnect()
  }, [])
  async function act(path: string, body: object = {}) {
    await perform(path === 'stop' ? 'stop' : 'queue', path, body)
  }
  async function addFiles(files: File[]) {
    if (readingLock.current || sendLock.current) return
    readingLock.current = true; setReading(true); setError('')
    try {
      if (files.length + attachments.length > MAX_ATTACHMENTS) throw new Error(t('You can attach up to 4 files per message.', 'Puedes adjuntar hasta 4 archivos por mensaje.'))
      const existingSize = attachments.reduce((sum, file) => sum + atob(file.data).length, 0)
      if (existingSize + files.reduce((sum, file) => sum + file.size, 0) > MAX_TOTAL_ATTACHMENT_BYTES) throw new Error(t('Attachments cannot exceed 4 MB per message.', 'Los adjuntos no pueden superar 4 MB por mensaje.'))
      const added: Attachment[] = []
      for (const file of files) {
        if (!file.size || file.size > MAX_ATTACHMENT_BYTES) throw new Error(`${file.name}: ${t('the file must be between 1 byte and 2 MB.', 'el archivo debe tener entre 1 byte y 2 MB.')}`)
        const mediaType = attachmentMediaType(file.name, file.type)
        if (file.name.length > 255) throw new Error(t('The file name is too long.', 'El nombre del archivo es demasiado largo.'))
        if (mediaType === 'text/plain') {
          const bytes = new Uint8Array(await file.arrayBuffer())
          if (bytes.includes(0)) throw new Error(`${file.name}: ${t('not a text file.', 'no es un archivo de texto.')}`)
          try { new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
          catch { throw new Error(`${file.name}: ${t('use UTF-8 encoded text.', 'usa texto codificado en UTF-8.')}`) }
        }
        const data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onerror = () => reject(new Error(`${t('Could not read', 'No se pudo leer')} ${file.name}.`))
          reader.onabort = () => reject(new Error(t('Reading canceled.', 'Lectura cancelada.')))
          reader.onload = () => resolve(String(reader.result).split(',')[1])
          reader.readAsDataURL(file)
        })
        added.push({ name: file.name, mediaType, data })
      }
      setAttachments((current) => [...current, ...added])
    } catch (error) { setError(errorMessage(error)) }
    finally { readingLock.current = false; setReading(false) }
  }
  function startVoice() {
    if (voice || sending || reading || queueAction) return
    if (!configured) { settings(); return }
    if (busy || queue.length) { setError(t('Wait for the current response before starting voice.', 'Espera a que termine la respuesta antes de iniciar /voice.')); return }
    if (!replyVoice.startsWith('openai:') && (!window.speechSynthesis || !window.SpeechSynthesisUtterance)) { setError(t('Spoken replies are unavailable in this browser.', 'Este navegador no admite respuestas en voz alta.')); return }
    dictation.cancel(); setError(''); setText(''); setVoice(true)
  }
  async function send() {
    if (voice) return
    if (text.trim() === '/voice') { startVoice(); return }
    if ((!text.trim() && !attachments.length) || readingLock.current || sendLock.current || queueAction) return
    if (!configured && !/^\/cd(?:\s|$)/.test(text.trim())) { settings(); return }
    composer.current?.querySelector('textarea')?.focus({ preventScroll: true })
    dictation.cancel()
    sendLock.current = true; setSending(true); setError(''); scroller.current?.dispatchEvent(new Event('chat-follow-latest')); follow.current = true; setAwayFromLatest(false); scrollToLatest()
    try {
      if (await perform('send', 'messages', { text, provider, attachments, mode: 'queue' })) {
        setText(''); setAttachments([])
      }
    } catch (error) { setError(errorMessage(error)) }
    finally { sendLock.current = false; setSending(false) }
  }
  const latestLabel = t('Back to latest', 'Volver a lo más reciente')
  const sendLabel = busy || queue.length || conversation.queuePaused ? t('Queue message', 'Poner mensaje en cola') : t('Send message', 'Enviar mensaje')
  // Reuse the dictation slot for Stop on phones; never squeeze the model picker.
  const dictationInMenu = compact && busy
  const dictationControl = <Button type="button" variant={dictationInMenu ? "ghost" : "secondary"} size={dictationInMenu ? "action-row" : "icon"} disabled={sending || dictation.busy} aria-label={dictationLabel} title={dictationLabel} aria-pressed={dictation.active} onClick={dictation.toggle}>{dictation.active ? <Square size={15} fill="currentColor" /> : <Mic size={17} />}{dictationInMenu && dictationLabel}</Button>
  const stopControl = <Button type="button" variant="secondary" size="icon" disabled={queueAction || sending} aria-label={t('Stop response and pause queue', 'Detener respuesta y pausar cola')} onClick={() => void act('stop')}><Square size={15} /></Button>
  const contextControls = <ContextPermissions labeled={compact} conversation={conversation} state={state} provider={provider} busy={busy || sending || queueAction} />
  const voiceSettings = <VoiceSettings labeled={compact} mode={dictation.mode} disabled={voice || sending || dictation.active || dictation.busy} onChange={mode => { dictation.cancel(); dictation.setMode(mode) }} />
  return <div className="chat-panel">
    <div className="message-history">
      <div className="messages" ref={scroller} tabIndex={0} role="region" aria-label={t('Conversation history', 'Historial de conversación')} onScroll={() => {
        const element = scroller.current
        if (element) {
          follow.current = element.scrollHeight - element.scrollTop - element.clientHeight < 2
          setAwayFromLatest(!follow.current)
        }
      }}>
        <div ref={messageContent} style={{ display: 'flow-root' }}>
          {!conversation.messages.length && <div className="chat-welcome">
            <span className="welcome-symbol"><Sparkles size={27} strokeWidth={1.4} /></span>
            <p className="eyebrow">{t('A SPACE TO THINK AND CREATE', 'UN ESPACIO PARA PENSAR Y CREAR')}</p>
            <h1>{t('What shall we build today?', '¿Qué construimos hoy?')}</h1>
            <p>{t('An idea, a problem, the next step.', 'Una idea, un problema, el siguiente paso.')}<br />{t('It all starts here, in your project.', 'Todo empieza aquí, en tu proyecto.')}</p>
            <div className="prompt-suggestions">{[t('Explore this project', 'Explora este proyecto'), t('Help me plan a feature', 'Ayúdame a planear una funcionalidad'), t('Review the code and suggest improvements', 'Revisa el código y sugiere mejoras')].map((prompt) => <button key={prompt} onClick={() => setText(prompt)}>{prompt}<span>↗</span></button>)}</div>
          </div>}
          <MessageList messages={conversation.messages} conversationId={conversation.id} busy={busy} scroller={scroller} />
          <SubagentsPanel projections={conversation.subagents} />
          {agent?.approval && <ApprovalCard key={agent.approval.id} approval={agent.approval} conversationId={conversation.id} onError={setError} />}
        </div>
      </div>
      {awayFromLatest && <Button data-follow-latest="true" type="button" variant="secondary" size="icon" aria-label={latestLabel} title={latestLabel} onClick={resumeFollowing}>
        <ArrowDown size={18} aria-hidden="true" />
      </Button>}
      <ChatQuotes scroller={scroller} disabled={sending} onNavigate={stopFollowing} onAdd={(quote) => {
        setText(current => `${current}${current.trim() ? '\n\n' : ''}${quote}\n\n`)
        composer.current?.querySelector('textarea')?.focus({ preventScroll: true })
      }} />
      <MessageNavigation messages={conversation.messages} scroller={scroller} content={messageContent} onNavigate={stopFollowing} onLatest={resumeFollowing} />
    </div>
    <div className="composer-wrap">
      <ChatRuntimeState agent={agent} request={request} />
      {error && <p role="alert" className="error-text">{error}</p>}
      {agent?.status === 'error' && agent.detail && <p role="alert" className="error-text">{agent.detail}</p>}
      {!!queue.length && <section className="message-queue" aria-label={t('Queued messages', 'Mensajes en cola')}>
        <div className="message-queue-heading"><span role="status">{conversation.queuePaused ? t('Queue paused', 'Cola pausada') : t('Queued', 'En cola')} · {queue.length}</span>{!busy && <Button type="button" variant="secondary" size="small" disabled={queueAction || sending} onClick={() => void act('queue/resume')}>{t('Resume queue', 'Reanudar cola')}</Button>}</div>
        <ol>{queue.map((item) => <li key={item.id}>
          <span title={item.text || item.attachments.map((file) => file.name).join(', ')}>{item.text || item.attachments.map((file) => file.name).join(', ')}{item.text && item.attachments.length > 0 ? ` · ${item.attachments.length} ${t('attachment(s)', 'adjunto(s)')}` : ''}</span>
          <Button type="button" variant="secondary" size="icon" aria-label={`${t('Remove from queue', 'Quitar de la cola')}: ${(item.text || item.attachments[0]?.name || t('Message', 'Mensaje')).slice(0, 80)}`} disabled={queueAction || sending} onClick={() => void act('queue/remove', { messageId: item.id })}><X size={14} /></Button>
        </li>)}</ol>
      </section>}
      {voice && <VoiceSession conversation={conversation} provider={provider} agent={agent} engine={dictation.mode} onClose={() => setVoice(false)} />}
      <form style={voice ? { display: 'none' } : undefined} ref={composer} className={`composer${dragging ? ' composer-dragging' : ''}`}
        onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.dataTransfer.dropEffect = sending || reading ? 'none' : 'copy'; setDragging(!sending && !reading) } }}
        onDragLeave={(event) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false) }}
        onDrop={(event) => { event.preventDefault(); setDragging(false); void addFiles(Array.from(event.dataTransfer.files)) }}
        onPaste={(event) => {
          if (!(event.target instanceof HTMLTextAreaElement)) return
          const files = Array.from(event.clipboardData.files)
          if (!files.length) return
          event.preventDefault(); void addFiles(files)
        }}
        onSubmit={(event) => { event.preventDefault(); void send() }}>
        {dragging && <div className="attachment-drop-hint">{t('Drop files to attach them', 'Suelta archivos para adjuntarlos')}</div>}
        {!!attachments.length && <div className="attachment-list" aria-label={t('Pending attachments', 'Adjuntos pendientes')}>
          {attachments.map((file, index) => <span className="attachment-chip" key={index}><Paperclip size={14} /><span title={file.name}>{file.name}</span><button type="button" disabled={sending || reading} aria-label={`${t('Remove', 'Quitar')} ${file.name}`} onClick={() => setAttachments((current) => current.filter((_, i) => i !== index))}><X size={14} /></button></span>)}
        </div>}
        <ComposerInput onVoice={startVoice} history={history} conversationId={conversation.id} harness={conversation.harness} value={text} onChange={setText} sending={sending} busy={busy} onSend={() => void send()} settings={settings} />
        <div className="composer-footer">
          {compact && <><Button variant="ghost" size="icon" popoverTarget={controlsId} aria-label={t('More message controls', 'Más controles del mensaje')} onClick={event => {
            const rect = event.currentTarget.getBoundingClientRect()
            const style = document.getElementById(controlsId)?.style
            style?.setProperty('--controls-bottom', `${window.innerHeight - rect.top + 4}px`)
            style?.setProperty('--controls-left', `${rect.left}px`)
          }}><Ellipsis size={18} /></Button>
          <div id={controlsId} popover="auto" className="mobile-actions-popup composer-actions-popup" onClick={event => {
            if (event.target instanceof Element && event.target.closest('button') && event.currentTarget.contains(event.target)) event.currentTarget.hidePopover()
          }}>{contextControls}{voiceSettings}{dictationInMenu && dictationControl}</div></>}
          <div className="attachment-controls">
            <input ref={fileInput} type="file" multiple hidden onChange={(event) => { void addFiles(Array.from(event.target.files || [])); event.target.value = '' }} />
            <span data-control="context-control" title={t('Execution is provided by the configured runtime adapter', 'La ejecución corresponde al adaptador de runtime configurado')}>{t('Runtime', 'Runtime')}</span>
            <ModelPicker state={state} provider={provider} onSelect={setProvider} settings={settings} disabled={sending} />
            {!compact && contextControls}
          </div>
          <div className="queue-send-actions">
            {!compact && voiceSettings}
            {dictationInMenu ? stopControl : dictationControl}
            <Button type="button" variant="secondary" size="icon" disabled={sending || reading} aria-label={t('Attach files', 'Adjuntar archivos')} title={t('Attach images or text · maximum 2 MB per file', 'Adjuntar imágenes o texto · máximo 2 MB por archivo')} onClick={() => fileInput.current?.click()}><Paperclip size={17} /></Button>
            {busy && !compact && stopControl}
            <Button type="submit" size="icon" disabled={!canSend} aria-label={sendLabel} title={sendLabel}><ArrowUp size={19} /></Button>
          </div>
        </div>
        {(dictation.active || dictation.notice) && <p role="status">{dictation.active ? t('Dictating…', 'Dictando…') : dictation.notice}</p>}
        {reading && <p role="status">{t('Preparing attachments…', 'Preparando adjuntos…')}</p>}
      </form>
    </div>
  </div>
}
