import { onLocalFileAttached, type LocalAttachment } from './local-file-attachment'
import { DisclosureChevron } from './components/ui/icon'
import { takeMessageNavigation } from './search-message-navigation'
import { flushSync } from 'react-dom'
import { memo, useContext, useId, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { ArrowDown, ArrowUp, ArrowUpRight, Square, Ellipsis, Sparkles, X, Mic, Paperclip, AudioWaveform, Bot, SlidersHorizontal } from './components/ui/icon'
import type { AgentState, Conversation, PublicState, ProviderId } from '../../shared/contracts'
import { attachmentMediaType, MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES, MAX_TOTAL_ATTACHMENT_BYTES, type Attachment } from '../../shared/attachments'
import { api, errorMessage, localWorkspaceRuntime } from './api'
import { ChatRuntimeState, useChatRequest } from './chat-runtime-state'
import { Button } from './components/ui/button'
import { ApprovalCard } from './approval-card'
import { useDictation } from './use-dictation'
import { CommandScope, OpenCommandPalette, workspaceCommands, type WorkspaceCommand } from './command-registry'
import CommandPalette from './command-palette'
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
import { MessageAttachments } from './message-attachments'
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
              {!!message.attachments?.length && <MessageAttachments files={message.attachments} />}
              {message.role === 'assistant' && message.segments?.length ? <div className="message-phases">
                {message.segments.some((segment) => segment.kind === 'activity') && <details className="message-activity" open={active ? true : undefined}>
                  <summary className="workspace-disclosure"><DisclosureChevron />{t('Activity', 'Actividad')}</summary>
                  {message.segments.filter((segment) => segment.kind === 'activity').map((segment, index) => <div className="markdown message-phase" key={index}><Markdown conversationId={conversationId}>{segment.text}</Markdown></div>)}
                </details>}
                {message.segments.filter((segment) => segment.kind !== 'activity').map((segment, index) => <section className="message-result" key={index}>
                  <h3>{segment.kind === 'result' ? t('Result', 'Resultado') : active ? t('Response in progress', 'Respuesta en curso') : t('Partial response', 'Respuesta parcial')}</h3>
                  <div className="markdown"><Markdown conversationId={conversationId}>{segment.text}</Markdown></div>
                </section>)}
              </div> : <div className="markdown"><Markdown conversationId={conversationId}>{message.text}</Markdown></div>}
              {message.notes.length > 0 && <details className="tool-notes"><summary className="workspace-disclosure"><DisclosureChevron />{t('Tool log and notices', 'Herramientas y avisos')} · {message.notes.length}</summary>{message.notes.map((note, index) => <p key={index}>{note}</p>)}</details>}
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
  const local = !!localWorkspaceRuntime()
  const [online, setOnline] = useState(navigator.onLine)
  const [localAttachment, setLocalAttachment] = useState<LocalAttachment>()
  useEffect(() => {
    if (!local) return
    const update = () => setOnline(navigator.onLine)
    window.addEventListener('online', update); window.addEventListener('offline', update)
    const unsubscribe = onLocalFileAttached(conversation.id, file => { setLocalAttachment(file); setAttachments([]) })
    return () => { unsubscribe(); window.removeEventListener('online', update); window.removeEventListener('offline', update) }
  }, [local, conversation.id])
  const commandId = useId()
  const openCommands = useContext(OpenCommandPalette)
  const [localCommands, setLocalCommands] = useState<WorkspaceCommand[]>()
  const [voiceSettingsOpen, setVoiceSettingsOpen] = useState(false)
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
  const hasDraft = !!text.trim() || !!attachments.length
  const canSend = (!local || (online && !!text.trim() && !busy)) && !sending && !reading && !queueAction && hasDraft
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
    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => { if (follow.current) scrollToLatest() })
    })
    observer.observe(element); observer.observe(content)
    return () => { observer.disconnect(); cancelAnimationFrame(frame) }
  }, [])
  async function act(path: string, body: object = {}) {
    await perform(path === 'stop' ? 'stop' : 'queue', path, body)
  }
  async function addFiles(files: File[]) {
    if (readingLock.current || sendLock.current) return
    readingLock.current = true; setReading(true); setError('')
    try {
      if (local && (files.length + attachments.length + Number(!!localAttachment) > 1 || files.some(file => file.size > 64 * 1024))) throw new Error(t('Attach one UTF-8 file of up to 64 KiB.', 'Adjunta un archivo UTF-8 de hasta 64 KiB.'))
      if (files.length + attachments.length > MAX_ATTACHMENTS) throw new Error(t('You can attach up to 4 files per message.', 'Puedes adjuntar hasta 4 archivos por mensaje.'))
      const existingSize = attachments.reduce((sum, file) => sum + atob(file.data).length, 0)
      if (existingSize + files.reduce((sum, file) => sum + file.size, 0) > MAX_TOTAL_ATTACHMENT_BYTES) throw new Error(t('Attachments cannot exceed 4 MB per message.', 'Los adjuntos no pueden superar 4 MB por mensaje.'))
      const added: Attachment[] = []
      for (const file of files) {
        if (!file.size || file.size > MAX_ATTACHMENT_BYTES) throw new Error(`${file.name}: ${t('the file must be between 1 byte and 2 MB.', 'el archivo debe tener entre 1 byte y 2 MB.')}`)
        const mediaType = attachmentMediaType(file.name, file.type)
        if (file.name.length > 255) throw new Error(t('The file name is too long.', 'El nombre del archivo es demasiado largo.'))
        if (local && mediaType !== 'text/plain') throw new Error(t('Attach a UTF-8 text file.', 'Adjunta un archivo de texto UTF-8.'))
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
    if (local || voice || sending || reading || queueAction) return
    if (!configured) { settings(); return }
    if (busy || queue.length) { setError(t('Wait for the current response before starting voice.', 'Espera a que termine la respuesta antes de iniciar /voice.')); return }
    if (!replyVoice.startsWith('openai:') && (!window.speechSynthesis || !window.SpeechSynthesisUtterance)) { setError(t('Spoken replies are unavailable in this browser.', 'Este navegador no admite respuestas en voz alta.')); return }
    dictation.cancel(); setError(''); setText(''); setVoice(true)
  }
  async function send() {
    if (voice || (local && (!online || busy || !text.trim()))) return
    if (text.trim() === '/voice') { startVoice(); return }
    if ((!text.trim() && !attachments.length) || readingLock.current || sendLock.current || queueAction) return
    if (!configured && !/^\/cd(?:\s|$)/.test(text.trim())) { settings(); return }
    composer.current?.querySelector('textarea')?.focus({ preventScroll: true })
    dictation.cancel()
    sendLock.current = true; setSending(true); setError(''); scroller.current?.dispatchEvent(new Event('chat-follow-latest')); follow.current = true; setAwayFromLatest(false); scrollToLatest()
    try {
      if (await perform('send', 'messages', { text, provider, attachments, mode: 'queue', ...(localAttachment ? { localAttachment } : {}) })) {
        setText(''); setAttachments([]); setLocalAttachment(undefined)
      }
    } catch (error) { setError(errorMessage(error)) }
    finally { sendLock.current = false; setSending(false) }
  }
  const latestLabel = t('Back to latest', 'Volver a lo más reciente')
  const sendLabel = !local && (busy || queue.length || conversation.queuePaused) ? t('Queue message', 'Poner mensaje en cola') : t('Send message', 'Enviar mensaje')
  const voiceSettingsDisabled = voice || sending || dictation.active || dictation.busy
  const commands = useRef({ voiceSettingsDisabled, voice, sending, reading, t })
  useLayoutEffect(() => { commands.current = { voiceSettingsDisabled, voice, sending, reading, t } })
  useLayoutEffect(() => {
    const scope = conversation.id
    const voiceId = `${commandId}-voice-settings`, filesId = `${commandId}-add-files`
    const removeVoice = workspaceCommands.register(voiceId, {
      scope, available: () => !local && !!composer.current?.getClientRects().length,
      command: () => ({ id: voiceId, label: commands.current.t('Voice settings', 'Ajustes de voz'), icon: SlidersHorizontal,
        disabled: commands.current.voiceSettingsDisabled, run: () => setVoiceSettingsOpen(true) }),
    })
    const removeFiles = workspaceCommands.register(filesId, {
      scope, available: () => !!composer.current?.getClientRects().length,
      command: () => ({ id: filesId, label: commands.current.t('Add files', 'Adjuntar archivos'), icon: Paperclip,
        disabled: commands.current.voice || commands.current.sending || commands.current.reading, run: () => fileInput.current?.click() }),
    })
    return () => { removeVoice(); removeFiles() }
  }, [commandId, conversation.id, local])
  return <CommandScope.Provider value={conversation.id}><div className="chat-panel">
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
            <span className="welcome-symbol"><Sparkles size={27} /></span>
            <p className="eyebrow">{t('A SPACE TO THINK AND CREATE', 'UN ESPACIO PARA PENSAR Y CREAR')}</p>
            <h1>{t('What shall we build today?', '¿Qué construimos hoy?')}</h1>
            <p>{t('An idea, a problem, the next step.', 'Una idea, un problema, el siguiente paso.')}<br />{t('It all starts here, in your project.', 'Todo empieza aquí, en tu proyecto.')}</p>
            <div className="prompt-suggestions">{[t('Explore this project', 'Explora este proyecto'), t('Help me plan a feature', 'Ayúdame a planear una funcionalidad'), t('Review the code and suggest improvements', 'Revisa el código y sugiere mejoras')].map((prompt) => <button key={prompt} onClick={() => setText(prompt)}>{prompt}<ArrowUpRight size={15} /></button>)}</div>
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
        {localAttachment && <div className="attachment-list"><span className="attachment-chip"><Paperclip size={14} /><span>{localAttachment.path}</span><button type="button" disabled={sending} aria-label={t('Remove attachment', 'Quitar adjunto')} onClick={() => setLocalAttachment(undefined)}><X size={14} /></button></span></div>}
        {local && (localAttachment || !!attachments.length) && <p className="field-note">{t('Sending shares this file with OpenAI for this message only.', 'Al enviar, compartirás este archivo con OpenAI solo para este mensaje.')}</p>}
        {!!attachments.length && <div className="attachment-list" aria-label={t('Pending attachments', 'Adjuntos pendientes')}>
          {attachments.map((file, index) => <span className="attachment-chip" key={index}><Paperclip size={14} /><span title={file.name}>{file.name}</span><button type="button" disabled={sending || reading} aria-label={`${t('Remove', 'Quitar')} ${file.name}`} onClick={() => setAttachments((current) => current.filter((_, i) => i !== index))}><X size={14} /></button></span>)}
        </div>}
        <div className="composer-prompt-row">
          <ComposerInput onVoice={startVoice} onLocalAttachment={local ? (path) => {
            void api<{ revision: number }>(`/conversations/${conversation.id}/viewer/content?path=${encodeURIComponent(path)}`).then(({ revision }) => { setAttachments([]); setLocalAttachment({ path, revision }) }, error => setError(errorMessage(error)))
          } : undefined} history={history} conversationId={conversation.id} harness={conversation.harness} value={text} onChange={setText} sending={sending} busy={busy} onSend={() => void send()} settings={settings} />
          <Button type="button" variant="ghost" size="icon" command={false} data-composer-commands aria-haspopup="dialog" aria-label={t('Open command palette', 'Abrir paleta de comandos')} title={t('Open command palette', 'Abrir paleta de comandos')} onClick={() => {
            if (openCommands) openCommands(conversation.id)
            else setLocalCommands(workspaceCommands.commands(conversation.id))
          }}><Ellipsis size={18} /></Button>
        </div>
        <div className="composer-footer">
          <input ref={fileInput} type="file" multiple hidden onChange={(event) => { void addFiles(Array.from(event.target.files || [])); event.target.value = '' }} />
          {!local && <div className="attachment-controls">
            <span className="composer-agent" data-control="context-control" title={t('Runs through the configured agent integration', 'Se ejecuta mediante la integración de agente configurada')}><Bot size={15} aria-hidden="true" /><span>{t('Agent', 'Agente')}</span></span>
            <ContextPermissions conversation={conversation} state={state} provider={provider} busy={busy || sending || queueAction} />
          </div>}
          <div className="queue-send-actions">
            <ModelPicker state={state} provider={provider} onSelect={setProvider} settings={settings} disabled={sending} />
            {!local && <Button type="button" variant="secondary" size="icon" disabled={sending || dictation.busy} commandIcon={dictation.active ? Square : Mic} aria-label={dictationLabel} title={dictationLabel} aria-pressed={dictation.active} onClick={dictation.toggle}>{dictation.active ? <Square size={15} /> : <Mic size={17} />}</Button>}
            {hasDraft ? <Button type="submit" size="icon" disabled={!canSend} commandIcon={ArrowUp} aria-label={sendLabel} title={sendLabel}><ArrowUp size={19} /></Button>
              : local ? null : busy || sending ? <Button type="button" variant="secondary" size="icon" disabled={queueAction || sending} commandIcon={Square} aria-label={t('Stop response and pause queue', 'Detener respuesta y pausar cola')} onClick={() => void act('stop')}><Square size={15} /></Button>
              : <Button type="button" variant="secondary" size="icon" disabled={reading || queueAction || !!queue.length} commandIcon={AudioWaveform} aria-label={t('Start voice', 'Iniciar voz')} onClick={startVoice}><AudioWaveform size={17} /></Button>}
          </div>
        </div>
        {(dictation.active || dictation.notice) && <p role="status">{dictation.active ? t('Dictating…', 'Dictando…') : dictation.notice}</p>}
        {reading && <p role="status">{t('Preparing attachments…', 'Preparando adjuntos…')}</p>}
      </form>
      {localCommands && <CommandPalette commands={localCommands} close={() => setLocalCommands(undefined)} />}
      <VoiceSettings open={voiceSettingsOpen} onClose={() => setVoiceSettingsOpen(false)} mode={dictation.mode} disabled={voiceSettingsDisabled} onChange={mode => { dictation.cancel(); dictation.setMode(mode) }} />
    </div>
  </div></CommandScope.Provider>
}
