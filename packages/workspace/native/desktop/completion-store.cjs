'use strict'

const { randomUUID } = require('node:crypto')
const { readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const valid = entry => Array.isArray(entry) && entry.length === 2 &&
  entry.every(id => typeof id === 'string' && uuid.test(id))

function openCompletionStore(directory) {
  const file = join(directory, 'desktop-seen-completions.json')
  let seen = new Map()
  try {
    const entries = JSON.parse(readFileSync(file, 'utf8'))
    if (Array.isArray(entries)) seen = new Map(entries.filter(valid))
  } catch { /* Missing or unreadable preferences must not prevent startup. */ }
  return {
    read: () => Array.from(seen),
    mark(entries) {
      if (!Array.isArray(entries) || entries.length > 512 || !entries.every(valid)) return false
      if (entries.every(([chat, reply]) => seen.get(chat) === reply)) return true
      const next = new Map(seen)
      for (const [chat, reply] of entries) next.set(chat, reply)
      const tmp = `${file}.${randomUUID()}.tmp`
      // Acknowledge only after replacing the file, even if the app quits immediately.
      try {
        writeFileSync(tmp, JSON.stringify(Array.from(next)), { flag: 'wx', mode: 0o600 })
        renameSync(tmp, file)
        seen = next
        return true
      } catch {
        try { rmSync(tmp, { force: true }) } catch { /* best effort */ }
        return false
      }
    },
  }
}

module.exports = { openCompletionStore }
