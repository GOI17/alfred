import { expect, test, type Page } from '@playwright/test'
import { dirname, join } from 'node:path'
import type { Project, PublicState } from '../src/shared/contracts'
import { codexIds } from './codex-history-fixture'

async function openSidebar(page: Page) {
  const settings = page.getByRole('button', { name: 'Settings', exact: true })
  if (!(await settings.isVisible())) await page.getByRole('button', { name: 'Open spaces', exact: true }).click()
}

async function openSettings(page: Page) {
  await openSidebar(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Agent integrations', exact: true }).click()
}

test('shows only the current project sessions and opens Codex in the Alfred conversation view', async ({ page }) => {
  test.skip(process.platform === 'win32', 'The stdio fixture uses a POSIX launcher.')
  const settingPath = '/api/codex-history'
  const requests: string[] = []
  page.on('request', request => requests.push(new URL(request.url()).pathname))
  await page.addInitScript(() => {
    localStorage.setItem('alfred.language', 'en')
    localStorage.setItem('alfred.notifications.prompted', 'true')
  })
  const { projects }: PublicState = await (await page.request.get('/api/state')).json()
  const project = projects[0]
  const otherResponse = await page.request.post('/api/projects', { data: { path: join(dirname(project.path), 'codex other project') } })
  expect(otherResponse.ok()).toBe(true)
  const other: Project = await otherResponse.json()
  try {
    await page.goto('/')
    await expect(page.locator('.app-shell')).toBeVisible()
    await openSettings(page)
    const setting = page.getByRole('checkbox', { name: 'Show Codex chats' })
    await expect(setting).toBeEnabled()
    await expect(setting).not.toBeChecked()
    expect(requests).not.toContain(`${settingPath}/threads`)
    await setting.click()
    await expect(setting).toBeChecked()
    await page.getByRole('button', { name: 'Back to workspace', exact: true }).click()
    await openSidebar(page)
    const sidebar = page.locator('.codex-history-sidebar')
    const active = sidebar.getByRole('button', { name: /^Active session/ })
    await expect(active).toBeVisible()
    expect(requests).not.toContain(`${settingPath}/threads/${codexIds.active}`)
    await sidebar.getByRole('button', { name: 'Load more sessions' }).click()
    await expect(sidebar.getByRole('button', { name: 'Load more sessions' })).toHaveCount(0)
    await expect(sidebar).not.toContainText(/Unmatched session|Other project session/)
    await active.click()
    const transcript = page.locator('main [data-codex-transcript]')
    await expect(page.locator('main header.workspace-header')).toContainText('Codex · Read only')
    await expect(transcript.locator('.message[data-role="user"]')).toBeVisible()
    await expect(transcript.locator('img')).toHaveCount(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByLabel('Message for Alfred')).toHaveCount(0)
    await transcript.getByRole('button', { name: 'Load more messages' }).click()
    await expect(transcript.locator('.message[data-role="assistant"] .markdown strong')).toHaveText('Synthetic answer')
    await expect(transcript.getByRole('link', { name: 'a local file' })).toHaveCount(0)
    await expect(transcript.locator('.message-navigation button')).toHaveCount(2)
    await openSidebar(page)
    await sidebar.getByRole('checkbox', { name: 'Show archived' }).check()
    await expect(sidebar.getByRole('button', { name: /^Archived session/ })).toBeVisible()
    await page.locator('.sidebar').getByRole('button', { name: other.name, exact: true }).click()
    await expect(transcript).toHaveCount(0)
    await openSidebar(page)
    await expect(sidebar.getByRole('button', { name: /^Other project session/ })).toBeVisible()
    await expect(active).toHaveCount(0)
    await page.locator('.sidebar').getByRole('button', { name: project.name, exact: true }).click()
    await openSidebar(page)
    await expect(active).toBeVisible()
    await page.locator('nav.conversation-list .conversation-row > button[title]').first().click()
    await expect(page.getByLabel('Message for Alfred')).toBeVisible()
    await openSettings(page)
    await expect(setting).toBeChecked()
    await setting.click()
    await expect(setting).not.toBeChecked()
    await expect(sidebar).toHaveCount(0)
  } finally {
    await page.request.put(settingPath, { data: { enabled: false } })
    await page.request.delete(`/api/projects/${other.id}`)
  }
})
