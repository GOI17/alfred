import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

function load(workspace = '', access = '') {
  return spawnSync(process.execPath, ['--input-type=module', '-e',
    'import config from "./capacitor.config.ts"; console.log(JSON.stringify(config))'], {
    cwd: new URL('../', import.meta.url), encoding: 'utf8',
    env: { ...process.env, ALFRED_MOBILE_WORKSPACE_ORIGIN: workspace, ALFRED_MOBILE_ACCESS_ORIGIN: access },
  })
}

test('connected configuration provides exact HTTPS origins without configuring a Capacitor remote server', () => {
  const workspace = 'https://alfred.example.org', access = 'https://team.cloudflareaccess.com'
  const result = load(workspace, access)
  assert.equal(result.status, 0, result.stderr)
  const config = JSON.parse(result.stdout)
  assert.equal(config.workspaceOrigin, workspace)
  assert.equal(config.workspaceAccessOrigin, access)
  assert.equal(config.server, undefined)
  assert.equal(config.android.allowMixedContent, false)
})

test('without a workspace origin the local variant is unchanged', () => {
  const result = load()
  assert.equal(result.status, 0, result.stderr)
  const config = JSON.parse(result.stdout)
  assert.equal(config.workspaceOrigin, undefined)
  assert.equal(config.workspaceAccessOrigin, undefined)
})

test('rejects insecure or ambiguous URLs and unrelated Access redirect origins', () => {
  for (const [workspace, access] of [
    ['http://alfred.example.org', ''], ['https://alfred.example.org/?code=abc', ''],
    ['https://user@alfred.example.org', ''],
    ['https://alfred.example.org', 'https://team.cloudflareaccess.com.example.org'],
    ['', 'https://team.cloudflareaccess.com'],
  ]) assert.notEqual(load(workspace, access).status, 0, `${workspace} ${access}`)
})
