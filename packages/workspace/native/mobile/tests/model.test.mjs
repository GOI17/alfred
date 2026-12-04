import assert from 'node:assert/strict'
import test from 'node:test'
import { addDocument, checkText, parseReply, resolveProposal, saveDocument, upgradeWorkspace } from '../src/model.ts'

const makeProject = () => ({ id: 'project', name: 'Demo', documents: [], history: [] })
const reply = (answer, replacement, finish_reason = 'stop') => ({ choices: [{ finish_reason, message: { content: JSON.stringify({ answer, replacement }) } }] })

test('approval modifies the exact revision once; rejection never writes', () => {
  const project = makeProject()
  const doc = addDocument(project, '../note.txt', 'original')
  assert.equal(doc.name, '.._note.txt')
  const change = () => parseReply(reply('Una sugerencia', 'new'), doc)
  project.history.push({ id: 'rejected', ...change() }, { id: 'approved', ...change() })
  assert.equal(doc.text, 'original')
  resolveProposal(project, 'rejected', false)
  assert.equal(doc.text, 'original')
  resolveProposal(project, 'approved', true)
  assert.equal(doc.text, 'new')
  assert.equal(doc.revision, 1)
  assert.throws(() => resolveProposal(project, 'approved', true), /no está pendiente/)
})

test('a stale response cannot overwrite a later manual edit', () => {
  const project = makeProject()
  const doc = addDocument(project, 'note.txt', 'before')
  project.history.push({ id: 'stale', ...parseReply(reply('Sugerencia', 'proposed'), doc) })
  saveDocument(project, doc.id, doc.revision, 'manual')
  assert.throws(() => resolveProposal(project, 'stale', true), /archivo cambió/)
  assert.equal(doc.text, 'manual')
  assert.equal(project.history[0].proposal.status, 'pending')
})

test('provider cannot write without an attachment or use incomplete/invalid text', () => {
  const project = makeProject()
  const doc = addDocument(project, 'note.txt', 'before')
  assert.deepEqual(parseReply(reply('Hola', 'replace')), { text: 'Hola' })
  assert.deepEqual(parseReply(reply('Hola', 'before'), doc), { text: 'Hola' })
  assert.throws(() => parseReply(reply('Hola', 'new', 'length'), doc), /incompleta/)
  assert.throws(() => parseReply(reply('Hola', 3), doc), /no devolvió/)
  assert.throws(() => checkText('a\0b'), /Solo texto/)
  assert.throws(() => checkText('é'.repeat(32769)), /64 KiB/)
})


test('the original mobile database opens without losing files, conversations or decisions', () => {
  const project = makeProject()
  const file = addDocument(project, 'note.txt', 'before')
  project.history.push({ id: 'pending', role: 'assistant', ...parseReply(reply('Sugerencia', 'after'), file) })
  const workspace = { model: 'gpt-4.1-mini', projects: [project] }
  upgradeWorkspace(workspace)
  const chat = project.chats[0]
  assert.equal(chat.id, project.id)
  assert.equal(chat.history[0].proposal.status, 'pending')
  assert.equal(file.text, 'before')
  assert.deepEqual(upgradeWorkspace(workspace).projects[0].chats, [chat])
  resolveProposal(project, 'pending', true, chat.history)
  assert.equal(file.text, 'after')
})
