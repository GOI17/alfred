'use strict'

function privateOrigin(value) {
  const url = new URL(value)
  if (url.origin !== value || url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port)
    throw new Error('Workspace did not return a private loopback origin.')
  return url.origin
}

function allowedNavigation(value, origin) {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' && url.origin === origin && !url.username && !url.password
  } catch { return false }
}

module.exports = { privateOrigin, allowedNavigation }
