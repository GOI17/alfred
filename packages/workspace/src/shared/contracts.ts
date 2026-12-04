import { z } from 'zod'
import { reasoningEffortSchema, modelServiceTierSchema, type ModelOptions } from './reasoning-effort.js'
import { usageRecordSchema } from './usage-metrics.js'
import { attachmentsSchema } from './attachments.js'
import { harnessProjectionSchema } from './subagents.js'
import { harnessSelectionSchema } from './harnesses.js'

import { apiProviderId, providerId } from './providers.js'
export { apiProviderId, providerId } from './providers.js'
export type { ApiProviderId, ProviderId } from './providers.js'
import type { ProviderId } from './providers.js'
export const permissionModeSchema = z.enum(['read-only', 'approval', 'full-access'])
export type PermissionMode = z.infer<typeof permissionModeSchema>
export const paneSchema = z.object({
  type: z.literal('pane'),
  id: z.string().uuid(),
  kind: z.enum(['chat', 'terminal', 'browser', 'git']),
})
export type Pane = z.infer<typeof paneSchema>
export type Layout =
  | Pane
  | { type: 'split'; id: string; direction: 'row' | 'column'; ratio: number; children: [Layout, Layout] }
export const layoutSchema: z.ZodType<Layout> = z.lazy(() =>
  z.union([
    paneSchema,
    z.object({
      type: z.literal('split'), id: z.string().uuid(), direction: z.enum(['row', 'column']),
      ratio: z.number().min(0.15).max(0.85), children: z.tuple([layoutSchema, layoutSchema]),
    }),
  ]),
)
export function panes(layout: Layout): Pane[] {
  return layout.type === 'pane' ? [layout] : layout.children.flatMap(panes)
}
export const projectSchema = z.object({
  id: z.string().uuid(), name: z.string(), path: z.string(),
  kind: z.enum(['git', 'folder']), createdAt: z.string(),
})
export type Project = z.infer<typeof projectSchema>
export { modelContextLimit } from './context-capacity.js'
export const contextUsageSchema = z.object({
  provider: providerId, model: z.string(),
  inputTokens: z.number().int().nonnegative(), outputTokens: z.number().int().nonnegative().optional(),
  limit: z.number().int().positive().optional(), measuredAt: z.string(),
  capacitySource: z.enum(['runtime', 'provider', 'catalog']).optional(),
  capacityReference: z.string().min(1).optional(),
  compactionThresholdTokens: z.number().int().positive().optional(),
  compactionThresholdSource: z.literal('runtime').optional(),
  reserveTokens: z.number().int().nonnegative().optional(),
})
export const deliveryReportSchema = z.object({
  title: z.string().trim().min(1).max(120),
  summary: z.string().trim().min(1).max(4000),
  verification: z.string().trim().max(2000),
  pending: z.string().trim().max(2000),
  files: z.array(z.string().min(1).max(4000)).max(50),
})
export type DeliveryReport = z.infer<typeof deliveryReportSchema>

const activityCount = z.number().int().nonnegative()
const toolActivitySchema = z.object({
  status: z.enum(['pending', 'succeeded', 'failed', 'rejected', 'stopped', 'partial', 'deferred', 'unknown']),
  durationMs: activityCount.optional(),
  paths: z.array(z.string().max(300)).max(20).optional(),
  program: z.string().max(40).optional(),
  capability: z.enum(['terminal', 'mcp']).optional(),
  mcp: z.string().max(160).optional(),
  bytes: activityCount.optional(), entries: activityCount.optional(),
  savedCount: activityCount.optional(),
  savedPaths: z.array(z.string().max(300)).max(20).optional(),
  exitCode: z.number().int().nullable().optional(), truncated: z.boolean().optional(),
  errorCode: z.enum(['ENOENT', 'EACCES', 'EPERM', 'EISDIR', 'ENOTDIR', 'invalid-input']).optional(),
})
export type ToolActivity = z.infer<typeof toolActivitySchema>
export const messageSchema = z.object({
  id: z.string().uuid(), role: z.enum(['user', 'assistant']), text: z.string(),
  createdAt: z.string(), notes: z.array(z.string()).default([]),
  // Keys are indexes into the append-only notes array. Legacy notes remain readable.
  toolActivity: z.record(z.string().regex(/^(0|[1-9]\d*)$/), toolActivitySchema).optional(),
  attachments: attachmentsSchema.optional(),
  segments: z.array(z.object({ kind: z.enum(['activity', 'response', 'result']), text: z.string() })).optional(),
  contextUsage: contextUsageSchema.optional(),
  consumedTokens: z.number().int().nonnegative().optional(),
  consumptionIncomplete: z.boolean().optional(),
  unknownToolOutcome: z.literal(true).optional(),
  delivery: deliveryReportSchema.extend({ workspacePath: z.string(), reviewedAt: z.string().optional() }).optional(),
  adjustsDeliveryId: z.string().uuid().optional(),
})
export type Message = z.infer<typeof messageSchema>
export const queuedMessageSchema = z.object({
  id: z.string().uuid(), text: z.string().max(32000), provider: providerId,
  attachments: attachmentsSchema, createdAt: z.string(), adjustsDeliveryId: z.string().uuid().optional(),
})
export type QueuedMessage = z.infer<typeof queuedMessageSchema>
export const conversationSchema = z.object({
  id: z.string().uuid(), projectId: z.string().uuid(), workspacePath: z.string(),
  workspaceGroupId: z.string().uuid().optional(),
  workspaceProjectIds: z.array(z.string().uuid()).optional(),
  title: z.string(), createdAt: z.string(), layout: layoutSchema,
  lastProvider: providerId.optional(),
  permissionMode: permissionModeSchema.optional(),
  harness: harnessSelectionSchema.optional(),
  messages: z.array(messageSchema).default([]),
  subagents: z.array(harnessProjectionSchema).max(10).optional(),
  queue: z.array(queuedMessageSchema).max(20).optional(),
  queuePaused: z.boolean().optional(),
  // Private runtime checkpoint; omitted from public state.
  execution: z.object({
    provider: providerId, messages: z.string(), partial: messageSchema,
    uncertain: z.boolean(), delivery: deliveryReportSchema.optional(),
  }).optional(),
  compaction: z.object({
    summary: z.string(), throughMessageId: z.string().uuid(), createdAt: z.string(),
    reduction: z.union([z.literal(30), z.literal(50), z.literal(70)]),
  }).optional(),
  usageRecords: z.array(usageRecordSchema).optional(),
  compactionTokens: z.number().int().nonnegative().optional(),
})
export type Conversation = z.infer<typeof conversationSchema>
export const providerSchema = z.object({
  id: apiProviderId, model: z.string().trim().min(1).max(150), encryptedKey: z.string(), catalogRevision: z.string().uuid().optional(), reasoningEffort: reasoningEffortSchema.optional(), serviceTier: modelServiceTierSchema.optional(),
})
export const databaseSchema = z.object({
  version: z.literal(1), projects: z.array(projectSchema),
  conversations: z.array(conversationSchema), providers: z.array(providerSchema),
  hostId: z.string().optional(),
  pushKeys: z.string().optional(),
  pushSubscriptions: z.array(z.object({ id: z.string(), encrypted: z.string() })).max(100).optional(),
  chatgptAccounts: z.array(z.object({
    id: z.string().uuid(), clientId: z.string(), subject: z.string(), email: z.string(),
    encryptedTokens: z.string().optional(), catalogRevision: z.string().uuid().optional(), model: z.string(), welcomed: z.boolean().default(false), reasoningEffort: reasoningEffortSchema.optional(), serviceTier: modelServiceTierSchema.optional(),
  })).default([]),
  activeChatgptAccount: z.string().optional(),
})
export type Database = z.infer<typeof databaseSchema>
export interface Worktree { path: string; branch: string; main: boolean; locked: boolean }
export interface AgentState {
  status: 'idle' | 'running' | 'waiting' | 'error'
  detail?: string
  approval?: { id: string; path: string; content: string; kind?: 'browser'; diff?: string; stale?: boolean }
  recovery?: { reason: 'unknown-tool-outcome'; attemptId: string }
}
export type QueueResumeResult =
  | { ok: true; status: 'started' | 'pending' | 'empty' | 'accepted' }
  | { ok: false; status: 'paused'; detail: string }
  | { ok: false; status: 'blocked'; recovery: NonNullable<AgentState['recovery']> }
export const workspaceBrowserUrl = z.url({ protocol: /^https?$/ }).max(4000).refine((input) => {
  if (!/^https?:\/\//i.test(input) || [...input].some(character => character.charCodeAt(0) <= 32 || character.charCodeAt(0) === 127)) return false
  try {
    const url = new URL(input)
    return !url.username && !url.password
  } catch { return false }
}, 'Use an HTTP or HTTPS address without credentials.')
export type BrowserTab = { id: string; label?: string }
export type BrowserDockState = { tabs: BrowserTab[]; openTabId?: string }
export interface PublicState {
  browserDocks?: Record<string, BrowserDockState>
  worktreeVersion: number
  projects: Project[]
  conversations: Conversation[]
  providers: ({ id: ProviderId; model: string; catalogRevision?: string } & ModelOptions)[]
  agents: Record<string, AgentState>
  chatgpt: {
    accounts: { id: string; email: string; label: string; connected: boolean; model: string; welcomed: boolean; catalogRevision?: string }[]
    active?: string
    error?: string
  }
}
export interface GitCommit { hash: string; shortHash: string; author: string; date: string; subject: string; parents?: string[]; refs?: string }
export interface GitHistory {
  branch: string
  commits: GitCommit[]
  changes: { status: string; path: string }[]
  hasMore: boolean
}
export interface GitOverview {
  branch: string | null
  upstream: string | null
  remotes: string[]
  latestCommit: GitCommit | null
  changes: (GitHistory['changes'][number] & { lines?: { added: number; removed: number } })[]
}
export const browserInput = z.discriminatedUnion('type', [
  z.object({ type: z.literal('navigate'), url: z.string().max(4000), insecure: z.boolean().default(false) }),
  z.object({ type: z.literal('click'), x: z.number().min(0).max(1920), y: z.number().min(0).max(1080) }),
  z.object({ type: z.literal('key'), key: z.string().max(100) }),
  z.object({ type: z.literal('text'), text: z.string().max(10000) }),
  z.object({ type: z.literal('scroll'), x: z.number().min(-5000).max(5000), y: z.number().min(-5000).max(5000) }),
  z.object({ type: z.literal('resize'), width: z.number().int().min(320).max(1920), height: z.number().int().min(240).max(1080) }),
  z.object({ type: z.enum(['back', 'forward', 'reload']) }),
])
