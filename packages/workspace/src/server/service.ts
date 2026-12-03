import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { homedir } from 'node:os'
import { realpath, readdir, stat } from 'node:fs/promises'
import { panes, workspaceBrowserUrl, type BrowserDockState, type Conversation, type Layout, type PublicState } from '../shared/contracts.js'
import { Store } from './store.js'
import { StreamProjection } from './stream-projection.js'
import type { SessionPort } from './session-port.js'
import { createLegacySessionAdapter, type SessionAdapter, type SessionAdapterFactory } from './session-adapter.js'
import { Vault, loadSecret } from './vault.js'
import { browserUrl, Browsers } from './browsers.js'
import { Terminals } from './terminals.js'
import { ChatgptOAuth } from './chatgpt-oauth.js'
import * as git from './git.js'
import type { LanguageModel } from 'ai'

export class WorkspaceService {
  readonly events = new EventEmitter()
  readonly terminals = new Terminals()
  readonly browsers = new Browsers()
  private browserDocks = new Map<string, { tabs: { id: string; label?: string; url?: string }[]; openTabId?: string }>()
  readonly chat: SessionPort
  readonly adapter: SessionAdapter
  readonly chatgpt: ChatgptOAuth
  private mutations: Promise<unknown> = Promise.resolve()
  private worktreeVersion = 0
  private streamProjection = new StreamProjection()
  private constructor(
    readonly store: Store,
    readonly vault: Vault,
    model: LanguageModel | undefined,
    adapterFactory: SessionAdapterFactory,
  ) {
    this.events.setMaxListeners(100)
    this.chatgpt = new ChatgptOAuth(store, vault, () => this.changed())
    this.adapter = adapterFactory({ store, vault, changed: () => this.changed(), model, chatgptModel: () => this.chatgpt.model() })
    this.chat = this.adapter.session
    if (this.adapter.legacyBindings) this.adapter.legacyBindings.openBrowser = (id, url) => this.openBrowserTab(id, url).id
  }
  static async open(directory: string, model?: LanguageModel, adapterFactory: SessionAdapterFactory = createLegacySessionAdapter) {
    const store = await new Store(directory).open()
    return new WorkspaceService(store, new Vault(await loadSecret(directory, 'vault.key')), model, adapterFactory)
  }
  changed() {
    this.events.emit('change')
  }
  state(): PublicState { return structuredClone(this.streamState()) }
  // Internal immutable projection retains unchanged entities across commits.
  // Mutable adapter values are copied separately.
  streamState(): PublicState {
    const data = this.store.publicProjection()
    const partials = this.chat.partials()
    const wire = <T>(value: T): T => JSON.parse(JSON.stringify(value))
    return {
      worktreeVersion: this.worktreeVersion,
      browserDocks: Object.fromEntries([...this.browserDocks].map(([id, dock]): [string, BrowserDockState] => [id, {
        tabs: dock.tabs.map(({ id, label }) => label ? { id, label } : { id }),
        ...(dock.openTabId ? { openTabId: dock.openTabId } : {}),
      }])),
      projects: data.projects,
      conversations: this.streamProjection.conversations(data.conversations, partials),
      providers: data.providers,
      agents: wire(this.chat.states()),
      chatgpt: wire(this.chatgpt.state()),
    }
  }
  project(id: string) {
    const project = this.store.project(id)
    if (!project) throw new Error('Project not found.')
    return project
  }
  conversation(id: string) {
    const item = this.store.conversation(id)
    if (!item) throw new Error('Conversation not found.')
    return item
  }
  workspaceMembers(conversation: Conversation) {
    return (conversation.workspaceProjectIds ?? [conversation.projectId]).flatMap(id => {
      const project = this.store.project(id)
      return project ? [project] : []
    })
  }
  async workspace(conversation: Conversation) {
    if (conversation.workspaceGroupId && !this.workspaceMembers(conversation).some(project => project.id === conversation.projectId))
      throw new Error('No working directory in the workspace. Add an open project to continue.')
    return git.verifyWorkspace(this.project(conversation.projectId), conversation.workspacePath)
  }
  private resetToolPanes(layout: Layout): Layout {
    return layout.type === 'split'
      ? { ...layout, children: [this.resetToolPanes(layout.children[0]), this.resetToolPanes(layout.children[1])] }
      : layout.kind === 'chat' ? layout : { ...layout, id: randomUUID() }
  }
  private moveWorkspaceAnchor(chat: Conversation, project?: { id: string; path: string }) {
    if (project) {
      chat.projectId = project.id
      chat.workspacePath = project.path
    }
    chat.layout = this.resetToolPanes(chat.layout)
  }
  mutate<T>(change: () => Promise<T>) {
    const operation = this.mutations.then(change)
    this.mutations = operation.catch(() => {})
    return operation.finally(() => this.changed())
  }
  async addProject(path: string) {
    return this.mutate(async () => {
      const project = await git.inspectProject(path)
      await this.store.update((db) => {
        if (db.projects.some((item) => item.path === project.path))
          throw new Error('This folder has already been added.')
        db.projects.push(project)
      })
      return project
    })
  }
  private async createConversation(projectId: string, workspacePath: string, workspaceGroupId?: string, workspaceProjectIds?: string[]) {
    const path = await git.verifyWorkspace(this.project(projectId), workspacePath)
    const conversation: Conversation = {
      id: randomUUID(),
      projectId,
      workspacePath: path,
      ...(workspaceGroupId ? { workspaceGroupId } : {}),
      ...(workspaceProjectIds ? { workspaceProjectIds } : {}),
      title: 'New conversation',
      createdAt: new Date().toISOString(),
      layout: { type: 'pane', id: randomUUID(), kind: 'chat' },
      messages: [],
    }
    if (workspaceGroupId && workspaceProjectIds)
      await this.updateWorkspaceProjects(workspaceGroupId, workspaceProjectIds, false, conversation)
    else await this.store.update((db) => { db.conversations.push(conversation) })
    return conversation
  }
  addConversation(projectId: string, workspacePath: string, workspaceGroupId?: string) {
    return this.mutate(() => this.createConversation(projectId, workspacePath, workspaceGroupId))
  }
  addWorkspaceConversation(groupId: string, projectIds: string[], workingDirectory?: { projectId: string; path: string }) {
    return this.mutate(async () => {
      const members = [...new Set(projectIds)].map((id) => this.project(id))
      // Keep one working directory for tools that require a cwd. It is not
      // the scope of the conversation's file tools.
      const anchor = workingDirectory ? members.find((item) => item.id === workingDirectory.projectId) : members[0]
      if (!anchor) throw new Error('The working directory must belong to a workspace project.')
      return this.createConversation(anchor.id, workingDirectory?.path || anchor.path, groupId, members.map(project => project.id))
    })
  }
  setWorkspaceProjects(groupId: string, projectIds: string[], legacyOnly = false) {
    return this.mutate(() => this.updateWorkspaceProjects(groupId, [...new Set(projectIds)].map((id) => this.project(id).id), legacyOnly))
  }
  private async updateWorkspaceProjects(groupId: string, members: string[], legacyOnly: boolean, newChat?: Conversation) {
    const chats = this.store.get().conversations.filter(chat => chat.workspaceGroupId === groupId && (!legacyOnly || chat.workspaceProjectIds === undefined))
    const moved = new Set(chats.filter(chat => !members.includes(chat.projectId) && (members.length || chat.workspaceProjectIds?.length !== 0)).map(chat => chat.id))
    for (const chat of chats) if (moved.has(chat.id)) await this.dispose(chat)
    const affected = new Set(chats.map(chat => chat.id))
    const next = members[0] ? this.project(members[0]) : undefined
    await this.store.update(db => {
      for (const chat of db.conversations) if (affected.has(chat.id)) {
        chat.workspaceProjectIds = members
        if (moved.has(chat.id)) this.moveWorkspaceAnchor(chat, next)
      }
      if (newChat) db.conversations.push(newChat)
    })
  }
  async directorySuggestions(id: string, input: string) {
    const conversation = this.conversation(id)
    let query = input
    if (query.startsWith('"') || query.startsWith("'")) {
      const quote = query[0]
      query = query.slice(1)
      if (query.endsWith(quote)) query = query.slice(0, -1)
    }
    if (query.includes('\0')) throw new Error('Invalid folder path.')
    if (query === '~') query = '~/'
    const separator = process.platform === 'win32' ? /[\\/]/ : /\//
    const split = Math.max(...Array.from(query, (char, index) => separator.test(char) ? index : -1), -1)
    const prefix = query.slice(0, split + 1)
    const partial = query.slice(split + 1).toLowerCase()
    const expanded = /^~[\\/]/.test(prefix) ? join(homedir(), prefix.slice(2)) : prefix
    const directory = resolve(conversation.workspacePath, expanded || '.')
    const entries = await readdir(directory, { withFileTypes: true })
    const files: string[] = []
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.name.toLowerCase().startsWith(partial)) continue
      if (entry.name.startsWith('.') && !partial.startsWith('.')) continue
      if (!entry.isDirectory()) {
        if (!entry.isSymbolicLink()) continue
        try { if (!(await stat(join(directory, entry.name))).isDirectory()) continue } catch { continue }
      }
      files.push(prefix + entry.name + '/')
      if (files.length > 100) break
    }
    return { files: files.slice(0, 100), truncated: files.length > 100 }
  }
  async changeDirectory(id: string, input: string) {
    return this.mutate(async () => {
      const before = this.conversation(id)
      if (this.chat.isRunning(id) || before.queue?.length)
        throw new Error('Stop the agent and clear queued messages before changing folders.')
      let target = input.trim()
      if ((target.startsWith('"') && target.endsWith('"')) || (target.startsWith("'") && target.endsWith("'")))
        target = target.slice(1, -1)
      if (!target || target.includes('\0')) throw new Error('Usage: /cd <folder>')
      const expanded = target === '~' ? homedir() : /^~[\\/]/.test(target) ? join(homedir(), target.slice(2)) : target
      const path = await realpath(resolve(before.workspacePath, expanded))
      const inspected = await git.inspectProject(path)
      const project = this.store.get().projects.find((item) => item.path === inspected.path) || inspected
      if (before.workspaceGroupId && !this.workspaceMembers(before).some(member => member.id === project.id))
        throw new Error('The working directory must belong to a workspace project.')
      await git.verifyWorkspace(project, path)
      // Validate everything before closing tools or persisting the new workspace.
      if (this.chat.isRunning(id) || this.conversation(id).queue?.length)
        throw new Error('Stop the agent and clear queued messages before changing folders.')
      await this.dispose(before)
      await this.store.update((db) => {
        const current = db.conversations.find((item) => item.id === id)!
        if (!db.projects.some((item) => item.id === project.id)) db.projects.push(project)
        current.projectId = project.id
        current.workspacePath = path
        current.layout = this.resetToolPanes(current.layout)
        current.messages.push({ id: randomUUID(), role: 'assistant', text: `Working directory: ${path}`, createdAt: new Date().toISOString(), notes: [] })
      })
    })
  }
  openBrowserTab(id: string, input?: string) {
    this.conversation(id)
    const url = input === undefined ? undefined : browserUrl(input)
    if (url) workspaceBrowserUrl.parse(url)
    const dock = this.browserDocks.get(id) ?? { tabs: [] }
    if (dock.tabs.length >= 8) throw new Error('Close a browser tab before opening another one.')
    const tab = { id: randomUUID(), label: url && new URL(url).host, url }
    dock.tabs.push(tab)
    dock.openTabId = tab.id
    this.browserDocks.set(id, dock)
    this.changed()
    return { id: tab.id }
  }
  browserTab(id: string, tabId: string) {
    return this.browserDocks.get(id)?.tabs.find(tab => tab.id === tabId)
  }
  async closeBrowserTab(id: string, tabId: string) {
    const dock = this.browserDocks.get(id)
    if (!dock || !this.browserTab(id, tabId)) throw new Error('Browser tab not found.')
    dock.tabs = dock.tabs.filter(tab => tab.id !== tabId)
    if (dock.openTabId === tabId) delete dock.openTabId
    if (!dock.tabs.length) this.browserDocks.delete(id)
    this.changed()
    await this.browsers.remove(tabId)
  }
  private async dispose(conversation: Conversation) {
    await this.chat.stop(conversation.id)
    const dock = this.browserDocks.get(conversation.id)
    this.browserDocks.delete(conversation.id)
    await Promise.all(dock?.tabs.map(tab => this.browsers.remove(tab.id)) ?? [])
    for (const pane of panes(conversation.layout)) {
      this.terminals.remove(pane.id)
      await this.browsers.remove(pane.id)
    }
  }
  async removeConversation(id: string) {
    return this.mutate(async () => {
      await this.dispose(this.conversation(id))
      await this.store.update((db) => {
        db.conversations = db.conversations.filter((item) => item.id !== id)
      })
    })
  }
  async removeProject(id: string) {
    return this.mutate(async () => {
      this.project(id)
      for (const item of this.store.get().conversations.filter((item) => item.projectId === id))
        await this.dispose(item)
      await this.store.update((db) => {
        db.projects = db.projects.filter((item) => item.id !== id)
        db.conversations = db.conversations.filter(item => item.projectId !== id || item.workspaceGroupId)
        for (const chat of db.conversations) if (chat.workspaceGroupId) {
          if (chat.workspaceProjectIds || chat.projectId === id)
            chat.workspaceProjectIds = (chat.workspaceProjectIds ?? [chat.projectId]).filter(member => member !== id)
          if (chat.projectId === id) {
            const next = db.projects.find(project => chat.workspaceProjectIds?.includes(project.id))
            this.moveWorkspaceAnchor(chat, next)
          }
        }
      })
    })
  }
  async removeTree(projectId: string, path: string) {
    return this.mutate(async () => {
      const canonical = await realpath(path)
      const conversations = this.store
        .get()
        .conversations.filter(
          (item) => {
            const child = relative(canonical, item.workspacePath)
            return item.projectId === projectId && (child === '' || (!isAbsolute(child) && child !== '..' && !child.startsWith(`..${sep}`)))
          },
        )
      if (conversations.some((item) => this.chat.isRunning(item.id)))
        throw new Error('Stop agents in this worktree before deleting it.')
      await git.removeWorktree(this.project(projectId), path)
      for (const item of conversations) await this.dispose(item)
      await this.store.update((db) => {
        const affected = new Set(conversations.map(chat => chat.id))
        db.conversations = db.conversations.filter(chat => chat.workspaceGroupId || !affected.has(chat.id))
        for (const chat of db.conversations) if (affected.has(chat.id))
          this.moveWorkspaceAnchor(chat, this.project(projectId))
      })
      this.worktreeVersion++
    })
  }
  async createTree(projectId: string, branch: string, path?: string) {
    return this.mutate(async () => {
      const created = await git.createWorktree(
        this.project(projectId),
        branch,
        this.worktreeDirectory(),
        path,
      )
      this.worktreeVersion++
      return { path: created }
    })
  }
  async setLayout(id: string, layout: Layout) {
    return this.mutate(async () => {
      const leaves = panes(layout)
      if (
        leaves.length > 8 ||
        new Set(leaves.map((pane) => pane.id)).size !== leaves.length ||
        leaves.filter((pane) => pane.kind === 'chat').length !== 1
      )
        throw new Error('Use one chat and a maximum of eight panels.')
      const before = this.conversation(id)
      const occupied = this.store
        .get()
        .conversations.filter((item) => item.id !== id)
        .flatMap((item) => panes(item.layout))
        .map((pane) => pane.id)
      if (leaves.some((pane) => occupied.includes(pane.id)))
        throw new Error('The panel belongs to another conversation.')
      for (const old of panes(before.layout))
        if (!leaves.some((pane) => pane.id === old.id && pane.kind === old.kind)) {
          this.terminals.remove(old.id)
          await this.browsers.remove(old.id)
        }
      await this.store.update((db) => {
        const current = db.conversations.find((item) => item.id === id)
        if (current) current.layout = layout
      })
    })
  }
  worktreeDirectory() {
    return join(this.store.directory, 'worktrees')
  }
  async close() {
    this.chatgpt.close()
    await this.chat.close()
    this.terminals.close()
    await this.browsers.close()
    await this.store.flush()
  }
}
