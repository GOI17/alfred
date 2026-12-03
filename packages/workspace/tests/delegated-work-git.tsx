import { useRef, useState, type MouseEvent } from 'react'
import { ChevronRight, DisclosureChevron, FileDiff, GitBranch, GitCommitHorizontal } from '../src/renderer/src/components/ui/icon'
import { patchRows } from '../src/renderer/src/git-change-card'
import { GitDiff } from '../src/renderer/src/git-review'
import { details, history, installationPatch, patches, workspacePatches, worktree } from './delegated-work-data'

const localChanges = Array.from(workspacePatches, ([path, text]) => {
  const { added, removed } = patchRows(text)
  return { path, text, added, removed }
})
const deliveryFiles = localChanges.filter(({ path }) => patches.has(path))
const unconfirmedFiles = localChanges.filter(({ path }) => !patches.has(path))
const latestCommit = history.commits[0]

export function DelegatedGitDetails() {
  const [diff, setDiff] = useState<{ title: string; text: string }>()
  const panel = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const overview = useRef<HTMLDivElement>(null)

  function openDiff(event: MouseEvent<HTMLButtonElement>, title: string, text: string) {
    opener.current = event.currentTarget
    setDiff({ title, text })
    requestAnimationFrame(() => panel.current?.querySelector<HTMLButtonElement>('.git-diff-heading button')?.focus())
  }

  function fileGroup(id: string, title: string, files: typeof localChanges) {
    if (!files.length) return null
    return <section className="delegated-git-file-group" aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      <ul className="delegated-git-list">{files.map(({ path, text, added, removed }) => {
        const separator = path.lastIndexOf('/')
        return <li key={path}><button type="button" className="delegated-git-row delegated-git-file" aria-label={`Ver diff: ${path}`} aria-description={`${added} líneas añadidas, ${removed} eliminadas`} onClick={event => openDiff(event, path, text)}>
          <FileDiff size={16} />
          <span><strong>{path.slice(separator + 1)}</strong>{separator >= 0 && <small>{path.slice(0, separator + 1)}</small>}</span>
          <span className="delegated-git-stat" aria-hidden="true"><span className="git-added">+{added}</span>{removed > 0 && <span className="git-removed">−{removed}</span>}</span>
          <ChevronRight size={14} />
        </button></li>
      })}</ul>
    </section>
  }

  return <div className="delegated-git" ref={panel}>
    <div className="git-workbench-content delegated-git-overview" ref={overview} hidden={!!diff}>
      <header className="delegated-git-heading">
        <div><h2>Cambios locales</h2><p>{localChanges.length} archivos sin registrar en un commit</p></div>
        <span className="delegated-git-badge">Solo lectura</span>
      </header>
      <div className="delegated-git-changes">
        {fileGroup('git-delivery-files', 'Entrega de navegación móvil', deliveryFiles)}
        {fileGroup('git-unconfirmed-files', 'Origen sin confirmar', unconfirmedFiles)}
      </div>
      {latestCommit && <section className="delegated-git-section">
        <h3>Último commit</h3>
        <button type="button" className="delegated-git-row delegated-git-commit" onClick={event => openDiff(event, `Commit ${latestCommit.shortHash} · ${latestCommit.subject}`, installationPatch)}>
          <GitCommitHorizontal size={16} />
          <span><strong>{latestCommit.subject}</strong><small>{latestCommit.author} · <code>{latestCommit.shortHash}</code></small></span>
          <ChevronRight size={14} />
        </button>
      </section>}
      <details className="delegated-git-metadata">
        <summary><GitBranch size={16} /><span><strong>Datos del repositorio</strong><small>{worktree.branch}</small></span><DisclosureChevron /></summary>
        <dl>
          <div><dt>Worktree</dt><dd><code>{worktree.path}</code></dd></div>
          <div><dt>Remoto</dt><dd><code>{details.remotes.join(', ')}</code></dd></div>
          <div><dt>Rama de seguimiento</dt><dd>{details.upstream ?? 'Sin configurar'}</dd></div>
        </dl>
      </details>
    </div>
    {diff && <GitDiff revisionTitle={diff.title} diff={{ text: diff.text, truncated: false }} diffError="" setRevision={() => {
      setDiff(undefined)
      requestAnimationFrame(() => {
        const button = opener.current
        button?.focus({ preventScroll: true })
        if (button && overview.current) {
          const row = button.getBoundingClientRect()
          const viewport = overview.current.getBoundingClientRect()
          if (row.top < viewport.top || row.bottom > viewport.bottom) button.scrollIntoView({ block: 'nearest' })
        }
      })
    }} />}
  </div>
}
