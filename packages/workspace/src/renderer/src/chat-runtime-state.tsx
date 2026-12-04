import { useRef, useState } from 'react'
import type { AgentState } from '../../shared/contracts'
import { api, errorMessage, localWorkspaceRuntime } from './api'
import { useUI } from './ui-preferences'

type Operation = 'send' | 'stop' | 'queue' | 'resume' | 'discard-recovery'
type RequestState = { operation: Operation; phase: 'pending' | 'confirmed' | 'uncertain' }

/** Serialize mutations; a lost response is not evidence that a mutation failed. */
export function useChatRequest(conversationId: string, onError: (message: string) => void) {
  const lock = useRef(false)
  const [request, setRequest] = useState<RequestState>()
  async function perform<T = unknown>(operation: Operation, path: string, body: object = {}, rejection?: (result: T) => string | undefined) {
    if (lock.current) return false
    lock.current = true
    onError('')
    setRequest({ operation, phase: 'pending' })
    try {
      const result = await api<T>(`/conversations/${conversationId}/${path}`, body)
      const rejected = rejection?.(result)
      setRequest({ operation, phase: 'confirmed' })
      lock.current = false
      if (rejected) onError(rejected)
      return !rejected
    } catch (error) {
      if (localWorkspaceRuntime()) {
        // No automatic retry; keep the draft and let the user decide.
        lock.current = false; setRequest(undefined); onError(errorMessage(error)); return false
      }
      // Keep the lock: the server may have accepted the operation before disconnecting.
      setRequest({ operation, phase: 'uncertain' })
      onError(errorMessage(error))
      return false
    }
  }
  return { request, perform, blocked: request?.phase === 'pending' || request?.phase === 'uncertain' }
}

export function ChatRuntimeState({ agent, request }: { agent?: AgentState; request?: RequestState }) {
  const { t } = useUI()
  let message = ''
  if (request?.phase === 'uncertain') {
    message = t('The operation could not be confirmed. It will not be retried. Review the conversation and actual changes before reloading or sending again. Your draft and partial results are preserved.', 'No se pudo confirmar la operación. No se reintentará. Revisa la conversación y los cambios reales antes de recargar o volver a enviar. Se conservan el borrador y los resultados parciales.')
  } else if (request?.operation === 'stop' && request.phase === 'pending') {
    message = t('Stop requested. Waiting for the agent; previous effects are not undone.', 'Detención solicitada. Esperando al agente; no se revierten los efectos anteriores.')
  } else if (agent?.status === 'error' && !agent.recovery) {
    message = t('The agent encountered an error. Review partial results and changes before continuing. Nothing will be resent automatically.', 'El agente encontró un error. Revisa los resultados parciales y los cambios antes de continuar. No se reenviará nada automáticamente.')
  } else if (agent?.status === 'waiting') {
    message = agent.approval ? t('Waiting for approval.', 'Esperando aprobación.') : t('The agent is waiting.', 'El agente está en espera.')
  } else if (agent?.status === 'running') {
    message = t('The agent is working…', 'El agente está trabajando…')
  } else if (request?.operation === 'stop' && request.phase === 'confirmed') {
    message = t('Stop confirmed by the server; queue paused. Previous effects are not undone.', 'Detención confirmada por el servidor; cola pausada. No se revierten los efectos anteriores.')
  } else if (request?.phase === 'pending') {
    message = t('Sending request…', 'Enviando solicitud…')
  }
  if (!message) return null
  return <p className="chat-runtime-state" role="status" aria-live="polite" aria-atomic="true">{message}</p>
}
