import { expect, test } from '@playwright/test'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Conversation, Project, PublicState } from '../src/shared/contracts'
import { gitFixture } from './fixtures.js'
import { workspaceAction } from './workspace-action.js'

test('reviews real approval and delivery state, compares local changes, and persists review decisions', async ({ page }) => {
  const files = await gitFixture()
  let projectId: string | undefined
  const current = async (): Promise<PublicState> => (await page.request.get('/api/state')).json()
  try {
    const projectResponse = await page.request.post('/api/projects', { data: { path: files.repository } })
    expect(projectResponse.ok()).toBe(true)
    const project: Project = await projectResponse.json()
    projectId = project.id
    const created = await page.request.post('/api/conversations', { data: { projectId, workspacePath: files.repository } })
    expect(created.ok()).toBe(true)
    const { id }: Conversation = await created.json()
    const head = await files.git('rev-parse', 'HEAD')
    const hello = join(files.repository, 'hello.txt')
    await page.addInitScript(() => {
      localStorage.setItem('alfred.language', 'en')
      localStorage.setItem('alfred.notifications.prompted', 'true')
    })
    await page.goto(`/?conversation=${id}`)
    await expect(page.getByLabel('Message for Alfred')).toBeVisible()
    const send = async (text: string) => {
      const response = await page.request.post(`/api/conversations/${id}/messages`, { data: { text, provider: 'openai' } })
      expect(response.ok()).toBe(true)
    }
    const dock = page.getByRole('region', { name: 'Delegated work', exact: true })
    await send('[delegated-approval] Propose a new greeting')
    await expect.poll(async () => (await current()).agents[id]?.status).toBe('waiting')
    expect(await readFile(hello, 'utf8')).toBe('hello\n')
    await workspaceAction(page, 'Delegated work')
    await dock.getByRole('button', { name: /Pending approval/ }).click()
    await dock.getByText('View proposed content').click()
    await expect(dock.getByRole('region', { name: 'Proposed content' })).toHaveText('Agent proposal')
    await dock.getByRole('button', { name: 'Reject', exact: true }).click()
    await expect.poll(async () => (await current()).agents[id]?.status).toBe('idle')
    expect(await readFile(hello, 'utf8')).toBe('hello\n')
    await dock.getByRole('button', { name: 'Back to inbox' }).click()
    await expect(dock.getByRole('heading', { name: 'All caught up' })).toBeVisible()

    await writeFile(hello, 'a local edit\n')
    await writeFile(join(files.repository, 'unrelated.txt'), 'another change\n')
    await send('[delegated-delivery] Review the greeting')
    await dock.getByRole('button', { name: /Greeting review.*Ready to review/ }).click()
    await expect(dock.getByText('[delegated-delivery] Review the greeting', { exact: true })).toBeVisible()
    await expect(dock.getByText('Lab check', { exact: true })).toBeVisible()
    await dock.getByRole('button', { name: 'hello.txt', exact: true }).click()
    await expect(dock.locator('.diff-view')).toContainText('+a local edit')
    await dock.getByRole('button', { name: 'Back to list' }).click()
    await expect(dock.getByRole('button', { name: 'hello.txt', exact: true })).toBeFocused()
    await dock.getByRole('button', { name: 'Git details', exact: true }).click()
    await expect(dock.getByRole('heading', { name: 'Reported in the latest delivery' })).toBeVisible()
    await expect(dock.getByRole('heading', { name: 'Workspace changes · unconfirmed origin' })).toBeVisible()
    await expect(dock.getByRole('button', { name: 'View diff: unrelated.txt' })).toBeVisible()
    await dock.getByRole('button', { name: /^Inbox/ }).click()
    await expect(dock.getByRole('heading', { name: 'Greeting review' })).toBeVisible()
    await dock.getByRole('button', { name: 'Mark as reviewed' }).click()
    await expect(dock.locator('.delegated-detail').getByText('Reviewed', { exact: true })).toBeVisible()
    expect(await files.git('rev-parse', 'HEAD')).toBe(head)
    expect(await files.git('diff', '--cached')).toBe('')
    await page.reload()
    // Navigation can finish before the responsive toolbar is mounted.
    await expect(page.getByLabel('Message for Alfred')).toBeVisible()
    await workspaceAction(page, 'Delegated work')
    await expect(dock.getByRole('button', { name: /Greeting review.*Reviewed/ })).toBeVisible()

    await send('[delegated-delivery] Review the greeting again')
    await dock.getByRole('button', { name: /Greeting review.*Ready to review/ }).click()
    await dock.getByRole('button', { name: 'Request adjustments' }).click()
    await dock.getByRole('textbox', { name: 'What should the agent adjust?' }).fill('Keep it short')
    await dock.getByRole('button', { name: 'Send adjustments' }).click()
    await expect(dock.getByText('Keep it short', { exact: true })).toBeVisible()
    await expect.poll(async () => (await current()).conversations.find(item => item.id === id)?.messages.some(message => message.adjustsDeliveryId && message.text === 'Keep it short')).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  } finally {
    try {
      if (projectId) await page.request.delete(`/api/projects/${projectId}`, { timeout: 2000 })
    } finally {
      await rm(files.root, { recursive: true, force: true })
    }
  }
})
