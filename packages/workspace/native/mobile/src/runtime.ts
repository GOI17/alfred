import { diffLines } from 'diff'
import type { LocalWorkspaceRuntime } from '../../../src/renderer/src/api'
import type { AgentState, Conversation, PublicState } from '../../../src/shared/contracts'
import type { Attachment } from '../../../src/shared/attachments'
import { addDocument, checkText, DEFAULT_MODEL, MAX_MESSAGE, resolveProposal, saveDocument, type Chat, type Project, type Workspace } from './model'
import { exportFile, getKey, removeKey, requestReply, saveKey } from './platform'
import { transact } from './store'

const listeners = new Set<() => void>()
const running = new Set<string>()
const version = 0
const now = () => new Date().toISOString()
const pathFor = (id: string) => `/local/${id}`
const pending = (chat: Chat) => chat.history.find(item => item.proposal?.status === 'pending')
const findProject = (data: Workspace, id: string) => {
  const project = data.projects.find(item => item.id === id)
  if (!project) throw new Error('Project unavailable / Proyecto no disponible.')
  return project
}
function findChat(data: Workspace, id: string) {
  for (const project of data.projects) {
    const chat = project.chats?.find(item => item.id === id)
    if (chat) return { chat, project }
  }
  throw new Error('Conversation unavailable / Conversación no disponible.')
}
function notify() { listeners.forEach(refresh => refresh()) }
async function change(apply: (data: Workspace) => void) { await transact(apply); notify() }
const publicProject = (project: Project): PublicState['projects'][number] => ({ id: project.id, name: project.name, path: pathFor(project.id), kind: 'folder', createdAt: project.createdAt! })
function publicChat(project: Project, chat: Chat): Conversation {
  return {
    id: chat.id, projectId: project.id, title: chat.title, workspacePath: pathFor(project.id), createdAt: chat.createdAt,
    layout: { type: 'pane', id: chat.id, kind: 'chat' }, lastProvider: chat.history.length ? 'openai' : undefined,
    messages: chat.history.map(({ id, role, text, shared, createdAt, proposal }) => ({
      id, role, text, createdAt: createdAt ?? chat.createdAt,
      notes: [...(shared ? [shared] : []), ...(proposal?.status === 'applied' ? ['Change applied / Cambio aplicado.'] : proposal?.status === 'rejected' ? ['Proposal rejected / Propuesta descartada.'] : [])],
    })),
  }
}
function formatDiff(before: string, after: string) {
  const changes = diffLines(before, after, { maxEditLength: 1200 })
  return changes?.map(part => part.value.replace(/^(?=.)/gm, part.added ? '+ ' : part.removed ? '- ' : '  ')).join('')
    ?? `−\n${before}\n+\n${after}`
}
async function state(): Promise<PublicState> {
  const key = await getKey().catch(() => undefined)
  const data = await transact()
  const agents: PublicState['agents'] = {}
  const conversations: Conversation[] = []
  for (const project of data.projects) for (const chat of project.chats ?? []) {
    conversations.push(publicChat(project, chat))
    const message = pending(chat)
    const proposal = message?.proposal
    const file = project.documents.find(item => item.id === proposal?.documentId)
    const agent: AgentState = { status: running.has(chat.id) ? 'running' : proposal ? 'waiting' : 'idle' }
    if (proposal && message) agent.approval = { id: message.id, path: file?.name ?? proposal.name, content: proposal.after, diff: formatDiff(proposal.before, proposal.after), stale: !file || file.revision !== proposal.revision }
    agents[chat.id] = agent
  }
  return { worktreeVersion: version, projects: data.projects.map(publicProject), conversations, providers: key ? [{ id: 'openai', model: data.model, catalogRevision: data.model }] : [], agents, chatgpt: { accounts: [] } }
}
const unavailable = () => new Error('Not available on this device / No disponible en este dispositivo.')
const sensitive = (name: string) => /^(?:\.env(?:$|[. ])|.*\.(?:pem|key|p12|pfx)(?: \(\d+\))?$)/i.test(name)
const modelName = (value: unknown) => {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9._:-]{1,100}$/.test(value.trim())) throw new Error('Invalid model ID / ID del modelo no válido.')
  return value.trim()
}
type Payload = { name?: string; text?: string; path?: string; projectId?: string; model?: string; apiKey?: string; revision?: number; approvalId?: string; accepted?: boolean; provider?: string; attachments?: Attachment[]; localAttachment?: { path: string; revision: number } }
async function send(id: string, body: Payload) {
  if (!navigator.onLine) throw new Error('Chat needs internet / El chat requiere internet.')
  if (running.has(id)) throw new Error('A response is in progress / Hay una respuesta en curso.')
  running.add(id); notify()
  try {
    const data = await transact()
    const { project, chat } = findChat(data, id)
    if (pending(chat)) throw new Error('Review the pending change first / Revisa primero el cambio pendiente.')
    const prompt = body.text?.trim() ?? ''
    if (!prompt || prompt.length > MAX_MESSAGE || body.provider !== 'openai') throw new Error('Send a message of up to 4000 characters / Envía un mensaje de hasta 4000 caracteres.')
    const attachments = body.attachments ?? []
    if (attachments.length + Number(!!body.localAttachment) > 1) throw new Error('Attach one UTF-8 file / Adjunta un archivo UTF-8.')
    const local = body.localAttachment
    const document = local && project.documents.find(item => item.name === local.path && item.revision === local.revision)
    if (local && !document) throw new Error('File changed. Attach it again / El archivo cambió. Vuelve a adjuntarlo.')
    if (document && sensitive(document.name)) throw new Error('Do not attach secret files / No adjuntes archivos con secretos.')
    const attachment = attachments[0]
    if (attachment && (attachment.mediaType !== 'text/plain' || sensitive(attachment.name))) throw new Error('Attach a UTF-8 file without credentials / Adjunta un archivo UTF-8 sin credenciales.')
    const copy = attachment && { id: '', name: attachment.name, revision: 0, text: checkText(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Uint8Array.from(atob(attachment.data), char => char.charCodeAt(0)))) }
    const key = await getKey()
    if (!key) throw new Error('Connect OpenAI in Settings / Conecta OpenAI en Ajustes.')
    const result = await requestReply(key, data.model, chat.history, prompt, document || copy)
    await change(current => {
      const { chat: target } = findChat(current, id)
      target.history.push({ id: crypto.randomUUID(), role: 'user', text: prompt, shared: (document || copy)?.name, createdAt: now() },
        { id: crypto.randomUUID(), role: 'assistant', text: result.text, proposal: document ? result.proposal : undefined, createdAt: now() })
      if (target.history.length === 2) target.title = prompt.slice(0, 70)
    })
    return {}
  } finally { running.delete(id); notify() }
}

export const mobileRuntime: LocalWorkspaceRuntime = {
  defaultModel: DEFAULT_MODEL,
  subscribe(refresh) { listeners.add(refresh); return () => { listeners.delete(refresh) } },
  async request(path, input, method, signal) {
    signal?.throwIfAborted()
    const url = new URL(path, 'https://local.invalid')
    if (url.origin !== 'https://local.invalid') throw unavailable()
    const body = (input ?? {}) as Payload
    const endpoint = `${method} ${url.pathname}`
    if (endpoint === 'GET /state') return state()
    if (endpoint === 'POST /projects') {
      const name = body.name?.trim()
      if (!name || name.length > 80) throw new Error('Enter a project name / Introduce el nombre del proyecto.')
      const project: Project = { id: crypto.randomUUID(), name, createdAt: now(), chats: [], history: [], documents: [] }
      await change(data => {
        if (data.projects.length >= 30) throw new Error('Limit: 30 projects / Límite: 30 proyectos.')
        data.projects.push(project)
      })
      return publicProject(project)
    }
    if (endpoint === 'POST /conversations') {
      const chat: Chat = { id: crypto.randomUUID(), title: 'New conversation', createdAt: now(), history: [] }
      let result: Conversation | undefined
      await change(data => {
        const project = findProject(data, body.projectId ?? '')
        project.chats!.push(chat)
        result = publicChat(project, chat)
      })
      return result
    }
    if (endpoint === 'PUT /providers/openai' || endpoint === 'PUT /providers/openai/model') {
      const model = modelName(body.model)
      if (endpoint === 'PUT /providers/openai') await saveKey(body.apiKey ?? '')
      await change(data => { data.model = model }); return {}
    }
    if (endpoint === 'GET /providers/openai/models') {
      const { model } = await transact()
      return [{ id: model, name: model }]
    }
    if (endpoint === 'DELETE /providers/openai') { await removeKey(); notify(); return {} }
    if (endpoint === 'POST /reasoning-haptics') return {}
    const projectMatch = /^\/projects\/([\w-]+)(\/worktrees)?$/.exec(url.pathname)
    if (projectMatch) {
      const [, id, worktrees] = projectMatch
      if (worktrees && method === 'GET') { findProject(await transact(), id); return [{ path: pathFor(id), branch: '', main: true, locked: false }] }
      if (!worktrees && method === 'DELETE') { await change(data => { data.projects = data.projects.filter(item => item.id !== id) }); return {} }
    }
    const match = /^\/conversations\/([\w-]+)(\/.*)?$/.exec(url.pathname)
    if (!match) throw unavailable()
    const [, id, action = ''] = match
    if (method === 'POST' && action === '/messages') return send(id, body)
    if (method === 'DELETE' && !action) {
      await change(data => { const { project } = findChat(data, id); project.chats = project.chats!.filter(item => item.id !== id) })
      return {}
    }
    if (method === 'POST' && action === '/approval') {
      if (typeof body.accepted !== 'boolean') throw unavailable()
      await change(data => {
        const { chat, project } = findChat(data, id)
        if (!body.approvalId || pending(chat)?.id !== body.approvalId) throw unavailable()
        resolveProposal(project, body.approvalId, body.accepted!, chat.history)
      })
      return {}
    }
    const { project } = findChat(await transact(), id)
    signal?.throwIfAborted()
    const filePath = url.searchParams.get('path') ?? ''
    const file = project.documents.find(item => item.name === filePath)
    if (method === 'GET' && action === '/viewer/tree') return { entries: project.documents.map(item => ({ path: item.name, name: item.name, directory: false })), truncated: false }
    if (method === 'GET' && action === '/files') {
      const query = url.searchParams.get('query')?.toLocaleLowerCase() ?? ''
      return { files: project.documents.filter(item => item.name.toLocaleLowerCase().includes(query)).map(item => item.name), truncated: false }
    }
    if (action === '/viewer/content' && method === 'GET' && file) return { content: file.text, revision: file.revision }
    if (action === '/viewer/export' && method === 'POST' && file) { await exportFile(file); return {} }
    if (action === '/viewer/import' && method === 'POST' && typeof body.text === 'string' && body.name) {
      let name = ''
      await change(data => { name = addDocument(findChat(data, id).project, body.name!, body.text!).name })
      return { path: name }
    }
    if (action === '/viewer/content' && method === 'PUT' && file && typeof body.revision === 'number' && typeof body.text === 'string') {
      await change(data => saveDocument(findChat(data, id).project, file.id, body.revision!, body.text!))
      return { revision: body.revision + 1 }
    }
    throw unavailable()
  },
}
