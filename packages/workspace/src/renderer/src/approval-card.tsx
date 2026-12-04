import SectionMessage from '@atlaskit/section-message'
import { useRef, useState } from 'react'
import { Check, DisclosureChevron, X } from './components/ui/icon'
import type { AgentState } from '../../shared/contracts'
import { api, errorMessage, localWorkspaceRuntime } from './api'
import { Button } from './components/ui/button'
import { useUI } from './ui-preferences'

export function ApprovalCard({ approval, conversationId, onError, onDecisionReceived }: {
  approval: NonNullable<AgentState['approval']>; conversationId: string; onError?: (message: string) => void
  onDecisionReceived?: (accepted: boolean) => void
}) {
  const { t } = useUI()
  const browser = approval.kind === 'browser'
  const operation = browser || /^(Connect MCP:|MCP:|Terminal:)/.test(approval.path)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const lock = useRef(false)
  // Never infer permission from preview content. Decisions reference this exact approval ID.
  let files: { path: string; content: string }[] | undefined
  if (approval.diff === undefined && /^Batch of \d+ file\(s\)$/.test(approval.path)) {
    try {
      const parsed: unknown = JSON.parse(approval.content)
      if (parsed && typeof parsed === 'object' && 'files' in parsed && Array.isArray(parsed.files) && parsed.files.length > 0 &&
        parsed.files.every((file: unknown): file is { path: string; content: string } => !!file && typeof file === 'object' && 'path' in file && typeof file.path === 'string' && 'content' in file && typeof file.content === 'string')) files = parsed.files
    } catch { /* Fall back to the exact original preview. */ }
  }
  async function decide(accepted: boolean) {
    if (lock.current) return
    lock.current = true; setSaving(true)
    setNotice(t('Sending decision…', 'Enviando decisión…'))
    try {
      await api(`/conversations/${conversationId}/approval`, { approvalId: approval.id, accepted })
      setNotice(t('Decision received. Execution results will appear in the conversation.', 'Decisión recibida. Los resultados de ejecución aparecerán en la conversación.'))
    } catch (error) {
      onError?.(errorMessage(error))
      if (localWorkspaceRuntime()) { lock.current = false; setNotice(''); return }
      setNotice(t('Could not confirm receipt. Check the conversation before taking further action; the decision will not be resent.', 'No se pudo confirmar la recepción. Revisa la conversación antes de continuar; la decisión no se reenviará.'))
      return
    } finally { setSaving(false) }
    onDecisionReceived?.(accepted)
  }
  const title = browser ? t('Open in Alfred Workspace', 'Abrir en Alfred Workspace') : operation ? t('Authorize operation', 'Autorizar operación') : t('Review changes', 'Revisar cambios')
  return <div className="approval-card" role="region" aria-label={title}>
    <SectionMessage appearance="warning" title={title} headingLevel="h3" testId="approval-section-message">
      {browser ? <>
        <p>{t('The agent wants to open this URL in the workspace browser:', 'El agente quiere abrir esta dirección en el navegador del workspace:')}</p>
        <pre tabIndex={0} role="region" aria-label={t('Address to open', 'Dirección que se abrirá')}>{approval.content}</pre>
      </> : files ? <>
        <p>{files.length === 1 ? t('The agent proposes writing one file.', 'El agente propone escribir un archivo.') : t(`The agent proposes writing ${files.length} files.`, `El agente propone escribir ${files.length} archivos.`)} {t('Approval covers only the contents shown.', 'La aprobación cubre solo el contenido mostrado.')}</p>
        {files.map((file, index) => <details key={index}><summary className="workspace-disclosure"><DisclosureChevron /><code>{file.path}</code> · {t('View proposed content', 'Ver contenido propuesto')}</summary><pre tabIndex={0} role="region" aria-label={`${t('Proposed content', 'Contenido propuesto')}: ${file.path}`}>{file.content}</pre></details>)}
        <p>{t('Saving is not atomic: if a file fails, successfully saved files will be reported.', 'El guardado no es atómico: si un archivo falla, se informarán los archivos guardados correctamente.')}</p>
      </> : <>
        <p>{operation ? t('The agent requests authorization for', 'El agente solicita autorización para') : t('The agent proposes writing', 'El agente propone escribir')} <code>{approval.path}</code></p>
        <details><summary className="workspace-disclosure"><DisclosureChevron />{t('View proposed content', 'Ver contenido propuesto')}</summary><pre tabIndex={0} role="region" aria-label={t('Proposed content', 'Contenido propuesto')}>{approval.content}</pre></details>
      </>}
      {approval.diff !== undefined && <details open><summary className="workspace-disclosure"><DisclosureChevron />{t('View differences', 'Ver diferencias')}</summary><pre tabIndex={0} role="region" aria-label={t('Differences', 'Diferencias')}>{approval.diff}</pre></details>}
      {approval.stale && <p role="status">{t('The file has changed. Reject this proposal and request a new one.', 'El archivo ha cambiado. Rechaza esta propuesta y solicita otra.')}</p>}
      {approval.path.startsWith('Connect MCP:') && <p>{t('Authorize the connection for this conversation during the server session. Changing the configuration revokes this authorization. Tool calls retain their own permissions.', 'Autoriza la conexión para esta conversación durante la sesión del servidor. Cambiar la configuración revoca esta autorización. Las llamadas a herramientas conservan sus propios permisos.')}</p>}
      <p role="status" aria-atomic="true">{notice}</p>
      <div className="approval-actions" aria-busy={saving}>
        <Button variant="secondary" size="small" disabled={!!notice} onClick={() => void decide(false)}><X size={14} />{files && files.length > 1 ? t('Reject all', 'Rechazar todo') : t('Reject', 'Rechazar')}</Button>
        <Button size="small" disabled={!!notice || approval.stale} onClick={() => void decide(true)}><Check size={14} />{browser ? t('Open page', 'Abrir página') : operation ? t('Authorize', 'Autorizar') : files && files.length > 1 ? t(`Approve ${files.length} writes`, `Aprobar las ${files.length} escrituras`) : t('Approve write', 'Aprobar escritura')}</Button>
      </div>
    </SectionMessage>
  </div>
}
