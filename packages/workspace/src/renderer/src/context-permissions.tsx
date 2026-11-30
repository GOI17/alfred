import { DisclosureChevron } from './components/ui/icon'
import { useRef, useState, type ReactNode } from 'react'
import { Dialog } from './components/ui/dialog'
import { ChevronRight, Gauge, RefreshCw, Shield, ShieldCheck, ShieldQuestion, type WorkspaceIcon } from './components/ui/icon'
import type { Conversation, PermissionMode, ProviderId, PublicState } from '../../shared/contracts'
import { latestContextUsage, contextUsedTokens, conversationConsumption, compactTokenCount, compactedTextEstimate } from '../../shared/context-usage'
import { resolveContextCapacity } from '../../shared/context-capacity'
import { api, errorMessage } from './api'
import { useModelCatalogs } from './model-catalog'
import { Button } from './components/ui/button'
import { useConfirmation } from './components/ui/confirmation'
import { useUI } from './ui-preferences'
import './assets/context-permissions.css'

function Control({ label, heading, icon, commandIcon, children, labeled, iconOnly, onClose }: { labeled?: boolean; iconOnly?: boolean; label: string; heading?: string; icon: ReactNode; commandIcon: WorkspaceIcon; children: ReactNode; onClose?: () => void }) {
  const [open, setOpen] = useState(false)
  return <>
    <Button variant="ghost" size={iconOnly ? 'icon' : labeled ? 'action-row' : 'default'} data-control={labeled ? undefined : 'context-control'} title={label} aria-label={label} aria-haspopup="dialog" aria-expanded={open} commandIcon={commandIcon} onClick={() => setOpen(true)}>{icon}{!iconOnly && (labeled ? heading || label : <span className="context-control-label">{label}</span>)}</Button>
    <Dialog open={open} onClose={() => { setOpen(false); onClose?.() }} title={heading || label} description="">
      <div className="context-dialog">{children}</div>
    </Dialog>
  </>
}
export function ContextPermissions({ conversation, state, provider, busy, labeled }: { labeled?: boolean;
  conversation: Conversation; state: PublicState; provider: ProviderId; busy: boolean
}) {
  const { t, language } = useUI()
  const { confirm, dialog } = useConfirmation(conversation.id)
  const [saving, setSaving] = useState(false)
  const [compacting, setCompacting] = useState(false)
  const [compactError, setCompactError] = useState('')
  const compactLock = useRef(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState<PermissionMode | null>(null)
  const lock = useRef(false)
  const mode = conversation.permissionMode || 'approval'
  const PermissionIcon = mode === 'read-only' ? Shield : mode === 'full-access' ? ShieldCheck : ShieldQuestion
  const model = state.providers.find((item) => item.id === provider)?.model
  // Warm the active catalog after the chat mounts, without delaying its render.
  const catalog = useModelCatalogs(state, [provider], !!model)
  const catalogCapacity = catalog.models.find(item => item.id === model)?.contextCapacity
  const measured = latestContextUsage(conversation.messages, provider, model)
  const usage = measured && (!conversation.compaction || measured.measuredAt > conversation.compaction.createdAt) ? measured : undefined
  const consumption = conversationConsumption(conversation)
  const format = (value: number) => value.toLocaleString(language)
  const consumptionLabel = consumption.incomplete && consumption.total === 0 ? t('Unavailable', 'No disponible') : `${format(consumption.total)} tokens${consumption.incomplete ? t(' (partial)', ' (parcial)') : ''}`
  const estimate = usage ? undefined : compactedTextEstimate(conversation)
  const used = usage ? contextUsedTokens(usage) : estimate
  const discovered = catalogCapacity ?? resolveContextCapacity(provider, model || '')
  const capacity = usage?.capacitySource === 'runtime' ? { capacityTokens: usage.limit, capacitySource: usage.capacitySource, capacityReference: usage.capacityReference } : discovered.capacityTokens ? discovered : { capacityTokens: usage?.limit, capacitySource: usage?.capacitySource, capacityReference: usage?.capacityReference }
  const limit = capacity.capacityTokens
  const remaining = used !== undefined && limit !== undefined ? Math.max(0, limit - used) : undefined
  const percentage = used !== undefined && limit && limit > 0 ? Math.round(used / limit * 100) : undefined
  const tokenLabel = used === undefined ? '—' : `${estimate === undefined ? '' : '≈'}${compactTokenCount(used)}`
  const contextLabel = used === undefined ? '—' : limit === undefined ? `${format(used)} tokens` : `${format(used)} / ${format(limit)} tokens`
  const permissionLabel = (value: PermissionMode) => value === 'read-only' ? t('Read only', 'Solo lectura') : value === 'full-access' ? t('Full access', 'Acceso completo') : t('Ask for approval', 'Solicitar aprobación')
  const compactionUnavailable = busy
    ? t('Wait for the current response to finish.', 'Espera a que termine la respuesta actual.')
    : conversation.queue?.length ? t('Wait for queued messages to finish.', 'Espera a que se procesen los mensajes en cola.')
    : !model ? t('Select a model to compact context.', 'Selecciona un modelo para compactar el contexto.') : undefined
  const canCompact = !compacting && !compactionUnavailable
  async function compact(reduction: 30 | 50 | 70) {
    if (compactLock.current || busy) return
    if (!await confirm(t(`Attempt to reduce context by ${reduction}%? Visible messages and recorded consumption will be kept. Summarization uses your selected model and consumes tokens. The reduction is approximate; some detail may be lost.`, `¿Intentar reducir el contexto un ${reduction}%? Se conservarán los mensajes visibles y el consumo registrado. El resumen usa el modelo seleccionado y consume tokens. La reducción es aproximada; se pueden perder detalles.`))) return
    compactLock.current = true
    setCompacting(true); setCompactError('')
    try { await api(`/conversations/${conversation.id}/compact`, { provider, reduction }) }
    catch (error) { setCompactError(errorMessage(error)) }
    finally { compactLock.current = false; setCompacting(false) }
  }
  async function change(value: PermissionMode, confirmedChange = false) {
    if (lock.current || value === mode) return
    if (busy && !confirmedChange) { setPending(value); setError(''); return }
    if (value === 'full-access' && !await confirm(t('Enable Full access for this conversation?\n\nThe agent can create and overwrite workspace files without approval, including when processing the queue. Enabled terminal and authorized MCP tools can run automatically, including ask permissions. Explicit blocks are respected. Terminal and MCP are not sandboxed to the workspace. Stopping does not undo completed actions.\n\nThis permission persists across reloads until you change it.', '¿Activar acceso completo para esta conversación?\n\nEl agente puede crear y reemplazar archivos sin aprobación, incluso al procesar la cola. Terminal habilitada y herramientas MCP autorizadas pueden ejecutarse automáticamente, incluidos permisos de consulta. Se respetan los bloqueos explícitos. Terminal y MCP no están aislados al workspace. Detener no deshace cambios completados.\n\nEste permiso persiste al recargar hasta que lo cambies.'), true)) return
    lock.current = true; setSaving(true); setError('')
    try {
      await api(`/conversations/${conversation.id}/permissions`, { mode: value, confirmed: value === 'full-access' }, 'PUT')
      setPending(null)
    } catch (error) { setError(errorMessage(error)) }
    finally { lock.current = false; setSaving(false) }
  }
  return <>
    {dialog}
    <Control labeled={labeled} commandIcon={Gauge} heading={t('Context', 'Contexto')} label={`${t('Context', 'Contexto')}: ${tokenLabel} tokens · ${percentage === undefined ? t('Capacity pending', 'Capacidad pendiente') : `${percentage}% ${t('used', 'usado')}`}`} icon={<div className="context-token-count" aria-hidden="true" data-unknown={percentage === undefined}>
      <svg viewBox="0 0 40 40" focusable="false">
        <circle className="context-ring-track" cx="20" cy="20" r="17" />
        {percentage !== undefined && <circle className="context-ring-value" cx="20" cy="20" r="17" pathLength="100" strokeDasharray="100" strokeDashoffset={100 - Math.min(100, Math.max(0, percentage))} transform="rotate(-90 20 20)" />}
      </svg>
      <small>{percentage === undefined ? tokenLabel : `${estimate === undefined ? '' : '≈'}${percentage}%`}</small>
    </div>}>
      <div className="context-overview">
        <section className="context-usage-card">
          <div className="context-section-heading">
            <h3>{t('Context occupied', 'Contexto ocupado')}</h3>
            {percentage !== undefined && <strong>{estimate === undefined ? '' : '≈'}{percentage}%</strong>}
          </div>
          <p className="context-token-value">{estimate === undefined ? '' : '≈'}{contextLabel}</p>
          {percentage !== undefined && <progress className="context-progress" aria-label={t('Context usage', 'Uso de contexto')} max={100} value={Math.min(100, percentage)} />}
          {remaining !== undefined && <p>{t('Available (last measurement)', 'Disponible (última medición)')}: {format(remaining)} tokens</p>}
          {estimate !== undefined && <p>{t('≈ Text-only estimate.', '≈ Estimación solo del texto.')}</p>}
          {(catalog.showLoading || catalog.error || (!catalog.waiting && limit === undefined)) && <p role="status">{catalog.showLoading ? t('Checking model capacity…', 'Consultando capacidad del modelo…') : catalog.error ? t('Could not refresh model capacity. Recorded usage is preserved.', 'No se pudo actualizar la capacidad del modelo. El consumo registrado se conserva.') : t('The model catalog does not report a context capacity. Recorded tokens remain available.', 'El catálogo del modelo no informa su capacidad de contexto. Los tokens registrados siguen disponibles.')}</p>}
          <div className="context-refresh"><Button type="button" variant="secondary" disabled={!model || catalog.refreshing} onClick={() => catalog.retry()}><RefreshCw size={14} aria-hidden="true" />{t('Refresh capacity', 'Actualizar capacidad')}</Button></div>
        </section>
        <section className="context-section">
          <div className="context-section-heading"><h3>{t('Tokens processed', 'Tokens procesados')}</h3><strong>{consumptionLabel}</strong></div>
          <p>{t('Recorded work, not remaining context, subscription quota or an invoice.', 'Trabajo registrado, no contexto restante, cuota de suscripción ni una factura.')}</p>
        </section>
        <section className="context-section">
          <div className="context-section-heading">
            <h3>{t('Compaction', 'Compactación')}</h3>
            <Button type="button" disabled={!canCompact} onClick={() => void compact(50)}>{t('Compact context', 'Compactar contexto')}</Button>
          </div>
          <p>{t('Approximate reduction. Uses tokens and may lose detail.', 'Reducción aproximada. Consume tokens y puede perder detalles.')}</p>
          {compacting ? <p role="status">{t('Compacting context…', 'Compactando contexto…')}</p> : compactionUnavailable && <p role="status">{compactionUnavailable}</p>}
          {compactError && <p role="alert" className="error-text">{compactError}</p>}
          <details className="context-disclosure">
            <summary><ChevronRight size={16} aria-hidden="true" />{t('Advanced compaction', 'Compactación avanzada')}</summary>
            <fieldset disabled={!canCompact}>
              <legend>{t('Reduce context', 'Reducir contexto')}</legend>
              <div className="context-reductions">{([30, 50, 70] as const).map((reduction) => <Button key={reduction} type="button" variant="secondary" onClick={() => void compact(reduction)}>{reduction}%</Button>)}</div>
            </fieldset>
          </details>
        </section>
        <details className="context-disclosure">
          <summary><ChevronRight size={16} aria-hidden="true" />{t('Details', 'Detalles')}</summary>
          <div className="context-detail-copy">
            {usage && <p>{t('Last measurement', 'Última medición')}: <time dateTime={usage.measuredAt}>{new Date(usage.measuredAt).toLocaleString(language)}</time></p>}
            {capacity.capacitySource && <p>{t('Capacity source', 'Fuente de capacidad')}: {capacity.capacitySource === 'provider' ? t('Provider catalog', 'Catálogo del proveedor') : capacity.capacitySource === 'runtime' ? t('Agent measurement', 'Medición del agente') : t('Local catalog', 'Catálogo local')}</p>}
            <p>{t('Context is input + output from the last measured model call. SDK totals include cache and reasoning once. After compaction, ≈ indicates a text-only estimate (characters / 4), excluding instructions, tools and attachments, until the next agent measurement.', 'El contexto es entrada + salida de la última llamada medida al modelo. Los totales del SDK incluyen caché y razonamiento una sola vez. Tras compactar, ≈ indica una estimación del texto (caracteres / 4), excluyendo instrucciones, herramientas y adjuntos, hasta la siguiente medición del agente.')}</p>
            {capacity.capacityReference && <p>{t('Capacity reference', 'Referencia de capacidad')}: {capacity.capacityReference}</p>}
            {percentage === undefined && <p>{t('The percentage requires both context usage and the model limit.', 'El porcentaje requiere conocer el uso de contexto y el límite del modelo.')}</p>}
            <p>{t('Recorded input + output across calls, including continuations and compaction. Cached input is counted once per call. This is not remaining context or subscription quota.', 'Entrada + salida registradas entre llamadas, incluidas continuaciones y compactación. La entrada en caché se cuenta una vez por llamada. Esto no es contexto disponible ni cuota de suscripción.')}</p>
            {consumption.incomplete && <p>{t('Historical usage is incomplete; missing calls cannot be reconstructed.', 'El consumo histórico es incompleto; las llamadas faltantes no pueden reconstruirse.')}</p>}
            <p>{t('Recent messages remain intact. Higher reductions lose more detail; visible history and total consumption are preserved.', 'Los mensajes recientes permanecen intactos. Una mayor reducción pierde más detalle; el historial visible y el consumo total se conservan.')}</p>
          </div>
        </details>
      </div>
    </Control>
    <Control labeled={labeled} iconOnly commandIcon={PermissionIcon} onClose={() => setPending(null)} heading={t('Access level', 'Nivel de acceso')} label={permissionLabel(mode)} icon={<PermissionIcon size={15} aria-hidden="true" />}>
      <fieldset className="permission-options" disabled={saving}>
        <legend>{t('Agent permissions', 'Permisos del agente')}</legend>
        <label><input type="radio" name={`permission-${conversation.id}`} checked={mode === 'read-only'} onChange={() => void change('read-only')} />{permissionLabel('read-only')}<small>{t('No file writes, terminal, or MCP.', 'Sin escribir archivos, terminal ni MCP.')}</small></label>
        <label><input type="radio" name={`permission-${conversation.id}`} checked={mode === 'approval'} onChange={() => void change('approval')} />{permissionLabel('approval')}<small>{t('Approve each write, command, or MCP action.', 'Aprueba cada escritura, comando o acción MCP.')}</small></label>
        <label><input type="radio" name={`permission-${conversation.id}`} checked={mode === 'full-access'} onChange={() => void change('full-access')} />{permissionLabel('full-access')}<small>{t('Writes and authorized tools run without prompting. Terminal and MCP require separate access.', 'Escrituras y herramientas autorizadas sin preguntar. Terminal y MCP requieren acceso aparte.')}</small></label>
      </fieldset>
      {mode === 'full-access' && <p role="status">{t('Automatic actions. Stopping does not undo changes.', 'Acciones automáticas. Detener no deshace cambios.')}</p>}
      {busy && !pending && <p role="status">{t('Select another permission to apply it and continue automatically.', 'Selecciona otro permiso para aplicarlo y continuar automáticamente.')}</p>}
      {pending && pending !== mode && <div><p role="status">{t('Switch to', 'Cambiar a')} <strong>{permissionLabel(pending)}</strong>: {t('the current step will finish safely, pending approval will be rejected, and work will resume automatically with the new permissions. Completed actions will not be undone.', 'el paso actual terminará de forma segura, la aprobación pendiente se rechazará y el trabajo continuará automáticamente con los nuevos permisos. Las acciones completadas no se desharán.')}</p><div className="dialog-actions"><Button cancelAction type="button" variant="secondary" disabled={saving} onClick={() => setPending(null)}>{t('Cancel', 'Cancelar')}</Button><Button defaultAction={pending !== 'full-access'} confirmOnFocus={pending === 'full-access'} type="button" disabled={saving} onClick={() => void change(pending, true)}>{t('Apply and continue', 'Aplicar y continuar')}</Button></div></div>}
      {saving && <p role="status">{t('Saving permissions…', 'Guardando permisos…')}</p>}
      {error && <p role="alert" className="error-text">{error}</p>}
      <details>
        <summary className="workspace-disclosure"><DisclosureChevron />{t('Details', 'Detalles')}</summary>
        <p>{t('Saved per conversation, including queued messages, until you change it. Manual terminal, browser, and Git controls are unaffected.', 'Se guarda por conversación, incluidos los mensajes en cola, hasta que lo cambies. No afecta a los controles manuales de terminal, navegador y Git.')}</p>
        <p>{t('Full access includes tools set to ask; explicit blocks are respected. Terminal and MCP are not sandboxed to the workspace.', 'El acceso completo incluye herramientas configuradas para preguntar; se respetan los bloqueos explícitos. Terminal y MCP no están aislados al workspace.')}</p>
        <p>{t('Enable terminal and MCP in Settings → Terminal and MCP.', 'Habilita terminal y MCP en Ajustes → Terminal y MCP.')}</p>
      </details>
    </Control>
  </>
}
