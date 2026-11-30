import { expect, test } from '@playwright/test'

const fixtureCode = 'alfred-e2e-only'
const desktopCode = `alfred-${'x'.repeat(43)}`

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('alfred.language', 'en')
    localStorage.setItem('alfred.notifications.prompted', 'true')
  })
})

test('reads on focus only with permission and submits only a current-origin desktop code', async ({ page }) => {
  await page.addInitScript(() => {
    let permission: PermissionState = 'prompt'
    Object.defineProperty(document, 'hasFocus', { value: () => true })
    Object.defineProperty(navigator, 'permissions', { value: { query: async () => ({ state: permission }) } })
    Object.defineProperty(navigator, 'clipboard', { value: {
      readText: async () => {
        const html = document.documentElement
        html.dataset.reads = String(Number(html.dataset.reads || 0) + 1)
        return html.dataset.clipboard || ''
      },
    } })
    window.addEventListener('grant-test-clipboard', () => { permission = 'granted' })
  })
  let submissions = 0
  await page.route('**/api/auth', async (route) => {
    submissions++
    expect(route.request().postDataJSON()).toEqual({ code: desktopCode })
    await route.continue({ postData: JSON.stringify({ code: fixtureCode }) })
  })
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Paste code' })).toBeVisible()
  expect(await page.locator('html').getAttribute('data-reads')).toBeNull()
  await page.evaluate((value) => {
    document.documentElement.dataset.clipboard = `alfred-workspace:https://other.example|${value}`
    window.dispatchEvent(new Event('grant-test-clipboard'))
    window.dispatchEvent(new Event('focus'))
  }, desktopCode)
  await expect(page.locator('html')).toHaveAttribute('data-reads', '1')
  expect(submissions).toBe(0)
  await page.evaluate((value) => {
    document.documentElement.dataset.clipboard = `alfred-workspace:${location.origin}|${value}`
    window.dispatchEvent(new Event('focus'))
  }, desktopCode)
  await expect(page.locator('.workspace-header')).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  expect(await page.locator('html').getAttribute('data-reads')).toBe('2')
  expect(submissions).toBe(1)
})

test('clipboard denial leaves manual entry available', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: {
    readText: async () => { throw new DOMException('Denied', 'NotAllowedError') },
  } }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Paste code' }).click()
  await expect(page.getByRole('alert')).toContainText('Clipboard access is unavailable')
  await page.getByLabel('Connection code', { exact: true }).fill(fixtureCode)
  await page.getByRole('button', { name: 'Enter my workspace' }).click()
  await expect(page.locator('.workspace-header')).toBeVisible()
})

test('only recommends install after login and remembers dismissal across reloads', async ({ page }) => {
  await page.goto('/')
  const banner = page.getByRole('complementary', { name: 'Install Alfred Workspace' })
  await expect(banner).toHaveCount(0)
  await page.getByLabel('Connection code', { exact: true }).fill(fixtureCode)
  await page.getByRole('button', { name: 'Enter my workspace' }).click()
  await expect(banner).toBeVisible()
  await banner.getByRole('button', { name: 'Not now' }).click()
  await expect(banner).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.workspace-header')).toBeVisible()
  await expect(banner).toHaveCount(0)
  await page.evaluate(() => {
    localStorage.setItem('alfred.webapp.installReminderAfter', String(Date.now() - 1))
  })
  await page.reload()
  await expect(banner).toBeVisible()
})

test('does not recommend install in a standalone window', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }))
  await page.goto('/')
  await page.getByLabel('Connection code', { exact: true }).fill(fixtureCode)
  await page.getByRole('button', { name: 'Enter my workspace' }).click()
  await expect(page.locator('.workspace-header')).toBeVisible()
  await expect(page.getByRole('complementary', { name: 'Install Alfred Workspace' })).toHaveCount(0)
})

test('uses the browser installation prompt when offered', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Connection code', { exact: true }).fill(fixtureCode)
  await page.getByRole('button', { name: 'Enter my workspace' }).click()
  const banner = page.getByRole('complementary', { name: 'Install Alfred Workspace' })
  await expect(banner).toBeVisible()
  const intercepted = await page.evaluate(() => {
    const event = new Event('beforeinstallprompt', { cancelable: true })
    Object.defineProperty(event, 'prompt', { value: async () => {
      document.documentElement.dataset.installPrompted = 'true'
      return { outcome: 'accepted' }
    } })
    return !window.dispatchEvent(event)
  })
  expect(intercepted).toBe(true)
  await banner.getByRole('button', { name: 'Install', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-install-prompted', 'true')
  await expect(banner).toHaveCount(0)
})
