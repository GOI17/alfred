import { lazy, Suspense, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import type { AgentState, Conversation, ProviderId } from '../../shared/contracts'
import { deliveryInbox, type Delivery } from '../../shared/delegated-work'
import { ApprovalCard } from './approval-card'
import { Button } from './components/ui/button'
import { Activity, ArrowLeft, ChevronRight, ClipboardList, FileCheck2 } from './components/ui/icon'
import { DelegatedGit, LocalDiff, useGitOverview, type DiffTarget } from './delegated-git'
import { DeliveryReview } from './delivery-review'
import { useUI } from './ui-preferences'
import './assets/git-panel.css'
import './assets/delegated-work.css'

const GitPanel = lazy(() => import('./git-panel').then(module => ({ default: module.GitPanel })))
type View = 'inbox' | 'git' | 'tools'
type Selection = { kind: 'approval' | 'delivery'; id: string } | { kind: 'activity' }

export function DelegatedWorkPanel({ conversation, agent, active, isGit, provider, gitDetailsRequest }: {
  conversation: Conversation; agent?: AgentState; active: boolean; isGit: boolean; provider?: ProviderId; gitDetailsRequest?: { id: string }
}) {
  const { t } = useUI()
  const [view, setView] = useState<View>(gitDetailsRequest ? 'git' : 'inbox')
  const [handledRequest, setHandledRequest] = useState(gitDetailsRequest)
  const [selection, setSelection] = useState<Selection>()
  const [target, setTarget] = useState<DiffTarget>()
  const [openedTools, setOpenedTools] = useState(false)
  if (gitDetailsRequest !== handledRequest) {
    setHandledRequest(gitDetailsRequest)
    if (gitDetailsRequest) { setTarget(undefined); setView('git') }
  }
  const pane = useRef<HTMLDivElement>(null)
  const itemOpener = useRef<HTMLButtonElement>(null)
  const diffOpener = useRef<HTMLButtonElement>(null)
  const { entries, adjustments, request } = useMemo(() => deliveryInbox(conversation), [conversation])
  const pending = entries.filter(({ message }) => !message.delivery.reviewedAt && !adjustments.has(message.id))
  const closed = entries.filter(({ message }) => message.delivery.reviewedAt || adjustments.has(message.id))
  const approval = agent?.approval
  const selectedDelivery = selection?.kind === 'delivery' ? entries.find(({ message }) => message.id === selection.id) : undefined
  const currentApproval = selection?.kind === 'approval' && approval?.id === selection.id ? approval : undefined
  const attention = pending.length + Number(!!approval) + Number(agent?.status === 'error')
  const currentView = isGit ? view : 'inbox'
  const { data, error } = useGitOverview(conversation.id, active && isGit && !target && (currentView === 'git' || (currentView === 'inbox' && !!selectedDelivery?.message.delivery.files.length)))
  const currentDiff = isGit && currentView !== 'tools' ? target : undefined

  function inspect(event: MouseEvent<HTMLButtonElement>, next: Selection) {
    itemOpener.current = event.currentTarget
    setSelection(next)
    requestAnimationFrame(() => pane.current?.querySelector<HTMLElement>('.delegated-detail h2')?.focus())
  }
  function back() {
    setSelection(undefined)
    requestAnimationFrame(() => (itemOpener.current?.isConnected ? itemOpener.current : pane.current?.querySelector<HTMLElement>('.delegated-title h2'))?.focus())
  }
  function openDiff(next: DiffTarget, opener: HTMLButtonElement) { diffOpener.current = opener; setTarget(next) }
  function closeDiff() {
    setTarget(undefined)
    requestAnimationFrame(() => (diffOpener.current?.isConnected ? diffOpener.current : pane.current?.querySelector<HTMLElement>('nav button[aria-pressed="true"]'))?.focus())
  }
  function go(next: View) {
    setTarget(undefined); setView(next)
    if (next === 'tools') setOpenedTools(true)
    requestAnimationFrame(() => pane.current?.querySelector<HTMLElement>(next === 'tools' ? '.delegated-tools-back button' : 'nav button[aria-pressed="true"]')?.focus())
  }
  function item(next: Selection, title: string, status: string, icon: ReactNode, needsAttention = false) {
    return <li key={next.kind === 'activity' ? 'activity' : next.id}><button type="button" className="delegated-item" onClick={event => inspect(event, next)}>
      <span className="delegated-item-icon" data-attention={needsAttention}>{icon}</span><span><strong>{title}</strong><small>{status}</small></span><ChevronRight size={14} />
    </button></li>
  }
  function deliveryItem(message: Delivery, needsAttention: boolean) {
    const adjustment = adjustments.get(message.id)
    return item({ kind: 'delivery', id: message.id }, message.delivery.title, needsAttention ? t('Ready to review', 'Lista para revisar') : message.delivery.reviewedAt ? t('Reviewed', 'Revisada') : adjustment?.queued ? t('Adjustments queued', 'Ajustes en cola') : t('Adjustments requested', 'Ajustes solicitados'), <ClipboardList size={16} />, needsAttention)
  }
  const busy = agent?.status === 'running' || agent?.status === 'waiting'
  const queued = conversation.queue?.length ?? 0
  const activityTitle = request?.text.trim().split('\n', 1)[0]?.slice(0, 120) || conversation.title
  const activityLabel = agent?.status === 'error' ? t('Agent encountered a problem', 'El agente encontró un problema') : agent?.status === 'waiting' ? t('Waiting for a decision', 'Espera una decisión') : busy ? t('Agent is working', 'El agente está trabajando') : conversation.queuePaused && queued ? t('Queue paused', 'Cola en pausa') : queued ? t('Messages queued', 'Mensajes en cola') : t('No active work', 'Sin trabajo activo')
  const reported = entries.find(({ message }) => message.delivery.workspacePath === conversation.workspacePath)?.message.delivery
  return <div className="git-panel git-workbench delegated-work" ref={pane}>
    <nav className="git-section-nav delegated-nav" aria-label={t('Delegated work views', 'Vistas de trabajo delegado')}>
      <Button variant="ghost" size="small" aria-pressed={currentView === 'inbox'} onClick={() => go('inbox')}>{t('Inbox', 'Bandeja')}{attention > 0 && <span className="git-count">{attention}</span>}</Button>
      {isGit && <Button variant="ghost" size="small" aria-pressed={currentView !== 'inbox'} onClick={() => go('git')}>{t('Git details', 'Detalles Git')}</Button>}
    </nav>
    <div className="git-workbench-content delegated-body" hidden={currentView !== 'inbox' || !!currentDiff}>
      <div hidden={!!selection}>
        <header className="delegated-title"><h2 tabIndex={-1}>{attention === 1 ? t('1 needs your attention', '1 requiere tu atención') : attention ? t(`${attention} need your attention`, `${attention} requieren tu atención`) : t('All caught up', 'Todo al día')}</h2><p>{t('Decisions, progress and deliveries for this conversation.', 'Decisiones, actividad y entregas de esta conversación.')}</p></header>
        {!!attention && <section className="delegated-group"><h3>{t('Needs attention', 'Requiere tu atención')}</h3><ul>
          {approval && item({ kind: 'approval', id: approval.id }, t('Pending approval', 'Aprobación pendiente'), approval.path, <FileCheck2 size={16} />, true)}
          {agent?.status === 'error' && item({ kind: 'activity' }, activityTitle, activityLabel, <Activity size={16} />, true)}
          {pending.map(({ message }) => deliveryItem(message, true))}
        </ul></section>}
        {agent?.status !== 'error' && (busy || queued > 0) && <section className="delegated-group"><h3>{busy ? t('In progress', 'En curso') : t('Queue', 'Cola')}</h3><ul>{item({ kind: 'activity' }, activityTitle, activityLabel, <Activity size={16} />)}</ul></section>}
        {closed.length > 0 && <section className="delegated-group"><h3>{t('Review history', 'Historial de revisión')}</h3><ul>{closed.map(({ message }) => deliveryItem(message, false))}</ul></section>}
        {!attention && !busy && !queued && !closed.length && <p className="git-hint">{t('Deliveries and permission requests will appear here. A finished reply is not a delivery.', 'Aquí aparecerán las entregas y solicitudes de permiso. Una respuesta terminada no cuenta como entrega.')}</p>}
      </div>
      {selection && <div className="delegated-detail">
        <Button variant="ghost" size="small" onClick={back}><ArrowLeft size={15} />{t('Back to inbox', 'Volver a la bandeja')}</Button>
        {selection.kind === 'approval' && <>
          <header className="delegated-title"><h2 tabIndex={-1}>{t('Permission request', 'Solicitud de permiso')}</h2></header>
          {currentApproval ? <ApprovalCard key={currentApproval.id} approval={currentApproval} conversationId={conversation.id} /> : <p role="status">{t('This request is no longer pending. Check the conversation for the result.', 'Esta solicitud ya no está pendiente. Consulta el resultado en la conversación.')}</p>}
        </>}
        {selection.kind === 'activity' && <>
          <header className="delegated-title"><small>{activityLabel}</small><h2 tabIndex={-1}>{activityTitle}</h2></header>
          {agent?.detail && <p>{agent.detail}</p>}
          {!!queued && <p>{t(`Queued messages: ${queued}`, `Mensajes en cola: ${queued}`)}</p>}
          <p>{t('Follow the agent’s activity in the conversation.', 'Sigue la actividad del agente en la conversación.')}</p>
        </>}
        {selectedDelivery && <DeliveryReview key={selectedDelivery.message.id} entry={selectedDelivery} conversation={conversation} provider={provider} adjustment={adjustments.get(selectedDelivery.message.id)} changes={isGit && !error ? data?.changes : undefined} onDiff={openDiff} />}
        {selection.kind === 'delivery' && !selectedDelivery && <header className="delegated-title"><h2 tabIndex={-1}>{t('Delivery no longer available', 'Entrega no disponible')}</h2></header>}
      </div>}
    </div>
    {isGit && <div className="git-workbench-content delegated-git-overview" hidden={currentView !== 'git' || !!currentDiff}>
      {currentView === 'git' && <DelegatedGit data={data} error={error} workspacePath={conversation.workspacePath} reportedFiles={reported?.files} onDiff={openDiff} onTools={() => go('tools')} />}
    </div>}
    {currentDiff && <LocalDiff key={currentDiff.path ?? currentDiff.revision} conversationId={conversation.id} target={currentDiff} active={active} onBack={closeDiff} />}
    {isGit && openedTools && <div className="delegated-tools" hidden={currentView !== 'tools'}>
      <div className="delegated-tools-back"><Button variant="ghost" size="small" onClick={() => go('git')}><ArrowLeft size={15} />{t('Back to Git details', 'Volver a Detalles Git')}</Button></div>
      <Suspense fallback={<p className="git-hint">{t('Opening Git tools…', 'Abriendo herramientas Git…')}</p>}><GitPanel conversationId={conversation.id} active={active && currentView === 'tools'} /></Suspense>
    </div>}
  </div>
}
