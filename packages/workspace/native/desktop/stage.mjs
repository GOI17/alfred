import { chmod, cp, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { spawnSync } from 'node:child_process'

const { values } = parseArgs({ options: { dependencies: { type: 'string' }, pty: { type: 'string' }, 'node-license': { type: 'string' } } })
if (!values.dependencies || !values['node-license'] || (process.platform === 'linux' && !values.pty))
  throw new Error('Usage: node stage.mjs --dependencies <production node_modules> --node-license <LICENSE> [--pty <Linux pty.node>]')
const working = import.meta.dirname
const source = resolve(working, '../..')
const stage = join(working, 'stage')
await mkdir(stage, { recursive: true })
const tmp = await mkdtemp(join(stage, 'pending-'))
const destination = join(stage, 'runtime')
const node = join(tmp, process.platform === 'win32' ? 'node.exe' : 'node')
const workspace = join(tmp, 'workspace')
try {
  await mkdir(workspace)
  await cp(process.execPath, node, { preserveTimestamps: true })
  await cp(values['node-license'], join(tmp, 'NODE-LICENSE'))
  await cp(join(working, 'runtime.mjs'), join(tmp, 'runtime.mjs'))
  await cp(join(source, 'dist'), join(workspace, 'dist'), { recursive: true })
  await cp(join(source, 'scripts'), join(workspace, 'scripts'), { recursive: true, filter: path => !path.endsWith('.test.mjs') })
  await cp(values.dependencies, join(workspace, 'node_modules'), { recursive: true, verbatimSymlinks: true, filter: path => !path.endsWith('/.bin') && !path.endsWith('\\.bin') })
  await writeFile(join(workspace, 'package.json'), JSON.stringify({ name: '@alfred-labs/workspace', type: 'module' }))
  if (process.platform === 'linux') {
    const build = join(workspace, 'node_modules', 'node-pty', 'build', 'Release')
    await mkdir(build, { recursive: true })
    await cp(values.pty, join(build, 'pty.node'))
  }
  if (process.platform !== 'win32') await chmod(node, 0o755)
  for (const args of [[join(workspace, 'scripts', 'prepare-pty.mjs')], [join(working, 'verify-pty.cjs'), workspace]]) {
    const result = spawnSync(node, args, { stdio: 'inherit' })
    if (result.status !== 0) throw new Error('Packaged Node / PTY verification failed.')
  }
  // Only the known local build output is replaced. A failed staging leaves it intact.
  await rm(destination, { recursive: true, force: true })
  await rename(tmp, destination)
} finally { await rm(tmp, { recursive: true, force: true }) }
