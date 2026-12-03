import { memo, type RefObject } from 'react'
import type { Message } from '../../shared/contracts'
import { DisclosureChevron } from './components/ui/icon'
// Message rendering must remain available if the connection drops after startup.
import Markdown from './message-markdown'
import { MessageAttachments } from './message-attachments'
import { ToolActivityNote } from './tool-activity-note'
import { useUI } from './ui-preferences'
import { VirtualMessage } from './virtual-message'
import './assets/attachments.css'
import './assets/message-phases.css'

// External transcripts might not have timestamps or native Alfred metadata.
export type DisplayMessage = Pick<Message, 'id' | 'role' | 'text'> & Partial<Pick<Message, 'createdAt' | 'notes' | 'attachments' | 'segments' | 'toolActivity' | 'unknownToolOutcome'>> & { truncated?: boolean }

// Stable message references from incremental state updates skip historic Markdown work.
const ChatMessage = memo(function ChatMessage({ message, conversationId, active, assistantName }: {
  message: DisplayMessage; conversationId?: string; active: boolean; assistantName?: string
}) {
  const { t, language } = useUI()
  return <article className="message" data-role={message.role}>
            <div className="message-avatar">{message.role === 'user' ? t('You', 'Tú') : assistantName ? 'C' : 'a·'}</div>
            <div className="message-content">
              <div className="message-heading">{message.role === 'user' ? t('You', 'Tú') : assistantName ?? t('Assistant', 'Asistente')}{message.createdAt && <time>{new Date(message.createdAt).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' })}</time>}</div>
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
              {message.unknownToolOutcome && <p className="tool-notes">{t('The outcome of a tool in this response could not be confirmed.', 'No se pudo confirmar el resultado de una herramienta de esta respuesta.')}</p>}
              {message.truncated && <small>{t('Message shortened for display.', 'Mensaje abreviado para mostrarlo aquí.')}</small>}
              {!!message.notes?.length && <details className="tool-notes"><summary className="workspace-disclosure"><DisclosureChevron />{t('Tool log and notices', 'Herramientas y avisos')} · {message.notes.length}</summary>{message.notes.map((note, index) => {
                  const activity = message.toolActivity?.[index]
                  return activity ? <ToolActivityNote key={index} text={note} activity={activity} /> : <p key={index}>{note}</p>
                })}</details>}
            </div>
          </article>
})
// Composer updates must not recreate the historic list or its children.
export const MessageList = memo(function MessageList({ messages, conversationId, busy, scroller, assistantName }: {
  messages: readonly DisplayMessage[]; conversationId?: string; busy?: boolean; scroller: RefObject<HTMLDivElement | null>; assistantName?: string
}) {
  return messages.map((message, index) => <MessageRow key={message.id} message={message} conversationId={conversationId}
    assistantName={assistantName} active={!!busy && index === messages.length - 1} scroller={scroller} initial={index >= messages.length - 8} />)
})
const MessageRow = memo(function MessageRow({ message, conversationId, active, scroller, initial, assistantName }: {
  message: DisplayMessage; conversationId?: string; active: boolean; assistantName?: string; scroller: RefObject<HTMLDivElement | null>; initial: boolean
}) {
  return <VirtualMessage id={message.id} role={message.role} scroller={scroller} initial={initial}>
    <ChatMessage message={message} conversationId={conversationId} active={active} assistantName={assistantName} />
  </VirtualMessage>
})
