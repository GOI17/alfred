'use strict'

const { contextBridge, ipcRenderer } = require('electron')

if (process.isMainFrame) contextBridge.exposeInMainWorld('alfredDesktopCompletions', {
  read: () => ipcRenderer.sendSync('workspace-completions:read'),
  mark: entries => ipcRenderer.sendSync('workspace-completions:mark', entries),
})
