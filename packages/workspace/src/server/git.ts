import { lstat, readFile, realpath, stat } from 'node:fs/promises'
import { basename, isAbsolute, join, resolve, relative, sep } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { workspaceFile } from './workspace-files.js'
import { runProcess } from '../shared/child-process/run-process.js'
import type { GitHistory, GitOverview, Project, Worktree } from '../shared/contracts.js'

async function git(path: string, args: string[]) {
  const result = await runProcess('git', ['-c', 'core.quotepath=false', ...args], path)
  if (result.code !== 0)
    throw new Error(result.stderr.trim() || 'Git could not complete the operation.')
  return result
}
export async function inspectProject(input: string): Promise<Project> {
  const path = await realpath(input)
  if (!(await stat(path)).isDirectory()) throw new Error('Select a folder.')
  const repository = await runProcess('git', ['rev-parse', '--show-toplevel'], path)
  const root = repository.code === 0 ? await realpath(repository.stdout.trim()) : path
  return {
    id: randomUUID(),
    name: basename(root) || root,
    path: root,
    kind: repository.code === 0 ? 'git' : 'folder',
    createdAt: new Date().toISOString(),
  }
}
export async function listWorktrees(project: Project): Promise<Worktree[]> {
  if (project.kind === 'folder')
    return [{ path: project.path, branch: 'Folder', main: true, locked: false }]
  const output = (await git(project.path, ['worktree', 'list', '--porcelain'])).stdout
  return output
    .trim()
    .split('\n\n')
    .filter(Boolean)
    .map((block, index) => {
      const lines = block.split('\n')
      const rawPath = lines.find((line) => line.startsWith('worktree '))?.slice(9) ?? ''
      let path = rawPath
      if (rawPath.startsWith('"')) {
        try {
          const decoded: unknown = JSON.parse(rawPath)
          if (typeof decoded === 'string') path = decoded
        } catch {
          throw new Error('Git returned a path that could not be parsed.')
        }
      }
      return {
        path,
        branch:
          lines
            .find((line) => line.startsWith('branch '))
            ?.slice(7)
            .replace(/^refs\/heads\//, '') || 'Detached HEAD',
        main: index === 0,
        locked: lines.some((line) => line.startsWith('locked')),
      }
    })
}
export async function verifyWorkspace(project: Project, path: string) {
  const canonical = await realpath(path)
  if (!(await stat(canonical)).isDirectory()) throw new Error('Select a folder.')
  if (!(await listWorktrees(project)).some((tree) => {
    const child = relative(tree.path, canonical)
    return child === '' || (!isAbsolute(child) && child !== '..' && !child.startsWith(`..${sep}`))
  }))
    throw new Error('The workspace no longer belongs to this project.')
  return canonical
}
export function defaultWorktreePath(project: Project, directory: string) {
  if (project.kind !== 'git') throw new Error('This folder is not a Git repository.')
  return resolve(directory, project.id, randomUUID())
}
export async function createWorktree(project: Project, branch: string, directory: string, destination?: string) {
  if (project.kind !== 'git') throw new Error('This folder is not a Git repository.')
  await git(project.path, ['check-ref-format', '--branch', branch])
  if (branch.startsWith('-')) throw new Error('Invalid branch name.')
  const input = destination ?? defaultWorktreePath(project, directory)
  const expanded = /^~[\\/]/.test(input) ? join(homedir(), input.slice(2)) : input
  if (!isAbsolute(expanded) || expanded.includes('\0'))
    throw new Error('Use an absolute path for the new worktree folder.')
  const path = resolve(expanded)
  const existing = await lstat(path).catch((error) => {
    if (error.code === 'ENOENT') return undefined
    throw error
  })
  if (existing) throw new Error('The destination already exists. Choose a new folder for the worktree.')
  await git(project.path, ['worktree', 'add', '-b', branch, path, 'HEAD'])
  return realpath(path)
}
export async function removeWorktree(project: Project, path: string) {
  const canonical = await realpath(path)
  const tree = (await listWorktrees(project)).find((item) => item.path === canonical)
  if (!tree || tree.main || tree.path === project.path)
    throw new Error('The main workspace cannot be deleted.')
  const actions: string[] = []
  try {
    // Only recover our known preparation locks, never arbitrary user locks.
    if (tree.locked) {
      const lockPath = (await git(tree.path, ['rev-parse', '--git-path', 'locked'])).stdout.trim()
      const reason = (await readFile(resolve(tree.path, lockPath), 'utf8')).trim()
      const match = /^orca-create-preparation:v1:([1-9]\d*):\1-[a-f0-9-]+$/.exec(reason)
      if (!match) throw new Error(`Unrecognized worktree lock: ${reason}`)
      const pid = Number(match[1])
      if (!Number.isSafeInteger(pid) || pid > 2147483647) throw new Error('Invalid lock owner PID.')
      let alive = true
      try { process.kill(pid, 0) } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ESRCH') alive = false
      }
      if (alive) throw new Error(`Preparation process ${pid} is active or its status cannot be verified.`)
      // Recheck the lock immediately before unlocking; never force removal.
      if ((await readFile(resolve(tree.path, lockPath), 'utf8')).trim() !== reason)
        throw new Error('The worktree lock changed during diagnosis.')
      await git(project.path, ['worktree', 'unlock', '--', tree.path])
      actions.push(`Unlocked stale preparation lock owned by exited process ${pid}.`)
    }
    await git(project.path, ['worktree', 'remove', '--', tree.path])
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : String(error)}\nRecovery: ${actions.join(' ') || 'No automatic changes made.'} Local files and branch were not forcibly deleted.`)
  }
}
export async function history(path: string, skip = 0): Promise<GitHistory> {
  const [branch, status, head] = await Promise.all([
    runProcess('git', ['symbolic-ref', '--quiet', '--short', 'HEAD'], path),
    git(path, ['status', '--porcelain=v1', '--untracked-files=all', '-z']),
    runProcess('git', ['rev-parse', '--verify', 'HEAD'], path),
  ])
  const commits =
    head.code === 0
      ? (
          await git(path, [
            'log',
            '--max-count=51',
            `--skip=${skip}`,
            '--topo-order',
            '--branches', '--remotes', '--tags',
            '--format=%H%x00%h%x00%an%x00%aI%x00%s%x00%P%x00%D%x00',
            'HEAD',
            '--',
          ])
        ).stdout
          .split('\0\n')
          .filter(Boolean)
          .map((record) => {
            const [hash, shortHash, author, date, subject, parents, refs] = record.split('\0')
            return { hash, shortHash, author, date, subject, parents: parents ? parents.split(' ') : [], refs }
          })
      : []
  const records = status.stdout.split('\0').filter(Boolean)
  const changes = []
  for (let i = 0; i < records.length; i++) {
    const entry = records[i]
    changes.push({ status: entry.slice(0, 2), path: entry.slice(3) })
    if (/R|C/.test(entry.slice(0, 2))) i++
  }
  return {
    branch: branch.stdout.trim() || 'Detached HEAD',
    commits: commits.slice(0, 50),
    changes,
    hasMore: commits.length > 50,
  }
}
/** Read-only, scoped summary for the delegated-work inspector; no history walk. */
export async function overview(path: string): Promise<GitOverview> {
  const [branch, status, prefixResult, remote, tracking, head, ...numstats] = await Promise.all([
    runProcess('git', ['symbolic-ref', '--quiet', '--short', 'HEAD'], path),
    git(path, ['--no-optional-locks', 'status', '--porcelain=v1', '--no-renames', '--untracked-files=all', '-z', '--', '.']),
    git(path, ['rev-parse', '--show-prefix']),
    git(path, ['remote']),
    runProcess('git', ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'], path),
    runProcess('git', ['rev-parse', '--verify', 'HEAD'], path),
    ...[[], ['--cached']].map(flags => git(path, ['diff', ...flags, '--relative', '--no-ext-diff', '--no-textconv', '--numstat', '--no-renames', '-z', '--', '.'])),
  ])
  if (status.truncated) throw new Error('This worktree has too many changes for the compact view. Open Git tools for details.')
  const prefix = prefixResult.stdout.replace(/\n$/, '')
  const totals = new Map<string, { added: number; removed: number } | null>()
  if (!numstats.some(result => result.truncated)) for (const result of numstats) {
    for (const record of result.stdout.split('\0')) {
      const match = /^(\d+|-)\t(\d+|-)\t([\s\S]+)$/.exec(record)
      if (!match) continue
      const [, added, removed, file] = match
      const current = totals.get(file)
      if (added === '-' || removed === '-' || current === null) totals.set(file, null)
      else totals.set(file, { added: (current?.added ?? 0) + Number(added), removed: (current?.removed ?? 0) + Number(removed) })
    }
  }
  const byPath = new Map<string, GitOverview['changes'][number]>()
  for (const entry of status.stdout.split('\0').filter(Boolean)) {
    const name = entry.slice(3)
    if (!name.startsWith(prefix)) continue
    const file = name.slice(prefix.length)
    const state = entry.slice(0, 2)
    const previous = byPath.get(file)
    // A staged deletion can also appear as an untracked file at the same path.
    const stagedDeletion = (previous?.status === 'D ' && state === '??') || (previous?.status === '??' && state === 'D ')
    byPath.set(file, { status: stagedDeletion ? 'D?' : state, path: file, lines: /U|AA|DD/.test(state) ? undefined : totals.get(file) ?? undefined })
  }
  const [hash, shortHash, author, date, subject] = head.code === 0
    ? (await git(path, ['log', '-1', '--format=%H%x00%h%x00%an%x00%aI%x00%s%x00', head.stdout.trim(), '--'])).stdout.split('\0')
    : []
  return {
    branch: branch.code === 0 ? branch.stdout.trim() : null,
    upstream: tracking.code === 0 ? tracking.stdout.trim() : null,
    remotes: remote.stdout.trim().split('\n').filter(Boolean),
    latestCommit: hash ? { hash, shortHash, author, date, subject } : null,
    changes: [...byPath.values()],
  }
}

// Count tracked text changes without transferring patches to the closed inspector.
export async function changeTotals(path: string) {
  const parts = await Promise.all([[], ['--cached']].map(flags => git(path,
    ['diff', ...flags, '--no-ext-diff', '--no-textconv', '--numstat', '--no-renames', '-z', '--', '.'])))
  let added = 0, removed = 0
  for (const part of parts) {
    if (part.truncated) throw new Error('Change summary exceeds preview limit.')
    for (const entry of part.stdout.split('\0')) {
      const match = /^(\d+)\t(\d+)\t/.exec(entry)
      if (match) { added += Number(match[1]); removed += Number(match[2]) }
    }
  }
  return { added, removed }
}
export async function diff(path: string, revision: string, filePath?: string, fullContext = false) {
  if (filePath !== undefined) {
    if (revision !== 'working' && revision !== 'staged')
      throw new Error('File previews require working or staged changes.')
    if (!filePath || filePath.length > 4000) throw new Error('Select an individual file.')
    const file = await workspaceFile(path, filePath, true)
    const info = await lstat(file).catch((error) => {
      if (error.code === 'ENOENT') return undefined
      throw error
    })
    if (info && !info.isFile()) throw new Error('Select an individual regular file.')
    const tracked = await git(path, ['--literal-pathspecs', 'ls-files', '-z', '--', filePath])
    if (tracked.stdout.split('\0').filter(Boolean).some(entry => entry !== filePath))
      throw new Error('Select an exact file path.')
    if (revision === 'working' && !tracked.stdout && info) {
      const untracked = await git(path, ['--literal-pathspecs', 'ls-files', '--others', '--exclude-standard', '-z', '--', filePath])
      if (!untracked.stdout.split('\0').includes(filePath)) throw new Error('File is ignored or unavailable.')
      if (info.size > 2_000_000) throw new Error('File exceeds the 2 MB preview limit.')
      const text = await readFile(file, 'utf8')
      if (text.includes('\0')) return { stdout: 'Binary file — text preview unavailable.', truncated: false }
      // Read-only preview: never use intent-to-add, which would mutate the index.
      const lines = text ? text.split('\n') : []
      if (text.endsWith('\n')) lines.pop()
      const stdout = `--- /dev/null\n+++ ${JSON.stringify(filePath)}\n`
        + (lines.length ? `@@ -0,0 +1,${lines.length} @@\n` : 'New empty file\n')
        + lines.map(line => `+${line}\n`).join('')
        + (text && !text.endsWith('\n') ? '\\ No newline at end of file\n' : '')
      return { stdout: stdout.slice(0, 2_000_000), truncated: stdout.length > 2_000_000 }
    }
    return git(path, ['--literal-pathspecs', 'diff', ...(revision === 'staged' ? ['--cached'] : []),
      ...(fullContext ? ['--unified=2147483647'] : []), '--no-ext-diff', '--no-textconv', '--no-color', '--', filePath])
  }
  if (revision === 'working')
    return git(path, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--', '.'])
  if (revision === 'staged')
    return git(path, [
      'diff',
      '--cached',
      '--no-ext-diff',
      '--no-textconv',
      '--no-color',
      '--',
      '.',
    ])
  if (!/^[a-f0-9]{40,64}$/.test(revision)) throw new Error('Invalid commit.')
  return git(path, [
    'show',
    '--format=fuller',
    '--no-ext-diff',
    '--no-textconv',
    '--no-color',
    revision,
    '--',
  ])
}
