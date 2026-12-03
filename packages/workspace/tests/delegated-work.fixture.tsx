import { createRoot } from 'react-dom/client'
import { App } from '../src/renderer/src/app'
import { UIPreferences } from '../src/renderer/src/ui-preferences'
import { DelegatedWorkPreview } from './delegated-work-panel'
import { conversationId, projectId } from './delegated-work-data'
import '../src/renderer/src/assets/main.css'
import '../src/renderer/src/assets/panel-content.css'
import '../src/renderer/src/assets/chat-polish.css'
import '../src/renderer/src/assets/chat-accessibility.css'

// This entry point runs only on the standalone mock server, not in the product build.
localStorage.setItem('alfred.language', 'es')
localStorage.setItem('alfred.project', projectId)
localStorage.setItem('alfred.conversation', conversationId)
localStorage.setItem('alfred.notifications.prompted', 'true')
const root = document.getElementById('root')
if (!root) throw new Error('Missing preview container')
createRoot(root).render(<UIPreferences>
  <App gitPreview={{ conversationId, label: 'Trabajo delegado', render: props => <DelegatedWorkPreview {...props} startInGit={new URLSearchParams(location.search).get('vista') === 'git'} /> }} />
</UIPreferences>)
