import { useRef, useState } from 'react'
import { ApprovalCard } from '../src/renderer/src/approval-card'
import { Button } from '../src/renderer/src/components/ui/button'
import { Dialog } from '../src/renderer/src/components/ui/dialog'
import { Activity, ArrowLeft, Check, ChevronRight, ClipboardList, FileDiff, GitBranch, Shield } from '../src/renderer/src/components/ui/icon'
import { Textarea } from '../src/renderer/src/components/ui/input'
import { GitDiff } from '../src/renderer/src/git-review'
import { approval, patches } from './delegated-work-data'
import { DelegatedGitDetails } from './delegated-work-git'
import '../src/renderer/src/assets/git-panel.css'
import './delegated-work.css'

const tasks = {
  logout: { title: 'Corregir el cierre de sesión', detail: 'Espera permiso de escritura', icon: Shield },
  navigation: { title: 'Ajustar la navegación móvil', detail: 'Entrega lista · 2 archivos', icon: ClipboardList },
  history: { title: 'Investigar la lentitud del historial', detail: 'Midiendo la primera carga', icon: Activity },
  docs: { title: 'Documentar la instalación', detail: 'Entrega revisada', icon: Check },
}
type Task = keyof typeof tasks

export function DelegatedWorkPreview({ conversationId, startInGit = false }: { conversationId: string; startInGit?: boolean }) {
  const [git, setGit] = useState(startInGit)
  const [task, setTask] = useState<Task>()
  const [file, setFile] = useState<string>()
  const [decision, setDecision] = useState<boolean>()
  const [review, setReview] = useState<'reviewed' | 'adjustments'>()
  const [asking, setAsking] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const body = useRef<HTMLDivElement>(null)
  const attention: Task[] = [...(decision === undefined ? ['logout' as const] : []), ...(!review ? ['navigation' as const] : [])]
  const working: Task[] = ['history', ...(decision === true ? ['logout' as const] : []), ...(review === 'adjustments' ? ['navigation' as const] : [])]
  const closed: Task[] = [...(decision === false ? ['logout' as const] : []), ...(review === 'reviewed' ? ['navigation' as const] : []), 'docs']
  const detail = (id: Task) => id === 'logout' && decision !== undefined ? (decision ? 'Permiso recibido · escritura sin confirmar' : 'Escritura rechazada')
    : id === 'navigation' && review ? (review === 'reviewed' ? 'Entrega revisada' : 'Se pidieron ajustes') : tasks[id].detail
  const focus = (selector: string) => requestAnimationFrame(() => body.current?.querySelector<HTMLElement>(selector)?.focus())
  function group(title: string, ids: Task[]) {
    return <section className="delegated-group"><h3>{title} <span className="git-count">{ids.length}</span></h3>
      {ids.length ? <ul>{ids.map(id => {
        const Icon = tasks[id].icon
        return <li key={id}><button type="button" className="delegated-item" data-task={id} onClick={() => { setTask(id); focus('h2') }}>
          <span className="delegated-item-icon" data-attention={attention.includes(id)}><Icon size={16} /></span>
          <span><strong>{tasks[id].title}</strong><small>{detail(id)}</small></span><ChevronRight size={14} />
        </button></li>
      })}</ul> : <p className="git-hint">No hay decisiones ni entregas pendientes.</p>}
    </section>
  }
  return <div className="git-workbench delegated-preview">
    <nav className="git-section-nav delegated-nav" aria-label="Vistas de trabajo delegado">
      <button type="button" aria-pressed={!git} onClick={() => setGit(false)}><ClipboardList size={15} /> Bandeja <span className="git-count">{attention.length}</span></button>
      <button type="button" aria-pressed={git} onClick={() => setGit(true)}><GitBranch size={15} /> Detalles Git</button>
    </nav>
    <p className="delegated-demo">Vista previa · datos ficticios</p>
    {git ? <DelegatedGitDetails /> : <div className="git-workbench-content delegated-body" ref={body}>
      {file ? <GitDiff revisionTitle={file} diff={{ text: patches.get(file) ?? '', truncated: false }} diffError="" setRevision={() => {
        setFile(undefined); focus(`[data-open-diff="${file}"]`)
      }} /> : task ? <>
        <Button size="small" variant="ghost" onClick={() => { setTask(undefined); focus(`[data-task="${task}"]`) }}><ArrowLeft size={16} /> Volver a la bandeja</Button>
        <header className="delegated-title"><small>{detail(task)}</small><h2 tabIndex={-1}>{tasks[task].title}</h2></header>
        {task === 'logout' && <>
          <p>El encargo pide permiso antes de modificar autenticación. El agente propone redirigir al inicio después de limpiar la sesión.</p>
          {decision === undefined ? <ApprovalCard conversationId={conversationId} approval={approval} onError={setError} onDecisionReceived={accepted => { setDecision(accepted); setError(''); focus('h2') }} />
            : <p className="git-notice">{decision ? 'Permiso recibido. No hay confirmación de que se haya escrito el archivo.' : 'Rechazaste la propuesta. No se escribió el archivo.'}</p>}
          {error && <p role="alert" className="git-notice git-notice-error">{error}</p>}
        </>}
        {task === 'navigation' && <>
          <section className="delegated-facts"><h3>Encargo</h3><p>Cerrar el menú con Escape y devolver el foco al botón que lo abrió.</p>
            <h3>Qué cambió</h3><p>El menú devuelve el foco al cerrarse. Se agregó una prueba de teclado.</p>
            <ul className="delegated-files">{Array.from(patches.keys(), path => <li key={path}><button type="button" data-open-diff={path} onClick={() => { setFile(path); focus('.git-diff-heading button') }}><FileDiff size={16} /><span>{path.split('/').at(-1)}</span><ChevronRight size={14} /></button></li>)}</ul>
            <h3>Verificación</h3><p>Pasaron 8 pruebas del menú. Falta comprobar el comportamiento en Safari móvil.</p>
          </section>
          {review === 'adjustments' && <p className="git-notice" role="status"><strong>Ajustes solicitados (simulación):</strong> {note}</p>}
          {review === 'reviewed' && <p className="git-notice" role="status">Revisión registrada. No se creó un commit ni se enviaron cambios.</p>}
          {!review && <div className="delegated-actions">
            <Button variant="secondary" size="small" onClick={() => { setNote(''); setAsking(true) }}>Pedir ajustes</Button>
            <Button size="small" onClick={() => { setReview('reviewed'); focus('h2') }}><Check size={15} /> Marcar como revisado</Button>
          </div>}
        </>}
        {task === 'history' && <section className="delegated-facts"><h3>Última actividad</h3><p>El agente está comparando la primera carga con las siguientes.</p><h3>Próximo paso</h3><p>Separar el tiempo de lectura del repositorio del tiempo de renderizado. Todavía no hay cambios ni una entrega.</p></section>}
        {task === 'docs' && <section className="delegated-facts"><h3>Qué se entregó</h3><p>Actualizó la guía de instalación y comprobó los pasos desde un entorno limpio. La entrega ya fue revisada.</p></section>}
      </> : <>
        <header className="delegated-title"><h2>{attention.length ? (attention.length === 1 ? '1 requiere tu atención' : `${attention.length} requieren tu atención`) : 'Todo al día'}</h2><p>Decide sobre permisos y revisa las entregas de esta conversación.</p></header>
        {group('Requiere tu atención', attention)}
        {group('En curso', working)}
        {group('Cerrado', closed)}
        <footer className="delegated-footer"><p><strong>Cambios del workspace</strong></p><p><code>docs/notas-locales.md</code> · No se pudo confirmar el origen.</p></footer>
      </>}
    </div>}
    <Dialog open={asking} onClose={() => setAsking(false)} title="Pedir ajustes" description="En esta vista previa no se envía ningún mensaje al agente.">
      <form onSubmit={event => {
        event.preventDefault()
        if (!note.trim()) return
        setNote(note.trim()); setReview('adjustments'); setAsking(false); focus('h2')
      }}>
        <label htmlFor="delegated-note">¿Qué debe ajustar el agente?</label>
        <Textarea id="delegated-note" rows={3} required value={note} onChange={event => setNote(event.target.value)} />
        <div className="dialog-actions"><Button variant="secondary" cancelAction onClick={() => setAsking(false)}>Cancelar</Button><Button type="submit" disabled={!note.trim()}>Simular solicitud</Button></div>
      </form>
    </Dialog>
  </div>
}
