const assert = require('node:assert/strict')
const test = require('node:test')
const { allowedNavigation, privateOrigin } = require('../local-origin.cjs')

test('Only the exact launch origin is accepted by the desktop window', () => {
  const origin = privateOrigin('http://127.0.0.1:49152')
  assert.ok(allowedNavigation(origin + '/projects?tab=1', origin))
  for (const candidate of [
    'https://127.0.0.1:49152', 'http://127.0.0.1:49153', 'http://localhost:49152',
    'http://127.0.0.1:49152.invalid/', 'http://user:pass@127.0.0.1:49152/',
    'file:///tmp/test', 'blob:' + origin + '/123', 'about:blank',
  ]) assert.equal(allowedNavigation(candidate, origin), false, candidate)
  for (const candidate of ['http://127.0.0.1', 'http://localhost:49152', origin + '/api', origin + '#code'])
    assert.throws(() => privateOrigin(candidate))
})
