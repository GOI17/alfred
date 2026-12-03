import { requestMessageNavigation } from '../src/renderer/src/search-message-navigation'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { StudioInspector } from '../src/renderer/src/studio-inspector'
import { ChatPanel } from '../src/renderer/src/chat-panel'
import { UIPreferences } from '../src/renderer/src/ui-preferences'
import type { AgentState, Conversation, PublicState } from '../src/shared/contracts'
import '../src/renderer/src/assets/main.css'
import '../src/renderer/src/assets/workspace-chrome.css'
import '../src/renderer/src/assets/chat-polish.css'
import '../src/renderer/src/assets/chat-accessibility.css'

const conversation: Conversation = {
  id: 'fixture', projectId: 'project', workspacePath: '/fixture', title: 'Test', createdAt: '',
  layout: { type: 'pane', id: 'pane', kind: 'chat' },
  messages: [{ id: 'partial', role: 'assistant', text: 'Resultado parcial conservado', notes: [], createdAt: '', consumedTokens: 240_000, contextUsage: { provider: 'openai', model: 'fixture', inputTokens: 48_000, outputTokens: 2_000, limit: 500_000, measuredAt: '2026-01-01T00:00:00Z', capacitySource: 'runtime' } }],
}
const recoveryFixture = new URLSearchParams(location.search).get('recovery')
const state: PublicState = { worktreeVersion: 0, projects: [], conversations: [conversation], providers: [{ id: 'openai', model: 'fixture' }], agents: {}, chatgpt: { accounts: [] } }
if (new URLSearchParams(location.search).has('provider-catalogs')) {
  state.providers[0].catalogRevision = 'fixture-openai'
  state.providers.push({ id: 'anthropic', model: 'claude-fixture', catalogRevision: 'fixture-connection' })
}
function Fixture() {
  const [messages, setMessages] = useState(conversation.messages)
  const [agent, setAgent] = useState<AgentState>(recoveryFixture === 'blocked'
    ? { status: 'error', recovery: { reason: 'unknown-tool-outcome', attemptId: 'partial' } } : { status: 'idle' })
  if (new URLSearchParams(location.search).has('inspector')) return <StudioInspector open conversation={{ ...conversation, messages: [{
    id: 'sources', role: 'user', text: '', createdAt: '', notes: ['Una nota extensa: ' + 'ActividadSinEspacios'.repeat(6)],
    attachments: Array.from({ length: 4 }, (_, index) => ({ name: `${index}-${'NombreLargo'.repeat(10)}.txt`, mediaType: 'text/plain', data: btoa(`Fuente ${index}`) })),
  }] }} onToggle={() => {}} onAttach={() => {}} />
  return <main style={{ height: '100dvh', display: 'flex', flexDirection: 'column' }}>
    <nav aria-label="Simulación">{(['idle', 'running', 'waiting', 'error'] as const).map(status => <button key={status} onClick={() => setAgent({ status, detail: status === 'error' ? 'Fallo simulado' : undefined })}>{status}</button>)}</nav>
    <button onClick={() => requestMessageNavigation(conversation.id, "stream-0")}>Buscar primer mensaje</button><nav aria-label="Streaming"><button onClick={() => setMessages(Array.from({ length: 8 }, (_, index) => ({ id: `stream-${index}`, role: 'assistant' as const, text: `Mensaje ${index}\n\n` + 'Contenido de lectura. '.repeat(100), notes: [], createdAt: '' })))}>Cargar historial</button><button onClick={() => setMessages(current => current.map((message, index) => index === current.length - 1 ? { ...message, text: message.text + '\n\nFragmento nuevo. '.repeat(40) } : message))}>Fragmento</button></nav>
    <button onClick={() => setMessages([{ id: 'attachments', role: 'user', text: 'Adjuntos de prueba', notes: [], createdAt: '', attachments: [
      { name: 'imagen.gif', mediaType: 'image/gif', data: 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' },
      { name: 'nota.html', mediaType: 'text/plain', data: btoa('<strong>Alfred</strong>') },
      { name: 'dañada.png', mediaType: 'image/png', data: btoa('invalid image') },
    ] }])}>Cargar adjuntos</button>
    <div style={{ flex: 1, minHeight: 0, display: 'flex', overflow: 'hidden' }}><ChatPanel conversation={{ ...conversation, messages, queuePaused: !!recoveryFixture }} state={state} agent={agent} settings={() => {}} /></div>
  </main>
}
createRoot(document.getElementById('root')!).render(<UIPreferences><Fixture /></UIPreferences>)
