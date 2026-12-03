import type { ToolActivity } from '../../shared/contracts'
import { DisclosureChevron } from './components/ui/icon'
import { useUI } from './ui-preferences'
import './assets/tool-activity.css'

const statuses = {
  pending: ['Pending', 'Pendiente'],
  succeeded: ['Completed', 'Completada'],
  failed: ['Failed', 'Fallida'],
  rejected: ['Rejected', 'Rechazada'],
  stopped: ['Stopped', 'Detenida'],
  partial: ['Partially completed', 'Completada en parte'],
  deferred: ['Deferred', 'Pospuesta'],
  unknown: ['Outcome unconfirmed', 'Resultado sin confirmar'],
} as const satisfies Record<ToolActivity['status'], readonly [string, string]>

export function ToolActivityNote({ text, activity }: { text: string; activity: ToolActivity }) {
  const { t, language } = useUI()
  const number = new Intl.NumberFormat(language)
  const [statusEn, statusEs] = statuses[activity.status]
  return <details className="tool-activity-note">
    <summary className="workspace-disclosure"><DisclosureChevron />{text}</summary>
    <dl>
      <dt>{t('Status', 'Estado')}</dt><dd>{t(statusEn, statusEs)}</dd>
      {!!activity.paths?.length && <>
        <dt>{t('Paths', 'Rutas')}</dt><dd>{activity.paths.map((path, index) => <code key={index}>{path}</code>)}</dd>
      </>}
      {activity.program && <><dt>{t('Initial program', 'Programa inicial')}</dt><dd><code>{activity.program}</code></dd></>}
      {activity.mcp && <><dt>MCP</dt><dd><code>{activity.mcp}</code></dd></>}
      {activity.capability && <><dt>{t('Access requested', 'Acceso solicitado')}</dt><dd>{activity.capability === 'terminal' ? 'Terminal' : 'MCP'}</dd></>}
      {activity.bytes !== undefined && <><dt>{t('Bytes read', 'Bytes leídos')}</dt><dd>{number.format(activity.bytes)}</dd></>}
      {activity.entries !== undefined && <><dt>{t('Entries returned', 'Entradas devueltas')}</dt><dd>{number.format(activity.entries)}</dd></>}
      {activity.savedCount !== undefined && <><dt>{t('Files saved', 'Archivos guardados')}</dt><dd>{number.format(activity.savedCount)}</dd></>}
      {!!activity.savedPaths?.length && <>
        <dt>{t('Saved paths', 'Rutas guardadas')}</dt><dd>{activity.savedPaths.map((path, index) => <code key={index}>{path}</code>)}</dd>
      </>}
      {activity.exitCode !== undefined && <><dt>{t('Exit code', 'Código de salida')}</dt><dd>{activity.exitCode ?? t('Not available', 'No disponible')}</dd></>}
      {activity.errorCode && <><dt>{t('Error', 'Error')}</dt><dd>{activity.errorCode === 'invalid-input' ? t('Invalid input', 'Parámetros no válidos') : <code>{activity.errorCode}</code>}</dd></>}
      {activity.truncated && <><dt>{t('Output', 'Salida')}</dt><dd>{t('Truncated', 'Recortada')}</dd></>}
      {activity.durationMs !== undefined && <><dt>{t('Elapsed time', 'Tiempo transcurrido')}</dt><dd>{number.format(activity.durationMs)} ms</dd></>}
    </dl>
  </details>
}
