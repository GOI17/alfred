import { expect, test } from '@playwright/test'

test('React Grab copies UI context without intercepting editing shortcuts', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Exercises the desktop picker shortcut')
  await page.route('https://fonts.googleapis.com/**', route => route.abort())
  await page.addInitScript(() => {
    localStorage.setItem('alfred.language', 'en')
    localStorage.setItem('alfred.notifications.prompted', 'true')
    localStorage.setItem('alfred.webapp.installReminderAfter', String(Date.now() + 86_400_000))
    // Capture copy events in the browser without changing the host clipboard.
    window.addEventListener('copy', (event) => {
      const field = document.activeElement
      if (!(field instanceof HTMLTextAreaElement) || field.getAttribute('aria-label') !== 'Message for Alfred') return
      if (!event.defaultPrevented) {
        sessionStorage.setItem('workspace-test-clipboard', field.value.slice(field.selectionStart, field.selectionEnd))
      }
      event.preventDefault()
    })
    document.execCommand = (command) => {
      if (command !== 'copy') return false
      const clipboardData = new DataTransfer()
      document.dispatchEvent(new ClipboardEvent('copy', { clipboardData }))
      sessionStorage.setItem('react-grab-test-clipboard', clipboardData.getData('text/plain'))
      return true
    }
  })
  const response = await page.request.get('/api/state')
  expect(response.ok()).toBe(true)
  const { projects, conversations } = await response.json()
  await page.addInitScript(({ project, conversation }) => {
    localStorage.setItem('alfred.project', project)
    localStorage.setItem('alfred.conversation', conversation)
  }, { project: projects[0].id, conversation: conversations[0].id })
  await page.goto('/')

  const message = page.getByLabel('Message for Alfred')
  await message.fill('Draft for Alfred')
  await message.selectText()
  const modifier = await page.evaluate(() => /Mac/.test(navigator.platform) ? 'Meta' : 'Control')
  await page.keyboard.press(`${modifier}+c`, { delay: 300 })
  await expect(message).toBeFocused()
  await expect(message).toHaveValue('Draft for Alfred')
  expect(await page.evaluate(() => sessionStorage.getItem('workspace-test-clipboard'))).toBe('Draft for Alfred')
  await expect(page.locator('head style[data-react-grab-cursor]')).toHaveCount(0)

  await message.blur()
  const search = page.getByRole('button', { name: 'Search workspace', exact: true })
  await expect(search).toBeVisible()
  const button = (await search.boundingBox())!
  const x = button.x + button.width / 2
  const y = button.y + 4 // Target the button, not the nested icon.
  await page.mouse.move(x, y)
  await page.keyboard.down(modifier)
  await page.keyboard.down('c')
  // Playwright does not auto-repeat held keys. Keep the shortcut held through
  // React Grab's activation delay, then send the repeat a real keyboard emits.
  await page.waitForTimeout(750)
  await page.keyboard.down('c')
  await page.keyboard.up('c')
  await page.keyboard.up(modifier)
  await expect(page.locator('head style[data-react-grab-cursor]')).toHaveCount(1)
  // The picker intercepts pointer events instead of clicking the button.
  await page.mouse.click(x, y)

  const copied = () => page.evaluate(() => sessionStorage.getItem('react-grab-test-clipboard') ?? '')
  await expect.poll(copied).toContain('Search workspace')
  const context = await copied()
  expect(context).toMatch(/<svg\b|<button\b/)
  expect(context).toMatch(/in App \(at .*app\.tsx(?::\d+)?\)/)
  await expect(page.getByRole('dialog')).toHaveCount(0)
})
