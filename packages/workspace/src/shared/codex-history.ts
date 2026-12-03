export interface CodexThread {
  id: string
  title: string
  cwd: string
  updatedAt: number
  workspace?: { projectId: string; branch?: string; path: string }
}

export interface CodexThreadPage {
  threads: CodexThread[]
  nextCursor: string | null
}

export interface CodexMessage {
  role: 'user' | 'assistant'
  text: string
  truncated: boolean
}

export interface CodexTranscriptPage {
  messages: CodexMessage[]
  nextCursor: string | null
}
