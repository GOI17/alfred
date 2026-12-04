export type Document = { id: string; name: string; text: string; revision: number }
export type Proposal = { documentId: string; revision: number; name: string; before: string; after: string; status: 'pending' | 'applied' | 'rejected' }
export type Message = { id: string; role: 'user' | 'assistant'; text: string; proposal?: Proposal; shared?: string; createdAt?: string }
export type Chat = { id: string; title: string; createdAt: string; history: Message[] }
export type Project = { id: string; name: string; documents: Document[]; history: Message[]; chats?: Chat[]; createdAt?: string }
export const DEFAULT_MODEL = 'gpt-4.1-mini'

// Read the original IndexedDB format in place, including pending approvals.
export function upgradeWorkspace(workspace: Workspace) {
  for (const project of workspace.projects) {
    project.createdAt ??= '1970-01-01T00:00:00.000Z'
    if (!project.chats) {
      project.chats = project.history.length ? [{ id: project.id, title: project.name, createdAt: project.createdAt, history: project.history }] : []
      project.history = []
    }
    const used = new Set<string>()
    for (const file of project.documents) {
      const name = file.name
      let n = 1
      while (used.has(file.name)) file.name = `${name} (${++n})`
      used.add(file.name)
    }
  }
  return workspace
}
export type Workspace = { projects: Project[]; model: string }
export const MAX_FILE_BYTES = 64 * 1024
export const MAX_MESSAGE = 4000
export const emptyWorkspace = (): Workspace => ({ projects: [], model: DEFAULT_MODEL })
export const size = (value: string) => new TextEncoder().encode(value).length

export function safeName(name: string) {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '_').trim().slice(0, 120).replace(/[. ]+$/, '') || 'documento.txt'
}

export function checkText(text: string) {
  if (text.includes('\0') || size(text) > MAX_FILE_BYTES) throw new Error('Solo texto UTF-8 de hasta 64 KiB.')
  return text
}

export function addDocument(project: Project, name: string, text: string) {
  if (project.documents.length >= 50) throw new Error('Límite: 50 archivos por proyecto.')
  const document = { id: crypto.randomUUID(), name: safeName(name), text: checkText(text), revision: 0 }
  const original = document.name
  let n = 1
  while (project.documents.some(file => file.name === document.name)) document.name = `${original} (${++n})`
  project.documents.push(document)
  return document
}

export function saveDocument(project: Project, id: string, revision: number, text: string) {
  const document = project.documents.find(item => item.id === id)
  if (!document || document.revision !== revision) throw new Error('El archivo cambió. Vuelve a abrirlo antes de guardar o aplicar el cambio.')
  document.text = checkText(text)
  document.revision += 1
}

export function resolveProposal(project: Project, messageId: string, apply: boolean, history = project.history) {
  const proposal = history.find(item => item.id === messageId)?.proposal
  if (!proposal || proposal.status !== 'pending') throw new Error('La propuesta ya no está pendiente.')
  if (apply) saveDocument(project, proposal.documentId, proposal.revision, proposal.after)
  proposal.status = apply ? 'applied' : 'rejected'
}

export function parseReply(data: unknown, document?: Document): { text: string; proposal?: Proposal } {
  const envelope = data as { choices?: { finish_reason?: string; message?: { content?: string } }[] }
  const choice = envelope?.choices?.[0]
  if (choice?.finish_reason !== 'stop' || typeof choice.message?.content !== 'string' || choice.message.content.length > 420_000)
    throw new Error('El proveedor devolvió una respuesta incompleta o no compatible.')
  let result: { answer?: unknown; replacement?: unknown } | null
  try { result = JSON.parse(choice.message.content) } catch { throw new Error('El proveedor no devolvió una respuesta válida.') }
  if (!result || typeof result.answer !== 'string' || !result.answer.trim() || result.answer.length > 16_000 ||
      !(result.replacement === null || typeof result.replacement === 'string')) throw new Error('El proveedor no devolvió una respuesta válida.')
  if (!document || result.replacement === null || result.replacement === document.text) return { text: result.answer }
  return { text: result.answer, proposal: { documentId: document.id, revision: document.revision, name: document.name, before: document.text, after: checkText(result.replacement), status: 'pending' } }
}
