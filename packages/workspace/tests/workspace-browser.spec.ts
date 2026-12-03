import { expect, test, type Page } from '@playwright/test'
import type { PublicState } from '../src/shared/contracts'

async function state(page: Page): Promise<PublicState> {
  const response = await page.request.get('/api/state')
  expect(response.ok()).toBe(true)
  return response.json()
}
async function chat(page: Page) {
  const { projects } = await state(page)
  const response = await page.request.post('/api/conversations', { data: { projectId: projects[0].id, workspacePath: projects[0].path } })
  expect(response.ok()).toBe(true)
  const { id }: { id: string } = await response.json()
  return id
}
async function message(page: Page, id: string, text: string) {
  const response = await page.request.post(`/api/conversations/${id}/messages`, { data: { text, provider: 'openai' } })
  expect(response.ok()).toBe(true)
}
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('alfred.notifications.prompted', 'true'))
})

test('a conversation link offers the external browser and a private workspace tab', async ({ page, context, baseURL }) => {
  const url = `${baseURL}/browser-lab-page`
  const id = await chat(page)
  const separate = await chat(page)
  await message(page, id, `[Local test link](${url})`)
  await page.goto(`/?conversation=${id}`)
  const link = page.getByRole('region', { name: 'Conversation history' }).getByRole('link', { name: 'Local test link' })
  await link.click({ button: 'right' })
  const menu = page.getByRole('menu', { name: 'Open link' })
  await expect(menu.getByRole('menuitem')).toHaveCount(2)
  const newPage = context.waitForEvent('page')
  await menu.getByRole('menuitem', { name: 'Open in default browser' }).click()
  const external = await newPage
  await expect(external).toHaveURL(url)
  await external.close()
  await expect(menu).toHaveCount(0)
  expect((await state(page)).browserDocks?.[id]).toBeUndefined()

  await link.press('Shift+F10')
  await expect(menu.getByRole('menuitem', { name: 'Open in default browser' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(link).toBeFocused()
  await link.press('Shift+F10')
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('menuitem', { name: 'Open in Alfred Workspace' })).toBeFocused()
  await page.keyboard.press('Enter')
  const browser = page.getByRole('region', { name: 'Alfred Workspace Browser' })
  await expect(browser.getByRole('tab', { name: 'Local browser fixture' })).toBeVisible()
  await expect(browser.getByRole('textbox', { name: 'Web address' })).toHaveValue(url)
  await browser.getByRole('button', { name: 'New browser tab' }).click()
  await expect(browser.getByRole('tab', { name: 'New tab' })).toHaveAttribute('aria-selected', 'true')
  await browser.getByRole('tab', { name: 'Local browser fixture' }).click()
  await expect(browser.getByRole('textbox', { name: 'Web address' })).toHaveValue(url)
  const originalTab = (await state(page)).browserDocks?.[id]?.tabs[0]?.id
  expect(originalTab).toBeTruthy()
  const wrongScope = await page.request.delete(`/api/conversations/${separate}/browser-tabs/${originalTab}`)
  expect(wrongScope.ok()).toBe(false)
  await browser.getByRole('button', { name: 'Close tab 2' }).click()
  await expect(browser.getByRole('tab')).toHaveCount(1)
  await page.goto(`/?conversation=${separate}`)
  await expect(page.getByRole('textbox', { name: 'Message for Alfred' })).toBeVisible()
  await expect(browser).toHaveCount(0)
})

test('the agent needs a fresh, URL-specific approval even in full access', async ({ page, baseURL }) => {
  const id = await chat(page)
  expect((await page.request.put(`/api/conversations/${id}/permissions`, { data: { mode: 'full-access', confirmed: true } })).ok()).toBe(true)
  await page.goto(`/?conversation=${id}`)
  const approval = page.getByRole('region', { name: 'Open in Alfred Workspace' })
  const url = `${baseURL}/browser-lab-page`
  await message(page, id, '[open-in-workspace-browser] Open the test page in Alfred')
  await expect(approval.getByRole('region', { name: 'Address to open' })).toHaveText(url)
  expect((await state(page)).browserDocks?.[id]).toBeUndefined()
  await approval.getByRole('button', { name: 'Reject' }).click()
  await expect.poll(async () => (await state(page)).agents[id]?.status).toBe('idle')
  expect((await state(page)).browserDocks?.[id]).toBeUndefined()
  await message(page, id, '[open-in-workspace-browser] Try opening it again')
  await approval.getByRole('button', { name: 'Open page' }).click()
  const browser = page.getByRole('region', { name: 'Alfred Workspace Browser' })
  await expect(browser.getByRole('textbox', { name: 'Web address' })).toHaveValue(url)
  await expect(browser.getByRole('img', { name: 'Interactive web page' })).toBeVisible()
  expect((await state(page)).browserDocks?.[id]?.tabs).toHaveLength(1)
})

test('the browser can be opened manually and keeps navigation history when hidden', async ({ page, baseURL, isMobile }) => {
  const id = await chat(page)
  await page.goto(`/?conversation=${id}`)
  const toggleBrowser = async () => {
    if (isMobile) await page.getByRole('button', { name: 'Workspace actions' }).click()
    await page.getByRole('button', { name: 'Browser', exact: true }).click()
  }
  await toggleBrowser()
  const browser = page.getByRole('region', { name: 'Alfred Workspace Browser' })
  const address = browser.getByRole('textbox', { name: 'Web address' })
  const first = `${baseURL}/browser-lab-page`
  const second = `${first}?second=1`
  await address.fill(first)
  await address.press('Enter')
  await expect(browser.getByRole('link', { name: 'Open in default browser' })).toHaveAttribute('href', first)
  await expect(browser.getByRole('button', { name: 'Reload page' })).toBeEnabled()
  await address.fill(second)
  await address.press('Enter')
  await expect(browser.getByRole('link', { name: 'Open in default browser' })).toHaveAttribute('href', second)
  await browser.getByRole('button', { name: 'Hide Alfred Workspace Browser' }).click()
  await expect(address).toBeHidden()
  await toggleBrowser()
  await expect(address).toHaveValue(second)
  await browser.getByRole('button', { name: 'Back' }).click()
  await expect(address).toHaveValue(first)
  await browser.getByRole('button', { name: 'Forward' }).click()
  await expect(address).toHaveValue(second)
})
