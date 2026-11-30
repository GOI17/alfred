import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, mkdir, copyFile, writeFile, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

test('daemon survives launcher exit, starts once, stops and restarts', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'awd-'))
  const pkg = join(root, 'pkg')
  const data = join(root, 'data')
  await mkdir(join(pkg, 'scripts'), { recursive: true })
  await mkdir(join(pkg, 'dist/server/server'), { recursive: true })
  await copyFile(new URL('../scripts/cli.mjs', import.meta.url), join(pkg, 'scripts/cli.mjs'))
  await writeFile(join(pkg, 'package.json'), JSON.stringify({ type: 'module' }))
  await writeFile(join(pkg, 'dist/server/server/index.js'), `
    import { appendFile } from 'node:fs/promises';
    export function validateWorkspaceOptions() {}
    export async function startWorkspace({env}) {
      await appendFile(env.ALFRED_WORKSPACE_DATA_DIR + '/starts', process.pid + '\\n');
      const timer = setInterval(() => {}, 1000);
      return { address: 'http://127.0.0.1:4310', stop: async () => clearInterval(timer) };
    }
  `)
  const cli = join(pkg, 'scripts/cli.mjs')
  function run(...args) {
    return spawnSync(process.execPath, [cli, ...args, '--data-dir', data], {
      encoding: 'utf8', timeout: 10000,
    })
  }
  t.after(async () => {
    const stopped = run('stop')
    // Do not erase the control endpoint if cleanup failed.
    if (stopped.status === 0) await rm(root, { recursive: true, force: true })
  })
  const started = run('start')
  assert.equal(started.status, 0, started.stderr)
  assert.match(started.stdout, /daemon started/)
  assert.equal((await readFile(join(data, 'starts'), 'utf8')).trim().split('\n').length, 1)
  const duplicate = run('start')
  assert.equal(duplicate.status, 0, duplicate.stderr)
  assert.match(duplicate.stdout, /already running/)
  const restarted = run('restart')
  assert.equal(restarted.status, 0, restarted.stderr)
  assert.equal((await readFile(join(data, 'starts'), 'utf8')).trim().split('\n').length, 2)
  const stopped = run('stop')
  assert.equal(stopped.status, 0, stopped.stderr)
  assert.match(stopped.stdout, /daemon stopped/)
  const again = run('stop')
  assert.equal(again.status, 0, again.stderr)
  assert.match(again.stdout, /not running/)
})

test('open copies before launching; token copy rotates without launching or printing the code', {
  skip: !['darwin', 'linux'].includes(process.platform),
}, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'awd-'))
  const pkg = join(root, 'pkg'), data = join(root, 'data'), bin = join(root, 'bin')
  const cli = join(pkg, 'scripts/cli.mjs')
  await mkdir(join(pkg, 'scripts'), { recursive: true })
  await mkdir(join(pkg, 'dist/server/server'), { recursive: true })
  await mkdir(bin)
  await copyFile(new URL('../scripts/cli.mjs', import.meta.url), cli)
  await writeFile(join(pkg, 'package.json'), '{"type":"module"}')
  await writeFile(join(pkg, 'dist/server/server/index.js'), `
    import { randomBytes } from 'node:crypto';
    export function validateWorkspaceOptions() {}
    export async function startWorkspace() {
      const localOrigin = 'http://localhost:4310';
      const publicOrigin = 'https://workspace.example';
      return { localOrigin, publicOrigin, alternateOrigins: ['http://127.0.0.1:4310'],
        address: localOrigin, stop: async () => {},
        issueConnectionCode: () => 'alfred-' + randomBytes(32).toString('base64url') };
    }
  `)
  await writeFile(join(bin, process.platform === 'darwin' ? 'pbcopy' : 'wl-copy'),
    '#!/bin/sh\n/bin/cat > "$CLIP"\n', { mode: 0o700 })
  await writeFile(join(bin, process.platform === 'darwin' ? 'open' : 'xdg-open'),
    '#!/bin/sh\n[ -s "$CLIP" ] || exit 1\nif [ "$1" = -a ]; then [ -x "$2" ] || exit 1; exec "$2"; fi\nprintf "%s\\n" "$*" >> "$OPENED"\n', { mode: 0o700 })
  const clip = join(root, 'clipboard'), opened = join(root, 'opened')
  const launch = (env, ...args) => spawnSync(process.execPath, [cli, ...args, '--data-dir', data], {
    env: { PATH: bin, CLIP: clip, OPENED: opened, WAYLAND_DISPLAY: 'fixture', ...env },
    encoding: 'utf8', timeout: 10000,
  })
  const run = (...args) => launch({}, ...args)
  t.after(async () => { if (run('stop').status === 0) await rm(root, { recursive: true, force: true }) })
  const missing = run('token', 'copy')
  assert.equal(missing.status, 1)
  assert.match(missing.stderr, /not running/)
  const first = run()
  assert.equal(first.status, 0, first.stderr)
  assert.match(first.stdout, /daemon started/)
  const firstCode = await readFile(clip, 'utf8')
  assert.match(firstCode, /^alfred-workspace:http:\/\/localhost:4310\|alfred-[\w-]{43}$/)
  assert.equal(await readFile(opened, 'utf8'), 'http://localhost:4310\n')
  const second = run()
  assert.equal(second.status, 0, second.stderr)
  assert.doesNotMatch(second.stdout, /daemon started/)
  const secondCode = await readFile(clip, 'utf8')
  assert.notEqual(secondCode, firstCode)
  const third = run('token', 'copy', '--public')
  assert.equal(third.status, 0, third.stderr)
  const thirdCode = await readFile(clip, 'utf8')
  assert.match(thirdCode, /^alfred-workspace:https:\/\/workspace\.example\|alfred-[\w-]{43}$/)
  assert.equal(await readFile(opened, 'utf8'), 'http://localhost:4310\n'.repeat(2))
  for (const code of [firstCode, secondCode, thirdCode]) {
    const output = [first, second, third].map(({ stdout, stderr }) => stdout + stderr).join('')
    assert.ok(!(output + await readFile(join(data, 'workspace.log'), 'utf8')).includes(code.split('|')[1]))
  }

  const app = join(bin, 'Installed Workspace')
  await writeFile(app, '#!/bin/sh\nprintf "webapp\\n" >> "$OPENED"\n', { mode: 0o700 })
  const appEnv = { ALFRED_WORKSPACE_WEBAPP: app, ALFRED_WORKSPACE_WEBAPP_ORIGIN: 'http://localhost:4310' }
  const installed = launch(appEnv)
  assert.equal(installed.status, 0, installed.stderr)
  const runningApp = 'http://localhost:4310\n'.repeat(2) + 'webapp\n'
  for (let i = 0; i < 100 && !((await readFile(opened, 'utf8')).includes('webapp')); i++) await delay(10)
  assert.equal(await readFile(opened, 'utf8'), runningApp)
  const otherOrigin = launch(appEnv, '--public')
  assert.equal(otherOrigin.status, 0, otherOrigin.stderr)
  const fallback = launch({ ...appEnv, ALFRED_WORKSPACE_WEBAPP: join(bin, 'missing') })
  assert.equal(fallback.status, 0, fallback.stderr)
  assert.match(fallback.stderr, /opening the browser/)
  assert.equal(await readFile(opened, 'utf8'), runningApp + 'https://workspace.example\nhttp://localhost:4310\n')
  const alternate = run('token', 'copy', '--origin', 'http://127.0.0.1:4310')
  assert.equal(alternate.status, 0, alternate.stderr)
  assert.match(await readFile(clip, 'utf8'), /^alfred-workspace:http:\/\/127\.0\.0\.1:4310\|alfred-/)
  const unlisted = run('token', 'copy', '--origin', 'https://unlisted.example')
  assert.equal(unlisted.status, 1)
  assert.match(unlisted.stderr, /no configured URL/)

})
