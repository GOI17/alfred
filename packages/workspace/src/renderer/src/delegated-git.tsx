import { useEffect, useRef, useState } from 'react'
import type { GitOverview } from '../../shared/contracts'
import { api, errorMessage } from './api'
import { Button } from './components/ui/button'
import { ChevronRight, DisclosureChevron, FileDiff, GitBranch, GitCommitHorizontal } from './components/ui/icon'
import { GitDiff, useGitDiff } from './git-review'
import { liveRefresh } from './live-refresh'
import { useUI } from './ui-preferences'

type Change = GitOverview['changes'][number]
export type DiffTarget = { title: string; path?: string; revision: string; revisions?: string[] }

export function changeRevisions({ status }: Change) {
  if (status === '??' || /U|AA|DD/.test(status)) return ['working']
  return [...(status[1] !== ' ' ? ['working'] : []), ...(status[0] !== ' ' ? ['staged'] : [])]
}

export function changeTarget(change: Change): DiffTarget {
  const revisions = changeRevisions(change)
  return { title: change.path, path: change.path, revision: revisions[0] ?? 'working', revisions }
}

export function useGitOverview(conversationId: string, active: boolean) {
  const [data, setData] = useState<GitOverview>()
  const [error, setError] = useState('')
  useEffect(() => {
    if (!active) return
    return liveRefresh(async signal => {
      const result = await api<GitOverview>(`/conversations/${conversationId}/git/overview`, undefined, undefined, signal)
      if (!signal.aborted) { setData(result); setError('') }
    }, cause => setError(errorMessage(cause)), 5000)
  }, [active, conversationId])
  return { data, error }
}

export function LocalDiff({ conversationId, target, active, onBack }: {
  conversationId: string; target: DiffTarget; active: boolean; onBack: () => void
}) {
  const { t } = useUI()
  const revisions = target.revisions ?? []
  const [selected, setSelected] = useState(target.revision)
  const revision = revisions.includes(selected) ? selected : revisions[0] ?? target.revision
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => { if (active) root.current?.querySelector<HTMLButtonElement>('.git-diff-heading button')?.focus() }, [active])
  return <div className="delegated-git" ref={root}>
    {revisions.length > 1 && <div className="delegated-diff-revisions" aria-label={t('Change versions', 'Versiones del cambio')}>
      {revisions.map(item => <Button key={item} size="small" variant="ghost" aria-pressed={revision === item} onClick={() => setSelected(item)}>{item === 'staged' ? t('Staged', 'Preparado') : t('Unstaged', 'Sin preparar')}</Button>)}
    </div>}
    <DiffContent key={revision} conversationId={conversationId} revision={revision} target={target} active={active} onBack={onBack} />
  </div>
}

function DiffContent({ conversationId, revision, target, active, onBack }: {
  conversationId: string; revision: string; target: DiffTarget; active: boolean; onBack: () => void
}) {
  const { diff, diffError } = useGitDiff(`/conversations/${conversationId}`, revision, 0, active, target.path)
  return <GitDiff revisionTitle={target.title} diff={diff} diffError={diffError} setRevision={onBack} />
}

export function DelegatedGit({ data, error, workspacePath, reportedFiles, onDiff, onTools }: {
  data?: GitOverview; error: string; workspacePath: string; reportedFiles?: string[];
  onDiff: (target: DiffTarget, opener: HTMLButtonElement) => void; onTools: () => void
}) {
  const { t } = useUI()
  const latestCommit = data?.latestCommit
  const reported = new Set(reportedFiles)
  function fileGroup(changes: Change[], title: string) {
    if (!changes.length) return null
    return <section className="delegated-git-file-group"><h3>{title}</h3>
      <ul className="delegated-git-list">{changes.map(change => {
        const { path, lines, status } = change
        const separator = path.lastIndexOf('/')
        const statLabel = lines ? t(`${lines.added} lines added, ${lines.removed} removed`, `${lines.added} líneas añadidas, ${lines.removed} eliminadas`) : undefined
        return <li key={path}><button type="button" className="delegated-git-row delegated-git-file" aria-label={`${t('View diff', 'Ver diff')}: ${path}`} aria-description={statLabel} onClick={event => onDiff(changeTarget(change), event.currentTarget)}>
          <FileDiff size={16} />
          <span><strong>{path.slice(separator + 1)}</strong>{separator >= 0 && <small>{path.slice(0, separator + 1)}</small>}</span>
          <span className="delegated-git-stat" aria-hidden="true">{lines ? <><span className="git-added">+{lines.added}</span>{lines.removed > 0 && <span className="git-removed">−{lines.removed}</span>}</> : status === '??' ? t('New', 'Nuevo') : ''}</span>
          <ChevronRight size={14} />
        </button></li>
      })}</ul>
    </section>
  }
  return <>
    <header className="delegated-git-heading">
      <div><h2>{t('Local changes', 'Cambios locales')}</h2>
        {data && <p>{data.changes.length === 1 ? t('1 file with uncommitted changes', '1 archivo con cambios sin commit') : t(`${data.changes.length} files with uncommitted changes`, `${data.changes.length} archivos con cambios sin commit`)}</p>}
      </div>
      <span className="delegated-git-badge">{t('Read only', 'Solo lectura')}</span>
    </header>
    {error && <p className="git-notice git-notice-error" role="alert">{data && t('Last available data. ', 'Últimos datos disponibles. ')}{error}</p>}
    {!data && !error && <p className="git-hint" role="status">{t('Loading local changes…', 'Cargando cambios locales…')}</p>}
    {data && (data.changes.length ? <div className="delegated-git-changes">
      {fileGroup(data.changes.filter(change => reported.has(change.path)), t('Reported in the latest delivery', 'Indicados en la última entrega'))}
      {fileGroup(data.changes.filter(change => !reported.has(change.path)), t('Workspace changes · unconfirmed origin', 'Cambios del workspace · origen sin confirmar'))}
    </div> : <p className="git-hint">{t('No local changes.', 'No hay cambios locales.')}</p>)}
    {data && <section className="delegated-git-section">
      <h3>{t('Latest commit', 'Último commit')}</h3>
      {latestCommit ? <button type="button" className="delegated-git-row delegated-git-commit" onClick={event => onDiff({ title: `Commit ${latestCommit.shortHash} · ${latestCommit.subject}`, revision: latestCommit.hash }, event.currentTarget)}>
        <GitCommitHorizontal size={16} />
        <span><strong>{latestCommit.subject}</strong><small>{latestCommit.author} · <code>{latestCommit.shortHash}</code></small></span>
        <ChevronRight size={14} />
      </button> : <p className="git-hint">{t('No commits yet.', 'Todavía no hay commits.')}</p>}
    </section>}
    {data && <details className="delegated-git-metadata">
      <summary><GitBranch size={16} /><span><strong>{t('Repository details', 'Datos del repositorio')}</strong><small>{data.branch ?? t('Detached HEAD', 'HEAD separado')}</small></span><DisclosureChevron /></summary>
      <dl>
        <div><dt>Worktree</dt><dd><code>{workspacePath}</code></dd></div>
        <div><dt>{t('Remotes', 'Remotos')}</dt><dd><code>{data.remotes.join(', ') || t('None', 'Ninguno')}</code></dd></div>
        <div><dt>{t('Tracking branch', 'Rama de seguimiento')}</dt><dd>{data.upstream ?? t('Not configured', 'Sin configurar')}</dd></div>
      </dl>
    </details>}
    <footer className="delegated-footer"><Button variant="ghost" size="small" onClick={onTools}>{t('Open Git tools', 'Abrir herramientas Git')}<ChevronRight size={14} /></Button></footer>
  </>
}
