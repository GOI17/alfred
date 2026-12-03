import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { MAX_MESSAGE, resolveProposal, type Project, type Workspace } from './model.ts'
import { getKey, native, requestReply } from './platform.ts'
import { transact } from './store.ts'
import { Files, Review, Settings } from './views.tsx'
import './styles.css'

type Tab = 'Archivos' | 'Chat' | 'Ajustes'
function App() {
  const [workspace, setWorkspace] = useState<Workspace>()
  const [pid, selectProject] = useState('')
  const [did, selectDocument] = useState('')
  const [tab, setTab] = useState<Tab>('Archivos')
  const [name, setName] = useState('')
  const [text, setText] = useState('')
  const [share, setShare] = useState(false)
  const [busy, setBusy] = useState(false)
  const locked = useRef(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [online, setOnline] = useState(navigator.onLine)
  const project = workspace?.projects.find(item => item.id === pid) ?? workspace?.projects[0]
  const file = project?.documents.find(item => item.id === did) ?? project?.documents[0]
  const chooseFile = (id: string) => { selectDocument(id); setShare(false) }

  useEffect(() => {
    void transact().then(setWorkspace, () => setError('No se pudieron recuperar tus datos locales.'))
    const refresh = () => setOnline(navigator.onLine)
    addEventListener('online', refresh); addEventListener('offline', refresh)
    return () => { removeEventListener('online', refresh); removeEventListener('offline', refresh) }
  }, [])

  async function run(task: () => Promise<void>) {
    if (locked.current) return
    locked.current = true
    setBusy(true); setError(''); setNotice('')
    try { await task() }
    catch (err) { setError(err instanceof Error ? err.message : 'No se pudo completar la operación.') }
    finally { locked.current = false; setBusy(false) }
  }

  async function change(fn: (value: Workspace) => void) { setWorkspace(await transact(fn)) }
  async function updateProject(fn: (value: Project) => void) {
    await change(value => {
      const target = value.projects.find(item => item.id === project?.id)
      if (!target) throw new Error('El proyecto no está disponible.')
      fn(target)
    })
  }

  function create(event: FormEvent) {
    event.preventDefault()
    if (!name.trim()) return
    void run(async () => {
      const id = crypto.randomUUID()
      await change(value => {
        if (value.projects.length >= 30) throw new Error('Límite: 30 proyectos.')
        value.projects.push({ id, name: name.trim(), documents: [], history: [] })
      })
      selectProject(id); chooseFile(''); setName(''); setText(''); setTab('Archivos')
    })
  }

  function send(event: FormEvent) {
    event.preventDefault()
    const prompt = text.trim()
    if (!project || !workspace || !prompt || !online) return
    void run(async () => {
      const key = await getKey()
      if (!key) throw new Error('Guarda tu clave de OpenAI en Ajustes para usar el chat.')
      const document = share ? file : undefined
      const response = await requestReply(key, workspace.model, project.history, prompt, document)
      await updateProject(value => value.history.push(
        { id: crypto.randomUUID(), role: 'user', text: prompt, shared: document?.name },
        { id: crypto.randomUUID(), role: 'assistant', ...response },
      ))
      setText(''); setShare(false)
    })
  }

  return <main>
    <header><p className="eyebrow">ALFREDLABS / {native ? 'MÓVIL' : 'VISTA PREVIA'}</p><h1>Alfred Workspace</h1>
      <p className="subtitle">{online ? 'Tus proyectos viven en este dispositivo.' : 'Sin conexión · los proyectos y el historial siguen disponibles.'}</p></header>
    {error && <p role="alert" className="error">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!workspace ? <p>{error ? 'Cierra y vuelve a abrir Alfred para reintentar.' : 'Abriendo espacio local…'}</p> : <>
      <section className="card">
        <form className="row" onSubmit={create}>
          <label>Nuevo proyecto<input value={name} maxLength={80} onChange={e => setName(e.target.value)} placeholder="Nombre del proyecto" /></label>
          <button disabled={busy || !name.trim()}>Crear</button>
        </form>
        {project && <label>Proyecto activo<select value={project.id} disabled={busy} onChange={e => {
          selectProject(e.target.value); chooseFile(''); setText('')
        }}>{workspace.projects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
      </section>
      <nav aria-label="Secciones de Workspace">{(['Archivos', 'Chat', 'Ajustes'] as const).map(item => <button key={item} type="button" aria-pressed={tab === item} disabled={busy} onClick={() => setTab(item)}>{item}</button>)}</nav>
      {tab === 'Ajustes' && <Settings model={workspace.model} busy={busy} run={run} onSave={model => change(value => { value.model = model })} notify={setNotice} />}
      {tab !== 'Ajustes' && !project && <p>Crea un proyecto para empezar.</p>}
      {project && <div hidden={tab !== 'Archivos'}><Files project={project} file={file} choose={chooseFile} busy={busy} run={run} update={updateProject} notify={setNotice} /></div>}
      {tab === 'Chat' && project && <section className="card" aria-label="Chat del proyecto">
        <div className="history" aria-label="Historial">
          {!project.history.length && <p>Aún no hay mensajes.</p>}
          {project.history.map(item => <article key={item.id} className={`message ${item.role}`}>
            <strong>{item.role === 'user' ? 'Tú' : 'Alfred'}</strong>{item.shared && <small> · Archivo enviado: {item.shared}</small>}
            <p>{item.text}</p>{item.proposal && <Review proposal={item.proposal} busy={busy} resolve={apply => run(async () => {
              await updateProject(value => resolveProposal(value, item.id, apply))
              setNotice(apply ? 'Cambio aplicado al archivo local.' : 'Propuesta descartada.')
            })} />}
          </article>)}
        </div>
        <form onSubmit={send}>
          <label>Mensaje<textarea value={text} disabled={busy} maxLength={MAX_MESSAGE} onChange={e => setText(e.target.value)} rows={3} placeholder="Pide ayuda o propón un cambio…" /></label>
          {file && <label className="checkbox"><input type="checkbox" disabled={busy} checked={share} onChange={e => setShare(e.target.checked)} /> Adjuntar {file.name} a este mensaje</label>}
          <p className="hint">Al enviar, OpenAI recibe este mensaje, hasta 8 mensajes anteriores y la última versión guardada del archivo solo si lo adjuntas.</p>
          <button disabled={busy || !text.trim() || !online}>{busy ? 'Procesando…' : 'Enviar'}</button>
        </form>
      </section>}
    </>}
  </main>
}

createRoot(document.getElementById('root')!).render(<App />)
