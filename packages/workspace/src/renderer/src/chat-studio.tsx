import { useEffect, useRef, useState, type Dispatch, type SetStateAction, type ComponentProps } from 'react'
import { ChatPanel } from './chat-panel'
import { ChatDeck } from './chat-deck'
import { StudioInspector } from './studio-inspector'

export function ChatStudio({ chatOptions, pinnedIds, workspaceName, onOpenGit, floatingIds, setFloatingIds, onActiveChatChange, ...props }: ComponentProps<typeof ChatPanel> & {
  chatOptions: ComponentProps<typeof ChatDeck>['conversations']; pinnedIds: ReadonlySet<string>
  workspaceName?: string; onOpenGit?: (id: string) => void; onActiveChatChange?: (id: string) => void; floatingIds?: string[]; setFloatingIds?: Dispatch<SetStateAction<string[]>>
}) {
  const primary = props.conversation
  return <ChatDeck onActiveChatChange={onActiveChatChange} floatingIds={floatingIds} setFloatingIds={setFloatingIds} key={primary.id} conversation={primary} conversations={chatOptions} pinnedIds={pinnedIds}
    render={(conversation) => <StudioContent {...props} conversation={conversation} agent={props.state.agents[conversation.id]}
      workspaceName={conversation.workspaceGroupId === primary.workspaceGroupId ? workspaceName : undefined}
      onOpenGit={onOpenGit && !conversation.workspaceGroupId && props.state.projects.some(project => project.id === conversation.projectId && project.kind === 'git') ? () => onOpenGit(conversation.id) : undefined} />} />
}

const compactViewport = '(max-width: 1024px)'

function StudioContent({ workspaceName, onOpenGit, ...props }: ComponentProps<typeof ChatPanel> & { workspaceName?: string; onOpenGit?: () => void }) {
  const [desktopOpen, setDesktopOpen] = useState(true)
  const [compactOpen, setCompactOpen] = useState(false)
  const [compact, setCompact] = useState(() => window.matchMedia(compactViewport).matches)
  useEffect(() => {
    const media = window.matchMedia(compactViewport)
    const sync = () => {
      setCompact(media.matches)
      setCompactOpen(false)
    }
    media.addEventListener('change', sync)
    sync()
    return () => media.removeEventListener('change', sync)
  }, [])
  const open = compact ? compactOpen : desktopOpen
  const setOpen = compact ? setCompactOpen : setDesktopOpen
  const chat = useRef<HTMLDivElement>(null)
  const { conversation, agent } = props
  const project = conversation.workspaceGroupId ? undefined : props.state.projects.find(item => item.id === conversation.projectId)
  return <div className="chat-studio" data-inspector-open={open}>
    <div className="studio-chat" ref={chat}>
      <ChatPanel {...props} />
    </div>
    <StudioInspector workspaceName={workspaceName} onOpenGit={onOpenGit} conversation={conversation} agent={agent} project={project} open={open} onToggle={() => setOpen(value => !value)} onAttach={() => chat.current?.querySelector<HTMLInputElement>('input[type="file"]')?.click()} />
  </div>
}
