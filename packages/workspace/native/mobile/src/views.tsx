import { useEffect, useState } from 'react'
import { diffLines } from 'diff'
import { addDocument, MAX_FILE_BYTES, saveDocument, type Document, type Project, type Proposal } from './model.ts'
import { exportFile, getKey, native, removeKey, saveKey } from './platform.ts'

type Run = (task: () => Promise<void>) => Promise<void>
export function Settings({ model, busy, run, onSave, notify }: { model: string; busy: boolean; run: Run; onSave: (model: string) => Promise<void>; notify: (text: string) => void }) {
  const [key, setKey] = useState('')
  const [selected, setModel] = useState(model)
  const [stored, setStored] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  useEffect(() => {
    let active = true
    void getKey().then(value => { if (active) setStored(Boolean(value)) }, () => { if (active) setUnavailable(true) })
    return () => { active = false }
  }, [])
  return <section className="card"><h2>Proveedor de IA</h2>
    <p className="hint">El chat necesita internet, una clave de la API de OpenAI y cuota. {native ? 'La clave se guarda en el almacén seguro del dispositivo.' : 'En esta vista previa la clave se mantiene solo en memoria.'}</p>
    {unavailable && <p role="alert">No se pudo consultar el almacén seguro.</p>}
    <form onSubmit={e => {
      e.preventDefault()
      void run(async () => {
        if (!/^[a-zA-Z0-9._:-]{1,100}$/.test(selected.trim())) throw new Error('Indica un identificador de modelo válido.')
        if (key.trim()) { await saveKey(key); setKey(''); setStored(true); setUnavailable(false) }
        await onSave(selected.trim()); notify('Ajustes guardados.')
      })
    }}>
      <label>Clave de OpenAI<input type="password" value={key} onChange={e => setKey(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder={stored ? 'Clave guardada' : 'sk-…'} /></label>
      <label>Modelo<input value={selected} onChange={e => setModel(e.target.value)} autoCapitalize="none" spellCheck={false} maxLength={100} /></label>
      <div className="actions"><button disabled={busy}>Guardar ajustes</button>
        {stored && <button type="button" disabled={busy} onClick={() => run(async () => { await removeKey(); setStored(false); setKey(''); notify('Clave eliminada.') })}>Quitar clave</button>}</div>
    </form>
  </section>
}

export function Files({ project, file, busy, run, update, choose, notify }: { project: Project; file?: Document; busy: boolean; run: Run; update: (fn: (project: Project) => void) => Promise<void>; choose: (id: string) => void; notify: (text: string) => void }) {
  return <section className="card" aria-label="Archivos del proyecto">
    <label>Importar copia de un archivo UTF-8<input type="file" disabled={busy} onChange={e => {
      const incoming = e.target.files?.[0]
      e.target.value = ''
      if (!incoming) return
      void run(async () => {
        if (incoming.size > MAX_FILE_BYTES) throw new Error('Solo texto UTF-8 de hasta 64 KiB.')
        let text: string
        try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await incoming.arrayBuffer()) }
        catch { throw new Error('No se pudo importar. Selecciona un archivo de texto UTF-8.') }
        let id = ''
        await update(value => { id = addDocument(value, incoming.name, text).id })
        choose(id); notify('Copia importada.')
      })
    }} /></label>
    {file && <><label>Archivo activo<select value={file.id} disabled={busy} onChange={e => choose(e.target.value)}>
      {project.documents.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label><Editor key={`${file.id}:${file.revision}`} file={file} busy={busy}
      onSave={text => run(async () => { await update(value => saveDocument(value, file.id, file.revision, text)); notify('Archivo guardado.') })}
      onExport={() => run(() => exportFile(file))} /></>}
  </section>
}

function Editor({ file, busy, onSave, onExport }: { file: Document; busy: boolean; onSave: (text: string) => void; onExport: () => void }) {
  const [draft, setDraft] = useState(file.text)
  const dirty = draft !== file.text
  return <form onSubmit={e => { e.preventDefault(); if (dirty) onSave(draft) }}>
    <label>Contenido de {file.name}<textarea className="editor" spellCheck={false} autoCapitalize="none" value={draft} onChange={e => setDraft(e.target.value)} disabled={busy} rows={9} /></label>
    {dirty && <p className="hint">Guarda antes de cambiar de archivo para no perder el borrador.</p>}
    <div className="actions"><button disabled={busy || !dirty}>Guardar archivo</button><button type="button" disabled={busy || dirty} onClick={onExport}>Exportar copia</button></div>
  </form>
}

export function Review({ proposal, busy, resolve }: { proposal: Proposal; busy: boolean; resolve: (apply: boolean) => void }) {
  const [open, setOpen] = useState(false)
  const changes = open ? diffLines(proposal.before, proposal.after, { maxEditLength: 1200 }) : undefined
  return <details onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>{proposal.name} · {proposal.status === 'pending' ? 'Revisar cambio' : proposal.status === 'applied' ? 'Aplicado' : 'Descartado'}</summary>
    {open && (changes ? <pre aria-label="Diferencias">{changes.map((part, i) => <span key={i} className={part.added ? 'add' : part.removed ? 'remove' : ''}>{part.value.replace(/^(?=.)/gm, part.added ? '+ ' : part.removed ? '− ' : '  ')}</span>)}</pre> : <>
      <strong>Antes</strong><pre>{proposal.before}</pre><strong>Después</strong><pre>{proposal.after}</pre>
    </>)}
    {open && proposal.status === 'pending' && <div className="actions"><button disabled={busy} onClick={() => resolve(true)}>Aplicar cambio</button><button disabled={busy} onClick={() => resolve(false)}>Descartar</button></div>}
  </details>
}
