'use strict'
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { spawn } = createRequire(join(process.argv[2], 'package.json'))('node-pty')
const windows = process.platform === 'win32'
const marker = 'alfred-desktop-packaged-pty-ok'
const terminal = spawn(windows ? 'cmd.exe' : '/bin/sh', windows ? ['/d', '/c', `echo ${marker}`] : ['-c', `printf ${marker}`], { cwd: tmpdir(), cols: 80, rows: 24, env: process.env })
let output = ''
const timer = setTimeout(() => { terminal.kill(); throw new Error('Native PTY timed out.') }, 10_000)
terminal.onData(chunk => { output += chunk })
terminal.onExit(({ exitCode }) => {
  clearTimeout(timer)
  assert.equal(exitCode, 0)
  assert.ok(output.includes(marker), 'Native PTY must emit the expected output.')
  console.log(`Packaged PTY: pass (${process.platform}-${process.arch})`)
})
