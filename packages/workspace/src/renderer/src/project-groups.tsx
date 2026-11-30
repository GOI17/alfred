import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Folder, Layers, Plus } from './components/ui/icon'
import type { Project } from '../../shared/contracts'
import { useUI } from './ui-preferences'
import { Dialog } from './components/ui/dialog'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'

export type ProjectGroup = { id: string; name: string; members: string[]; memberNames?: Record<string, string> }
const key = 'alfred.projectGroups.v1'
export function readGroups(): ProjectGroup[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) || '[]')
    return Array.isArray(data) ? data.filter((g) => g && typeof g.id === 'string' && typeof g.name === 'string' && Array.isArray(g.members) && g.members.every((id: unknown) => typeof id === 'string')) : []
  } catch { return [] }
}

export function storeGroups(groups: ProjectGroup[]) {
  try { localStorage.setItem(key, JSON.stringify(groups)); return true } catch { return false }
}

export function ProjectGroups({ projects, current, selectProject, choosingSpace, closeChooser, addProject, addSpace, renderProject, groups, active, saveGroup, selectGroup }: {
  groups: ProjectGroup[]; active?: ProjectGroup; saveGroup: (group: ProjectGroup) => Promise<boolean>; selectGroup: (id: string) => void
  choosingSpace: boolean; closeChooser: () => void; addProject: () => void; addSpace: () => void
  projects: Project[]; current?: string; selectProject: (id: string) => void
  renderProject: (project: Project, active: boolean, open: () => void) => ReactNode
}) {
  const { t } = useUI()
  const panelId = useId()
  const nameId = useId()
  const projectsHintId = useId()
  const dock = useRef<HTMLElement>(null)
  const activeTile = useRef<HTMLButtonElement>(null)
  const [draft, edit] = useState<ProjectGroup | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [temporary, setTemporary] = useState(false)
  const byId = new Map(projects.map(project => [project.id, project]))
  const missing = t('This project is not open in Alfred Workspace.', 'Este proyecto no está abierto en Alfred Workspace.')
  useEffect(() => {
    const bar = dock.current
    const tile = activeTile.current
    if (!active || !bar || !tile) return
    const bounds = bar.getBoundingClientRect()
    const item = tile.getBoundingClientRect()
    // Reveal the workspace in a narrow dock without scrolling the chat or sidebar.
    if (item.left < bounds.left) bar.scrollLeft += item.left - bounds.left
    else if (item.right > bounds.right) bar.scrollLeft += item.right - bounds.right
  }, [active])
  async function commit(saved: ProjectGroup) {
    if (saving) return
    setSaving(true)
    setSaveError('')
    try {
      const memberNames = Object.fromEntries(saved.members.flatMap(id => {
        const name = byId.get(id)?.name || saved.memberNames?.[id]
        return typeof name === 'string' ? [[id, name]] : []
      }))
      setTemporary(!await saveGroup({ ...saved, memberNames }))
      edit(null)
    } catch {
      setSaveError(t('Could not save the workspace. Try again.', 'No se pudo guardar el workspace. Inténtalo de nuevo.'))
    } finally { setSaving(false) }
  }
  function closeEditor() {
    if (saving) return
    setSaveError('')
    edit(null)
  }
  return <>
    {choosingSpace && <Dialog open title={t('Add space', 'Agregar espacio')} description={t('Add a project folder or group projects in a named workspace.', 'Agrega una carpeta de proyecto o agrupa proyectos en un workspace con nombre.')} onClose={closeChooser}>
      <div className="dialog-actions">
        <Button onClick={() => { closeChooser(); addProject() }}>{t('Add project', 'Agregar proyecto')}</Button>
        <Button variant="secondary" onClick={() => { closeChooser(); edit({ id: crypto.randomUUID(), name: '', members: [] }) }}>{t('Create workspace', 'Crear workspace')}</Button>
      </div>
    </Dialog>}
    {draft && <Dialog open className="project-group-dialog" title={groups.some(g => g.id === draft.id) ? t('Edit workspace', 'Editar workspace') : t('Create workspace', 'Crear workspace')}
      description={t('Group projects in one space without moving their files.', 'Agrupa proyectos en un mismo espacio sin mover sus archivos.')} onClose={closeEditor}>
      <form onSubmit={e => {
        e.preventDefault()
        if (draft.name.trim()) void commit({ ...draft, name: draft.name.trim() })
      }}>
        <div className="project-group-name">
          <label htmlFor={nameId}>{t('Workspace name', 'Nombre del workspace')}</label>
          <Input id={nameId} required maxLength={100} data-dialog-focus value={draft.name} onChange={e => edit({ ...draft, name: e.target.value })} />
        </div>
        <fieldset className="project-group-projects" aria-describedby={projectsHintId}>
          <legend>{t('Projects', 'Proyectos')}</legend>
          <p id={projectsHintId} className="field-note">{projects.length
            ? t('Choose which projects to include.', 'Elige qué proyectos quieres incluir.')
            : t('No projects available. You can add them later.', 'No hay proyectos disponibles. Puedes añadirlos más adelante.')}</p>
          {projects.length > 0 && <div className="project-group-options">
            {projects.map(p => <label key={p.id} className="project-group-option">
              <Folder size={16} aria-hidden="true" />
              <span>{p.name}</span>
              <input type="checkbox" checked={draft.members.includes(p.id)} onChange={e => edit({ ...draft, members: e.target.checked ? [...draft.members, p.id] : draft.members.filter(id => id !== p.id) })} />
            </label>)}
          </div>}
        </fieldset>
        {saveError && <p role="alert">{saveError}</p>}
        <div className="dialog-actions">
          <Button cancelAction variant="secondary" disabled={saving} onClick={closeEditor}>{t('Cancel', 'Cancelar')}</Button>
          <Button defaultAction type="submit" disabled={saving || !draft.name.trim()}>{t('Save', 'Guardar')}</Button>
        </div>
      </form>
    </Dialog>}
    {active && <section id={panelId} className="workspace-picker project-groups" aria-label={active.name}>
      <div className="workspace-list">
        <strong className="space-overview-trigger"><span>{active.name}</span></strong>
        {active.members.map((id, index) => {
          const project = byId.get(id)
          const name = active.memberNames?.[id]
          const hintId = `${panelId}-unavailable-${index}`
          return project
            ? <button key={id} type="button" className="sidebar-text-button" onClick={() => selectProject(id)}>{project.name}</button>
            : <div key={id} className="workspace-member-unavailable">
              <button type="button" className="sidebar-text-button" aria-disabled="true" aria-describedby={hintId}>{typeof name === 'string' ? name : t('Unavailable project', 'Proyecto no disponible')}</button>
              <span role="tooltip" id={hintId}>{missing}</span>
            </div>
        })}
        {!active.members.length && <p>{t('No projects in this workspace.', 'Este workspace no tiene proyectos.')}</p>}
        <button type="button" className="sidebar-text-button" onClick={() => edit(active)}>{t('Edit workspace', 'Editar workspace')}</button>
      </div>
    </section>}
    {temporary && <p role="status">{t('Saved for this session only.', 'Guardado solo para esta sesión.')}</p>}
    <div className="space-dock-row">
      <div className="space-dock">
        <nav ref={dock} className="space-switcher" aria-label={t('Spaces', 'Espacios')} onKeyDown={event => {
          if (!(event.target instanceof HTMLButtonElement) || !event.target.matches('.space-icon')) return
          const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.space-icon'))
          const index = buttons.indexOf(event.target)
          const next = event.key === 'ArrowRight' ? (index + 1) % buttons.length : event.key === 'ArrowLeft' ? (index - 1 + buttons.length) % buttons.length : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : undefined
          if (next !== undefined) { event.preventDefault(); buttons[next]?.focus() }
        }}>
          {projects.map(p => renderProject(p, !active && current === p.id, () => { if (active || current !== p.id) selectProject(p.id) }))}
          {groups.map(g => <button key={g.id} ref={active?.id === g.id ? activeTile : undefined} type="button" className="space-icon" data-active={active?.id === g.id} aria-expanded={active?.id === g.id} aria-controls={active?.id === g.id ? panelId : undefined} aria-label={`Workspace: ${g.name}`} title={g.name} onClick={() => selectGroup(g.id)}>
            <Layers size={20} aria-hidden="true" />
            <span className="space-initial" aria-hidden="true">{g.name.slice(0, 1).toUpperCase()}</span>
          </button>)}
        </nav>
        <button type="button" className="space-icon space-add" onClick={addSpace} aria-label={t('Add space', 'Agregar espacio')} title={t('Add space', 'Agregar espacio')}><Plus size={22} /></button>
      </div>
    </div>
  </>
}
