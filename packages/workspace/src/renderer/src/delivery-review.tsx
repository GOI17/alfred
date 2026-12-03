import { useEffect, useRef, useState } from 'react'
import type { Conversation, GitOverview, Message, ProviderId } from '../../shared/contracts'
import type { Delivery } from '../../shared/delegated-work'
import { api, errorMessage } from './api'
import { Button } from './components/ui/button'
import { Textarea } from './components/ui/input'
import { Check, ChevronRight, FileDiff } from './components/ui/icon'
import { changeTarget, type DiffTarget } from './delegated-git'
import { useUI } from './ui-preferences'

export function DeliveryReview({ entry, conversation, provider, adjustment, changes, onDiff }: {
  entry: { message: Delivery; request?: Message }
  conversation: Conversation
  provider?: ProviderId
  adjustment?: { text: string; queued: boolean }
  changes?: GitOverview['changes']
  onDiff: (target: DiffTarget, opener: HTMLButtonElement) => void
}) {
  const { t, language } = useUI()
  const { message, request } = entry
  const { delivery } = message
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [actionSent, setActionSent] = useState<'review' | 'adjustments'>()
  const [receivedAdjustment, setReceivedAdjustment] = useState(false)
  useEffect(() => { if (adjustment) setReceivedAdjustment(true) }, [adjustment])
  const notice = actionSent === 'review' ? t('Review recorded.', 'Revisión registrada.')
    : actionSent && (!receivedAdjustment || adjustment) ? t('Adjustment request received.', 'Solicitud de ajustes recibida.') : ''
  const [error, setError] = useState('')
  const lock = useRef(false)
  const requestButton = useRef<HTMLDivElement>(null)
  const endpoint = `/conversations/${conversation.id}/deliveries/${message.id}`
  const localChanges = new Map((delivery.workspacePath === conversation.workspacePath ? changes ?? [] : []).map(change => [change.path, change]))
  async function perform(action: 'review' | 'adjustments') {
    if (lock.current || notice || delivery.reviewedAt || adjustment) return
    lock.current = true; setSaving(true); setError('')
    try {
      if (action === 'review') await api(`${endpoint}/review`, undefined, 'PUT')
      else {
        if (!provider || !draft.trim()) return
        await api(`${endpoint}/adjustments`, { text: draft.trim(), provider })
      }
      setActionSent(action)
      setEditing(false); setDraft('')
    } catch (cause) { setError(errorMessage(cause)) }
    finally { lock.current = false; setSaving(false) }
  }
  return <>
    <header className="delegated-title">
      <small>{delivery.reviewedAt ? t('Reviewed', 'Revisada') : adjustment ? (adjustment.queued ? t('Adjustments queued', 'Ajustes en cola') : t('Adjustments requested', 'Ajustes solicitados')) : t('Ready to review', 'Lista para revisar')}</small>
      <h2 tabIndex={-1}>{delivery.title}</h2>
      <time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleString(language)}</time>
    </header>
    <section className="delegated-facts" aria-label={t('Delivery report', 'Informe de entrega')}>
      <h3>{t('Original request', 'Encargo original')}</h3>
      <p>{request?.text || (request?.attachments?.length ? t('See attachments in the conversation.', 'Consulta los adjuntos en la conversación.') : t('Request not available.', 'Encargo no disponible.'))}</p>
      <h3>{t('What changed', 'Qué cambió')}</h3><p>{delivery.summary}</p>
      <h3>{t('Verification reported by the agent', 'Verificación informada por el agente')}</h3><p>{delivery.verification || t('None reported.', 'No se informó ninguna.')}</p>
      <h3>{t('Remaining work', 'Qué queda pendiente')}</h3><p>{delivery.pending || t('None reported.', 'No se informó nada pendiente.')}</p>
      {delivery.files.length > 0 && <>
        <h3>{t('Files reported by the agent', 'Archivos indicados por el agente')}</h3>
        {!!localChanges.size && <p className="git-hint">{t('Diffs show current workspace changes, not a saved snapshot of this delivery.', 'Los diffs muestran cambios actuales del workspace, no una copia de esta entrega.')}</p>}
        <ul className="delegated-files">{delivery.files.map(path => {
          const change = localChanges.get(path)
          return <li key={path}>{change ? <button type="button" onClick={event => onDiff(changeTarget(change), event.currentTarget)}><FileDiff size={16} /><span>{path}</span><ChevronRight size={14} /></button> : <span className="delegated-file-label"><FileDiff size={16} />{path}</span>}</li>
        })}</ul>
      </>}
      {adjustment && <><h3>{t('Requested adjustments', 'Ajustes solicitados')}</h3><p>{adjustment.text}</p></>}
    </section>
    <footer className="delegated-footer" aria-busy={saving}>
      {error && <p role="alert" className="git-notice git-notice-error">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!delivery.reviewedAt && !adjustment && !notice && <>
        <p>{t('Reviewing a delivery does not approve writes, commit, push or merge.', 'Revisar una entrega no aprueba escrituras ni hace commit, push o merge.')}</p>
        {editing ? <form className="delegated-adjustments" onSubmit={event => { event.preventDefault(); void perform('adjustments') }}>
          <label>{t('What should the agent adjust?', '¿Qué debe ajustar el agente?')}<Textarea required disabled={saving} maxLength={4000} rows={4} value={draft} onChange={event => setDraft(event.target.value)} /></label>
          <div className="delegated-actions"><Button type="submit" size="small" disabled={saving || !draft.trim() || !provider}>{t('Send adjustments', 'Enviar ajustes')}</Button><Button size="small" variant="ghost" disabled={saving} onClick={() => { setEditing(false); requestAnimationFrame(() => requestButton.current?.querySelector<HTMLButtonElement>('button:last-child')?.focus()) }}>{t('Cancel', 'Cancelar')}</Button></div>
        </form> : <div className="delegated-actions" ref={requestButton}>
          <Button size="small" disabled={saving} onClick={() => void perform('review')}><Check size={14} />{t('Mark as reviewed', 'Marcar como revisada')}</Button>
          <Button size="small" variant="secondary" disabled={saving || !provider} onClick={event => {
            const footer = event.currentTarget.closest('footer')
            setEditing(true); requestAnimationFrame(() => footer?.querySelector('textarea')?.focus())
          }}>{t('Request adjustments', 'Pedir ajustes')}</Button>
        </div>}
        {!provider && <p>{t('Configure a provider to request adjustments.', 'Configura un proveedor para pedir ajustes.')}</p>}
      </>}
    </footer>
  </>
}
