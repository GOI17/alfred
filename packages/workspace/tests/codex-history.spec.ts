import { expect, test, type Page } from '@playwright/test'
import { codexIds, literalMessage } from './codex-history-fixture'

async function openSidebar(page: Page) {
  const settings = page.getByRole('button', { name: 'Settings', exact: true })
  if (!(await settings.isVisible())) await page.getByRole('button', { name: 'Open spaces', exact: true }).click()
}

async function openSettings(page: Page) {
  await openSidebar(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Agent integrations', exact: true }).click()
}

test('discovers local Codex sessions after opt-in and opens only the requested transcript', async ({ page }) => {
  test.skip(process.platform === 'win32', 'The stdio fixture uses a POSIX launcher.')
  const settingPath = '/api/codex-history'
  const requests: string[] = []
  page.on('request', request => requests.push(new URL(request.url()).pathname))
  await page.addInitScript(() => {
    localStorage.setItem('alfred.language', 'en')
    localStorage.setItem('alfred.notifications.prompted', 'true')
  })
  await page.goto('/')
  await expect(page.locator('.app-shell')).toBeVisible()
  try {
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
    await expect(sidebar.getByRole('region', { name: 'project with spaces' }).getByRole('button', { name: /^Active session/ })).toBeVisible()
    expect(requests).not.toContain(`${settingPath}/threads/${codexIds.active}`)
    await sidebar.getByRole('button', { name: 'Load more sessions' }).click()
    await expect(sidebar.getByRole('region', { name: 'Unmatched sessions' })).toContainText('Unmatched session')
    await active.click()
    const transcript = page.getByRole('dialog', { name: 'Active session' })
    await expect(transcript.getByText(literalMessage, { exact: true })).toBeVisible()
    await expect(transcript.locator('img')).toHaveCount(0)
    await transcript.getByRole('button', { name: 'Load more messages' }).click()
    await expect(transcript.getByText('Synthetic answer', { exact: true })).toBeVisible()
    await transcript.getByRole('button', { name: 'Close', exact: true }).click()
    await sidebar.getByRole('checkbox', { name: 'Show archived' }).check()
    await expect(sidebar.getByRole('button', { name: /^Archived session/ })).toBeVisible()
    await openSettings(page)
    await expect(setting).toBeChecked()
    await setting.click()
    await expect(setting).not.toBeChecked()
    await expect(sidebar).toHaveCount(0)
  } finally {
    await page.request.put(settingPath, { data: { enabled: false } })
  }
})
