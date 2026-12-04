import { test, expect, type Page } from '@playwright/test'
import type { PublicState } from '../src/shared/contracts'

// Isolated UI fixtures over the chat lab. No project folders or provider calls
// are created by these tests; folder selection is intercepted explicitly.
async function sidebar(page: Page) {
  const opener = page.getByRole('button', { name: /^(Open spaces|Abrir espacios)$/ })
  const side = page.locator('.sidebar')
  await expect(side).toBeAttached()
  if (await opener.isVisible() && (await side.getAttribute('data-open')) !== 'true') await opener.click()
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('alfred.notifications.prompted', 'true')
    localStorage.setItem('alfred.webapp.installReminderAfter', String(Date.now() + 86_400_000))
    localStorage.setItem('alfred.language', 'en')
    localStorage.setItem('alfred.theme', 'light')
    if (localStorage.getItem('alfred.project') === null) localStorage.setItem('alfred.project', 'ui-project-0')
    if (localStorage.getItem('alfred.conversation') === null) localStorage.setItem('alfred.conversation', 'ui-chat-0')
  })
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Enter my workspace' })).toHaveCount(0)
  const response = await page.request.get('/api/state')
  expect(response.ok()).toBe(true)
  const base: PublicState = await response.json()
  const names = ['Alfred UI', 'Acme UI', 'Mobile UI']
  const projects = names.map((name, index) => ({ ...base.projects[0], id: `ui-project-${index}`, name }))
  const conversations = projects.map((project, index) => ({
    ...base.conversations[0], id: `ui-chat-${index}`, projectId: project.id,
    workspacePath: project.path, title: `${project.name} conversation`, lastProvider: 'openai' as const,
    messages: Array.from({ length: 24 }, (_, position) => ({
      id: `ui-${index}-${position}`, role: position % 2 ? 'assistant' as const : 'user' as const,
      text: `${project.name} message ${position + 1}. ${'Reading position fixture. '.repeat(30)}`,
      createdAt: '2026-01-01T12:00:00.000Z', notes: [],
      ...(position === 23 && index === 0 ? { contextUsage: { provider: 'openai' as const, model: 'lab-model', inputTokens: 3800, limit: 10000, measuredAt: '2026-01-01T12:00:01.000Z' } } : {}),
    })),
    queue: [], queuePaused: false, compaction: undefined,
  }))
  conversations.push({ ...conversations[0], id: 'ui-chat-extra', title: 'Second workspace chat' })
  const fixture = { ...base, projects, conversations, agents: {} }
  await page.route('**/api/state', (route) => route.fulfill({ json: fixture }))
  await page.route('**/api/events?incremental=1', (route) => route.fulfill({ contentType: 'text/event-stream', body: `event: state\ndata: ${JSON.stringify(fixture)}\n\n` }))
  await page.route('**/api/projects/*/worktrees', (route) => route.fulfill({ json: [{ path: projects[0].path, branch: 'main', main: true }] }))
  await page.evaluate(() => {
    localStorage.setItem('alfred.project', 'ui-project-0')
    localStorage.setItem('alfred.conversation', 'ui-chat-0')
  })
  await page.reload()
  await expect(page.getByLabel('Message for Alfred')).toBeVisible()
})

test('workspace header keeps action icons visible when resized', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Resize a desktop window across the header breakpoints')
  const header = page.locator('.workspace-header-unified')
  const search = header.getByRole('button', { name: 'Search workspace', exact: true })
  const terminal = header.getByRole('button', { name: 'Terminal', exact: true })
  const searchDialog = page.getByRole('dialog', { name: 'Search workspace' })

  for (const width of [1021, 1020, 701]) {
    await page.setViewportSize({ width, height: 800 })
    for (const button of [search, terminal]) {
      const icon = button.locator('[data-workspace-icon] svg')
      await expect(icon).toBeVisible()
      await expect(icon).toBeInViewport({ ratio: 1 })
    }
  }
  await search.click()
  await expect(searchDialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(searchDialog).toBeHidden()

  await page.setViewportSize({ width: 390, height: 800 })
  await expect(search).toBeHidden()
  await header.getByRole('button', { name: 'Workspace actions' }).click()
  await expect(search.locator('[data-workspace-icon] svg')).toBeVisible()
  await search.click()
  await expect(searchDialog).toBeVisible()
})

test('new conversation aligns its icon and label at the start of the sidebar button', async ({ page }) => {
  await sidebar(page)
  const button = page.locator('.sidebar').getByRole('button', { name: 'New conversation', exact: true })
  await expect(button).toBeVisible()
  const bounds = await button.evaluate(element => {
    const box = element.getBoundingClientRect()
    const icon = element.querySelector('[data-workspace-icon]')!.getBoundingClientRect()
    const label = element.querySelector('.new-conversation-label')!.getBoundingClientRect()
    return { inset: icon.left - box.left, gap: label.left - icon.right, fits: label.right <= box.right }
  })
  expect(bounds.inset).toBeGreaterThan(0)
  expect(bounds.inset).toBeLessThanOrEqual(16)
  expect(bounds.gap).toBeGreaterThanOrEqual(6)
  expect(bounds.fits).toBe(true)
})

test('three spaces preserve drafts and reading; + invokes folder selection', async ({ page }, testInfo) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.getByLabel('Message for Alfred').fill('Draft for Alfred')
  const rail = page.locator('.message-navigation')
  if (testInfo.project.name === 'phone') {
    await expect(rail).toBeHidden()
    await page.locator('.messages').evaluate(node => node.scrollTo(0, node.scrollHeight / 3))
  } else await rail.getByRole('button').nth(4).click()
  // Virtual placeholders can change total height; preserve the reading anchor,
  // not an absolute pixel offset through unmounted content.
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('alfred.reading.ui-chat-0') || 'null')?.follow)).toBe(false)
  await sidebar(page)
  await expect(page.locator('.space-switcher button')).toHaveCount(3)
  await page.getByRole('button', { name: 'Acme UI', exact: true }).click()
  await expect(page.getByLabel('Message for Alfred')).toHaveValue('')
  const before = await page.evaluate(() => JSON.parse(sessionStorage.getItem('alfred.reading.ui-chat-0')!))
  expect(before.follow).toBe(false)
  await page.getByLabel('Message for Alfred').fill('Draft for Acme')
  await sidebar(page)
  await page.getByRole('button', { name: 'Alfred UI', exact: true }).click()
  await expect(page.getByLabel('Message for Alfred')).toHaveValue('Draft for Alfred')
  await expect.poll(() => page.locator('.message-slot').evaluateAll((nodes, saved) => {
    const anchor = nodes.find(node => node.getAttribute('data-message-id') === saved.anchor)
    const viewport = anchor?.closest('.messages')
    return anchor && viewport ? Math.abs(anchor.getBoundingClientRect().top - viewport.getBoundingClientRect().top - saved.offset) : Infinity
  }, before)).toBeLessThan(12)
  let selections = 0
  await page.route('**/api/projects/pick', async (route) => { selections++; await route.fulfill({ json: { project: null } }) })
  await sidebar(page)
  await page.getByRole('button', { name: 'Add space', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Add project' }).click()
  await expect.poll(() => selections).toBe(1)
  await expect(page.locator('.space-switcher button')).toHaveCount(3)
  expect(errors).toEqual([])
})

test('message index has all messages, focus previews and a measured context ring', async ({ page }, testInfo) => {
  const rail = page.locator('.message-navigation')
  await expect(rail.getByRole('button', { includeHidden: true })).toHaveCount(24)
  if (testInfo.project.name === 'phone') {
    // The original mobile layout hides the desktop index, retaining all messages.
    await expect(rail).toBeHidden()
    await expect(page.locator('.messages .message-slot')).toHaveCount(24)
    await expect(page.locator('.message-slot').last().locator('article')).toBeVisible()
  } else {
    await rail.getByRole('button').nth(2).focus()
    await expect(page.getByRole('tooltip')).toContainText('3 / 24 · You: Alfred UI message 3.')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('tooltip')).toHaveCount(0)
    await rail.getByRole('button').nth(2).click()
    await expect(rail.getByRole('button').nth(2)).toHaveAttribute('aria-current', 'location')
    // Simulate delayed Markdown/image layout above the revealed destination.
    await page.locator('.message-slot').first().evaluate(node => { node.style.paddingTop = '320px' })
    await expect.poll(() => page.locator('.message-slot').nth(2).evaluate(node =>
      Math.abs(node.getBoundingClientRect().top - node.closest('.messages')!.getBoundingClientRect().top - 24)
    )).toBeLessThan(2)
    await expect(rail.getByRole('button').nth(2)).toHaveAttribute('aria-current', 'location')
    const latest = rail.getByRole('button').last()
    await latest.click()
    await expect(latest).toHaveAttribute('aria-current', 'location')
    await expect.poll(() => page.locator('.messages').evaluate(node =>
      node.scrollHeight - node.clientHeight - node.scrollTop
    )).toBeLessThan(2)
    await expect(page.locator('[data-follow-latest]')).toHaveCount(0)
  }
  await expect(page.getByRole('button', { name: /^Context: .* tokens · 38% used$/ })).toBeVisible()
  await expect(page.locator('.context-ring-value')).toHaveAttribute('stroke-dashoffset', '62')
  await sidebar(page)
  await page.getByRole('button', { name: 'Mobile UI', exact: true }).click()
  await expect(page.getByRole('button', { name: /^Context: .*Capacity pending$/ })).toBeVisible()
  await expect(page.locator('.context-token-count')).toHaveAttribute('data-unknown', 'true')
  await expect(page.locator('.context-ring-value')).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('theme and language live in settings, persist and follow system appearance', async ({ page }) => {
  const themeColor = page.locator('meta[name="theme-color"]')
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(themeColor).toHaveAttribute('content', '#F0F2F8')
  await sidebar(page)
  await expect(page.locator('.sidebar select')).toHaveCount(0)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Interface', exact: true }).click()
  await page.getByRole('combobox', { name: 'Appearance', exact: true }).locator('xpath=ancestor::*[contains(@class, "ads-select__control")]').click()
  await page.getByRole('option', { name: 'Dark', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-color-mode', 'dark')
  await expect(themeColor).toHaveAttribute('content', '#10121A')
  await page.getByRole('combobox', { name: 'Language', exact: true }).locator('xpath=ancestor::*[contains(@class, "ads-select__control")]').click()
  await page.getByRole('option', { name: 'Español', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'es')
  await page.getByRole('combobox', { name: 'Apariencia', exact: true }).locator('xpath=ancestor::*[contains(@class, "ads-select__control")]').click()
  await page.getByRole('option', { name: 'Sistema', exact: true }).click()
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(page.locator('html')).toHaveAttribute('data-color-mode', 'light')
  await expect(themeColor).toHaveAttribute('content', '#F0F2F8')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('html')).toHaveAttribute('data-color-mode', 'dark')
  await expect(themeColor).toHaveAttribute('content', '#10121A')
  await expect.poll(() => page.evaluate(() => [localStorage.getItem('alfred.theme'), localStorage.getItem('alfred.language')])).toEqual(['system', 'es'])
  await page.getByRole('button', { name: 'Volver al espacio', exact: true }).click()
  await expect(page.getByLabel('Mensaje para Alfred')).toBeVisible()
  await sidebar(page)
  await expect(page.getByRole('button', { name: 'Agregar espacio', exact: true })).toBeVisible()
})

test('composer controls share geometry in both themes and narrow panes', async ({ page }, testInfo) => {
  const expectedSize = testInfo.project.name === 'phone' ? 44 : 36
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => document.documentElement.dataset.colorMode = value, theme)
    const controls = page.locator('.composer-footer [data-control="context-control"], .composer-footer [data-control="model-picker-trigger"], .composer-footer .queue-send-actions > button, .composer-footer > button[popovertarget]').filter({ visible: true })
    const heights = await controls.evaluateAll((nodes) => nodes.map((node) => ({ height: node.getBoundingClientRect().height, ring: !!node.querySelector('.context-token-count') })))
    expect(heights).toHaveLength(6)
    // Labels may wrap and narrow desktop panes also use touch-sized controls.
    for (const { height, ring } of heights) expect(height).toBeGreaterThanOrEqual(ring ? 44 : expectedSize)
    const overflow = await page.locator('.composer').evaluate((node) => node.scrollWidth > node.clientWidth)
    expect(overflow).toBe(false)
    await expect(page.getByRole('button', { name: 'Open command palette', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Start voice', exact: true })).toBeVisible()
  }
  if (testInfo.project.name === 'desktop') {
    await page.locator('.chat-panel').evaluate((node) => { node.style.flex = '0 0 380px'; node.style.width = '380px' })
    expect(await page.locator('.composer').evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(false)
  }
})

test('chat utilities stay in a compact heading instead of a vertical action column', async ({ page }, testInfo) => {
  // Measure the resting layout, not the panel's translateX entrance animation.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => document.documentElement.dataset.colorMode = value, theme)
    await expect(page.getByRole('button', { name: 'Open in separate window', exact: true, includeHidden: true })).toHaveCount(0)
    if (testInfo.project.name === 'phone') {
      await expect(page.getByRole('button', { name: 'Move active chat', exact: true })).toHaveCount(0)
    } else {
      const action = page.locator('.chat-deck-toolbar').getByRole('button', { name: 'Switch to floating view', exact: true })
      await expect(action).toBeVisible()
      const bounds = await action.boundingBox()
      expect(bounds!.height).toBeLessThanOrEqual(44)
      expect(bounds!.width).toBeLessThanOrEqual(44)
    }
    await expect(page.getByRole('button', { name: 'Previous chat', exact: true })).toHaveCount(0)
    const layout = await page.locator('.studio-chat').evaluate((node) => {
      const panel = node.querySelector('.chat-panel')!.getBoundingClientRect()
      const parent = node.getBoundingClientRect()
      return { offset: panel.left - parent.left, width: panel.width / parent.width }
    })
    expect(Math.abs(layout.offset)).toBeLessThan(2)
    expect(layout.width).toBeGreaterThan(.98)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
})

test('wheel gestures over a chat scroll the columns horizontally and the history vertically', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Desktop wheel input')
  await page.setViewportSize({ width: 740, height: 800 })
  await page.locator('[data-chat-column="ui-chat-0"]').getByRole('button', { name: 'Add column right', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Second workspace chat', exact: true }).click()
  const columns = page.locator('.chat-columns[data-canvas="false"]')
  await expect(columns.locator('.chat-column')).toHaveCount(2)
  const maxScroll = await columns.evaluate(node => node.scrollWidth - node.clientWidth)
  expect(maxScroll).toBeGreaterThan(0)
  await columns.locator('.chat-column').first().evaluate(node => node.scrollIntoView({ inline: 'start', block: 'nearest' }))
  const history = columns.locator('.messages').first()
  await history.hover()
  const horizontal = () => columns.evaluate(node => node.scrollLeft)
  const vertical = () => history.evaluate(node => node.scrollTop)
  await expect.poll(horizontal).toBe(0)
  const initialTop = await vertical()
  expect(initialTop).toBeGreaterThan(0)
  await page.mouse.wheel(0, -180)
  await expect.poll(vertical).toBeLessThan(initialTop)
  expect(await horizontal()).toBe(0)

  const readingTop = await vertical()
  await page.mouse.wheel(maxScroll, 0)
  await expect.poll(horizontal).toBeGreaterThan(0)
  expect(await vertical()).toBe(readingTop)
})

test('column actions insert and move chats to either side and save the order', async ({ page }) => {
  const strip = page.locator('.chat-columns[data-canvas="false"]')
  const main = strip.locator('[data-chat-column="ui-chat-0"]')
  const second = strip.locator('[data-chat-column="ui-chat-extra"]')
  const actions = main.getByRole('group', { name: 'Column actions: Alfred UI conversation' })
  const moveLeft = actions.getByRole('button', { name: 'Move column left' })
  const moveRight = actions.getByRole('button', { name: 'Move column right' })
  const addLeft = actions.getByRole('button', { name: 'Add column left' })
  const addRight = actions.getByRole('button', { name: 'Add column right' })
  const order = () => strip.locator('[data-chat-column]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-chat-column')))
  async function addWith(button: typeof addLeft) {
    await button.click()
    await page.getByRole('menuitem', { name: 'Second workspace chat', exact: true }).click()
  }

  await expect(page.locator('.chat-deck-toolbar').getByRole('button', { name: /^Add/ })).toHaveCount(0)
  await expect(moveLeft).toBeDisabled()
  await expect(moveRight).toBeDisabled()
  await addWith(addLeft)
  await expect.poll(order).toEqual(['ui-chat-extra', 'ui-chat-0'])
  await expect(addRight).toBeDisabled()
  await main.getByLabel('Message for Alfred').fill('Keep this draft while moving the column')
  await moveLeft.click()
  await expect.poll(order).toEqual(['ui-chat-0', 'ui-chat-extra'])
  await expect(moveLeft).toBeDisabled()
  await moveRight.click()
  await expect.poll(order).toEqual(['ui-chat-extra', 'ui-chat-0'])
  await expect(moveRight).toBeDisabled()
  await expect(main.getByLabel('Message for Alfred')).toHaveValue('Keep this draft while moving the column')

  await page.reload()
  await expect.poll(order).toEqual(['ui-chat-extra', 'ui-chat-0'])
  await second.getByRole('group', { name: 'Column actions: Second workspace chat' }).getByRole('button', { name: 'Move column right' }).click()
  await expect.poll(order).toEqual(['ui-chat-0', 'ui-chat-extra'])

  // Start from a single chat again to exercise inserting on the opposite side.
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('alfred.layout.v1:') && (key.endsWith(',"columns"]') || key.endsWith(',"column-order"]'))) localStorage.removeItem(key)
    }
  })
  await page.reload()
  await addWith(addRight)
  await expect.poll(order).toEqual(['ui-chat-0', 'ui-chat-extra'])
})

test('Float chat converts every open column and lets each window move by its edges', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Floating controls are desktop-only')
  await page.setViewportSize({ width: 1440, height: 1050 })
  await page.locator('[data-chat-column="ui-chat-0"]').getByRole('button', { name: 'Add column right', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Second workspace chat', exact: true }).click()
  const columns = page.locator('.chat-columns')
  const main = columns.locator('[data-chat-column="ui-chat-0"]')
  const secondary = columns.locator('[data-chat-column="ui-chat-extra"]')
  await secondary.getByLabel('Message for Alfred').fill('Draft kept when floating')
  await expect(secondary).toHaveAttribute('data-focused', 'true')
  const before = await columns.locator('[data-chat-column]').count()
  await page.getByRole('button', { name: 'Switch to floating view', exact: true }).click()
  await expect(columns).toHaveAttribute('data-canvas', 'true')
  await expect(columns.locator('[data-floating="true"]')).toHaveCount(before)
  await expect(secondary).toHaveAttribute('data-focused', 'true')
  await expect(secondary.getByLabel('Message for Alfred')).toHaveValue('Draft kept when floating')
  const secondaryStart = await secondary.boundingBox()

  async function dragEdge(chat: typeof main, edge: string, dx: number, dy: number) {
    const start = (await chat.boundingBox())!
    const handle = (await chat.locator(`[data-edge="${edge}"]`).boundingBox())!
    const x = handle.x + handle.width / 2
    const y = handle.y + handle.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 5 })
    await page.mouse.up()
    await expect.poll(() => chat.boundingBox()).toEqual({ ...start, x: start.x + dx, y: start.y + dy })
  }

  await dragEdge(main, 'top', 45, 35)
  await expect(main).toHaveAttribute('data-focused', 'true')
  expect(await secondary.boundingBox()).toEqual(secondaryStart)
  await dragEdge(main, 'right', 50, 0)
  await dragEdge(main, 'bottom', 0, 20)
  await dragEdge(main, 'left', -30, -20)
  // The other chat's original top edge remains reachable independently.
  await dragEdge(secondary, 'top', -10, -15)
  await expect(secondary).toHaveAttribute('data-focused', 'true')
})

test('floating title bars drag, maximize, restore default size and close without losing drafts', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Floating controls are desktop-only')
  await page.setViewportSize({ width: 1440, height: 1050 })
  await page.locator('[data-chat-column="ui-chat-0"]').getByRole('button', { name: 'Add column right', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Second workspace chat', exact: true }).click()
  const canvas = page.locator('.chat-columns')
  const main = canvas.locator('[data-chat-column="ui-chat-0"]')
  const chat = canvas.locator('[data-chat-column="ui-chat-extra"]')
  const composer = chat.getByLabel('Message for Alfred')
  await composer.fill('Draft from the floating window')
  await page.getByRole('button', { name: 'Switch to floating view', exact: true }).click()
  const title = chat.locator('.chat-float-title')
  await expect(title).toHaveText('Second workspace chat')
  const start = (await chat.boundingBox())!
  const handle = (await title.boundingBox())!
  const x = handle.x + handle.width / 2
  const y = handle.y + handle.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 50, y + 40, { steps: 5 })
  await page.mouse.up()
  const moved = { ...start, x: start.x + 50, y: start.y + 40 }
  await expect.poll(() => chat.boundingBox()).toEqual(moved)

  // Exercise size persistence independently of Chromium's native resize grip.
  await chat.evaluate((element) => {
    element.style.width = '510px'
    element.style.height = '420px'
    window.dispatchEvent(new PointerEvent('pointerup'))
  })
  await expect.poll(async () => (await chat.boundingBox())?.width).toBe(510)
  await chat.getByRole('button', { name: 'Maximize chat: Second workspace chat' }).click()
  await expect(main).toBeHidden()
  await expect(chat).toHaveAttribute('data-maximized', 'true')
  const bounds = (await canvas.boundingBox())!
  await expect.poll(() => chat.boundingBox()).toEqual({ x: bounds.x + 8, y: bounds.y + 8, width: bounds.width - 16, height: bounds.height - 16 })
  await expect(composer).toHaveValue('Draft from the floating window')

  await chat.getByRole('button', { name: 'Restore default size: Second workspace chat' }).click()
  await expect(main).toBeVisible()
  await expect.poll(() => chat.boundingBox()).toEqual(moved)
  await chat.getByRole('button', { name: 'Close floating chat: Second workspace chat' }).click()
  await expect(main).toHaveAttribute('data-floating', 'true')
  await expect(chat).toHaveCount(0)
  const addChat = page.getByRole('button', { name: 'Add floating chat', exact: true })
  await expect(addChat).toBeEnabled()
  await expect(page.locator('.chat-column-heading, .chat-float-column-close')).toHaveCount(0)
  await main.getByRole('button', { name: 'Maximize chat: Alfred UI conversation' }).click()
  await expect(main).toHaveAttribute('data-maximized', 'true')
  const addBounds = (await addChat.boundingBox())!
  expect(addBounds.width).toBeGreaterThanOrEqual(44)
  expect(addBounds.height).toBeGreaterThanOrEqual(44)
  expect(bounds.x + bounds.width - addBounds.x - addBounds.width).toBeCloseTo(12)
  expect(bounds.y + bounds.height - addBounds.y - addBounds.height).toBeCloseTo(12)
  await addChat.click()
  const option = page.getByRole('menuitem', { name: 'Second workspace chat', exact: true })
  await expect(option).toBeVisible()
  expect((await option.boundingBox())!.y).toBeLessThan(addBounds.y)
  await option.click()
  await expect(chat).toHaveAttribute('data-floating', 'true')
  await expect(chat).toHaveAttribute('data-focused', 'true')
  await expect(addChat).toBeDisabled()
  await expect(composer).toHaveValue('Draft from the floating window')
})

test('the floating chat canvas pans and zooms with the wheel without hijacking history scrolling', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Desktop floating canvas')
  await page.setViewportSize({ width: 1440, height: 1050 })
  await page.getByRole('button', { name: 'Switch to floating view', exact: true }).click()
  const canvas = page.getByLabel('Chat canvas', { exact: true })
  const chat = canvas.locator('[data-floating="true"]')
  const history = chat.locator('.messages')
  const box = async () => (await chat.boundingBox())!
  const scrollTop = () => history.evaluate(node => node.scrollTop)
  await history.hover()
  await expect.poll(scrollTop).toBeGreaterThan(0)
  const readingStart = await scrollTop()
  const initial = await box()
  await page.mouse.wheel(0, -140)
  await expect.poll(scrollTop).toBeLessThan(readingStart)
  expect(await box()).toEqual(initial)

  // The empty strip above the chat is inside the canvas, not on a scrollbar.
  await page.mouse.move(initial.x + 100, initial.y - 10)
  await page.mouse.wheel(0, 16)
  await expect.poll(async () => (await box()).y).toBe(initial.y - 16)
  await history.hover()
  const readingAfterScroll = await scrollTop()
  await page.keyboard.down('Shift')
  await page.mouse.wheel(12, 0)
  await page.keyboard.up('Shift')
  await expect.poll(async () => (await box()).x).toBe(initial.x - 12)
  expect(await scrollTop()).toBe(readingAfterScroll)

  const beforeZoom = await box()
  const anchor = { x: beforeZoom.x + 150, y: beforeZoom.y + 180 }
  await page.mouse.move(anchor.x, anchor.y)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, 100)
  await page.keyboard.up('Control')
  const reset = page.getByRole('button', { name: 'Reset zoom' })
  await expect(reset).toHaveText('82%')
  const afterZoom = await box()
  const ratio = afterZoom.width / beforeZoom.width
  expect(ratio).toBeCloseTo(Math.exp(-0.2), 3)
  expect(Math.abs(afterZoom.x + (anchor.x - beforeZoom.x) * ratio - anchor.x)).toBeLessThan(1)
  expect(Math.abs(afterZoom.y + (anchor.y - beforeZoom.y) * ratio - anchor.y)).toBeLessThan(1)

  const edge = (await chat.locator('[data-edge="top"]').boundingBox())!
  await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2)
  await page.mouse.down()
  await page.mouse.move(edge.x + edge.width / 2 + 30, edge.y + edge.height / 2 + 20, { steps: 3 })
  await page.mouse.up()
  await expect.poll(async () => Math.round((await box()).x - afterZoom.x)).toBe(30)
  await expect.poll(async () => Math.round((await box()).y - afterZoom.y)).toBe(20)

  await page.mouse.move(anchor.x, anchor.y)
  await page.keyboard.down('Meta')
  await page.mouse.wheel(0, -200)
  await page.keyboard.up('Meta')
  await expect(reset).toHaveText('122%')
  await expect.poll(async () => (await box()).width).toBeGreaterThan(beforeZoom.width)

  await reset.click()
  await expect(reset).toHaveText('100%')
  await expect.poll(async () => (await box()).width).toBe(initial.width)
  await expect(page.getByRole('button', { name: 'Return to active chat', includeHidden: true })).toHaveCount(0)
  await expect(page.locator('.chat-canvas-hint')).toHaveCount(0)
})

test('the layout control returns all floating chats to columns without losing drafts or focus', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'Floating controls are desktop-only')
  await page.getByRole('button', { name: 'Switch to floating view', exact: true }).click()
  await expect(page.locator('.workspace-chat-actions .chat-deck-toolbar')).toBeVisible()
  await expect(page.locator('.conversation-title')).toBeVisible()
  await page.locator('.sidebar').getByTitle('Second workspace chat', { exact: true }).click()
  await expect(page.locator('[data-floating="true"]')).toHaveCount(2)
  await page.locator('.sidebar').getByTitle('Second workspace chat', { exact: true }).click()
  await expect(page.locator('[data-floating="true"]')).toHaveCount(2)
  await expect(page.locator('[data-chat-column="ui-chat-extra"]')).toHaveAttribute('data-focused', 'true')
  const secondary = page.locator('[data-chat-column="ui-chat-extra"]')
  await secondary.getByRole('button', { name: 'Maximize chat: Second workspace chat' }).click()
  await secondary.getByLabel('Message for Alfred').fill('Draft from a maximized floating chat')
  await expect(page.locator('.chat-deck-navigation')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Dock chat', exact: true, includeHidden: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Switch to column view', exact: true }).click()
  await expect(page.locator('.chat-columns')).toHaveAttribute('data-canvas', 'false')
  await expect(page.locator('[data-floating="true"]')).toHaveCount(0)
  await expect(secondary).toBeVisible()
  await expect(secondary).toHaveAttribute('data-focused', 'true')
  await expect(secondary.getByLabel('Message for Alfred')).toHaveValue('Draft from a maximized floating chat')
  await expect(page.locator('[data-chat-column="ui-chat-0"]')).toBeVisible()
  await page.getByRole('button', { name: 'Switch to floating view', exact: true }).click()
  await expect(page.locator('[data-floating="true"]')).toHaveCount(2)
  await expect(secondary).toHaveAttribute('data-maximized', 'false')
  await expect(page.locator('.conversation-title')).toBeVisible()
})


test('chat layout pickers include pinned chats from other projects without duplicates', async ({ page }, testInfo) => {
  const phone = testInfo.project.name === 'phone'
  await sidebar(page)
  await page.getByRole('button', { name: 'Acme UI', exact: true }).click()
  await sidebar(page)
  if (!phone) await page.locator('.sidebar').getByTitle('Acme UI conversation', { exact: true }).hover()
  await page.getByRole('button', { name: 'Pin Acme UI conversation', exact: true }).click()
  await page.getByRole('button', { name: 'Alfred UI', exact: true }).click()
  await sidebar(page)
  if (!phone) await page.locator('.sidebar').getByTitle('Second workspace chat', { exact: true }).hover()
  await page.getByRole('button', { name: 'Pin Second workspace chat', exact: true }).click()
  if (phone) await page.locator('.sidebar').getByRole('button', { name: 'Close sidebar', exact: true }).click()
  const pinned = page.getByRole('menuitem', { name: 'Acme UI conversation', exact: true })
  const column = page.locator('[data-chat-column="ui-chat-1"]')
  async function checkMenu() {
    await expect(pinned).toHaveCount(1)
    await expect(page.getByRole('menuitem', { name: 'Second workspace chat', exact: true })).toHaveCount(1)
    await expect(page.getByRole('menuitem', { name: 'Mobile UI conversation', exact: true })).toHaveCount(0)
  }
  if (!phone) {
    await page.getByRole('button', { name: 'Switch to floating view', exact: true }).click()
    await page.getByRole('button', { name: 'Add floating chat', exact: true }).click()
    await checkMenu()
    await pinned.click()
    await expect(column).toHaveAttribute('data-floating', 'true')
    await expect(page.locator('.conversation-title')).toContainText('Acme UI conversation')
    await expect(page.locator('.breadcrumb-project')).toHaveText('Alfred UI')
    await page.getByRole('button', { name: 'Add floating chat', exact: true }).click()
    await expect(pinned).toHaveCount(0)
    await expect(page.getByRole('menuitem', { name: 'Second workspace chat', exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Switch to column view', exact: true }).click()
    await expect(column).toHaveAttribute('data-floating', 'false')
    await page.getByRole('button', { name: 'Close column: Acme UI conversation', exact: true }).click()
    await expect(column).toHaveCount(0)
  }
  await page.locator('[data-chat-column="ui-chat-0"]').getByRole('button', { name: 'Add column right', exact: true }).click()
  await checkMenu()
  await pinned.click()
  await expect(column).toHaveAttribute('data-floating', 'false')
  await expect(page.locator('.conversation-title')).toContainText('Acme UI conversation')
  await expect(page.locator('.breadcrumb-project')).toHaveText('Alfred UI')
  await column.getByRole('button', { name: 'Add column right', exact: true }).click()
  await expect(pinned).toHaveCount(0)
  await expect(page.getByRole('menuitem', { name: 'Second workspace chat', exact: true })).toBeVisible()
})

test('hide sidebar closes immediately and transfers focus without an outside click', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'Desktop hover sidebar only')
  const sidebar = page.locator('#workspace-sidebar > .sidebar')
  const opener = page.locator('.workspace-header .desktop-sidebar-toggle button')
  for (const keyboard of [false, true]) {
    const hide = page.locator('.sidebar-edge').getByRole('button', { name: 'Hide sidebar', exact: true })
    if (keyboard) {
      await hide.focus()
      await page.keyboard.press('Enter')
    } else {
      const resizer = page.getByRole('separator', { name: 'Resize sidebar', exact: true })
      await page.mouse.move(600, 100)
      await expect(hide.locator('..')).toHaveCSS('opacity', '0')
      const edge = await resizer.boundingBox()
      expect(edge).not.toBeNull()
      await page.mouse.move(edge!.x + edge!.width / 2, edge!.y + 100)
      await expect(hide.locator('..')).toHaveCSS('opacity', '1')
      const button = await hide.boundingBox()
      expect(button).not.toBeNull()
      expect(Math.abs(button!.y + button!.height / 2 - (edge!.y + edge!.height / 2))).toBeLessThan(1)
      expect(Math.abs(button!.x + button!.width / 2 - (edge!.x + edge!.width / 2))).toBeLessThan(1)
      const width = await resizer.getAttribute('aria-valuenow')
      await hide.click()
      await expect(page.locator('.sidebar-resizer')).toHaveAttribute('aria-valuenow', width!)
    }
    // Keep the pointer at the click position: no outside click or mouse move.
    await expect(sidebar).toBeHidden()
    await expect(opener).toBeFocused()
    await expect(opener).toHaveAttribute('aria-expanded', 'false')
    await page.mouse.move(600, 100)
    const edge = await page.locator('#workspace-sidebar').boundingBox()
    expect(edge).not.toBeNull()
    await page.mouse.move(edge!.x + 2, edge!.y + 100)
    await expect(sidebar).toBeVisible()
    await page.mouse.move(600, 100)
    await expect(sidebar).toBeHidden()
    await opener.press('Enter')
    await expect(sidebar).toBeVisible()
  }
})

test('named workspace appears in the same dock as projects and survives reload', async ({ page }) => {
  await sidebar(page)
  const dock = page.getByRole('navigation', { name: 'Spaces', exact: true })
  const workspace = dock.getByRole('button', { name: 'Workspace: Tienda', exact: true })
  const panel = page.getByRole('region', { name: 'Tienda', exact: true })
  await page.getByRole('button', { name: 'Add space', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Create workspace' }).click()
  const name = dialog.getByRole('textbox', { name: 'Workspace name' })
  const save = dialog.getByRole('button', { name: 'Save' })
  await expect(name).toBeFocused()
  await expect(save).toBeDisabled()
  await name.fill('Tienda')
  await dialog.getByText('Alfred UI', { exact: true }).click()
  await expect(dialog.getByRole('checkbox', { name: 'Alfred UI' })).toBeChecked()
  await dialog.getByRole('checkbox', { name: 'Acme UI' }).check()
  await name.press('Enter')
  await expect(dock.getByRole('button', { name: 'Alfred UI', exact: true })).toBeVisible()
  await expect(workspace).toBeInViewport()
  await expect(workspace).toHaveAttribute('aria-expanded', 'true')
  await expect(panel).toBeVisible()
  await expect(panel.locator('[aria-pressed="true"]')).toHaveCount(0)
  await expect(page.locator('.workspace-breadcrumb')).toHaveText('Tienda')
  await page.reload()
  await expect(page.locator('.start-screen')).toBeVisible()
  await sidebar(page)
  const project = dock.getByRole('button', { name: 'Alfred UI', exact: true })
  await project.press('End')
  await expect(workspace).toBeFocused()
  await workspace.press('Enter')
  await expect(workspace).toHaveAttribute('aria-expanded', 'true')
  await expect(panel.getByRole('button', { name: 'Alfred UI' })).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Mobile UI' })).toHaveCount(0)
  await panel.getByRole('button', { name: 'Acme UI' }).click()
  await sidebar(page)
  await expect(page.locator('.project-heading')).toContainText('Acme UI')
  await expect(page.locator('.workspace-breadcrumb')).toContainText('Acme UI')
  await expect(workspace).toHaveAttribute('aria-expanded', 'false')
  await expect(panel).toHaveCount(0)
  await project.click()
  await sidebar(page)
  await expect(workspace).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('.project-heading')).toContainText('Alfred UI')
})


test('workspace editor is centered at 320px with spaced actions and accessible shortcuts', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await sidebar(page)
  await page.getByRole('button', { name: 'Add space', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Create workspace' }).click()
  const create = page.getByRole('dialog', { name: 'Create workspace' })
  await create.getByRole('textbox').fill('Tienda')
  await create.getByRole('checkbox', { name: 'Alfred UI' }).check()
  await create.getByRole('button', { name: 'Save' }).click()

  const open = page.getByRole('button', { name: 'Edit workspace' })
  await open.click()
  const dialog = page.getByRole('dialog', { name: 'Edit workspace' })
  const name = dialog.getByRole('textbox', { name: 'Workspace name' })
  const project = dialog.getByRole('checkbox', { name: 'Alfred UI' })
  const cancel = dialog.getByRole('button', { name: 'Cancel' })
  const save = dialog.getByRole('button', { name: 'Save' })
  await expect(project).toBeChecked()
  await expect(cancel).toHaveAttribute('aria-keyshortcuts', 'Backspace')
  await expect(save).toHaveAttribute('aria-keyshortcuts', 'Enter')
  const modal = (await dialog.boundingBox())!
  expect(modal.x).toBeGreaterThanOrEqual(12)
  expect(Math.abs(modal.x + modal.width / 2 - 160)).toBeLessThan(1)
  expect(Math.abs(modal.y + modal.height / 2 - 360)).toBeLessThan(1)
  expect(await dialog.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0)
  expect((await dialog.locator('.project-group-option').first().boundingBox())!.height).toBeGreaterThanOrEqual(44)
  const cancelBox = (await cancel.boundingBox())!
  const saveBox = (await save.boundingBox())!
  const gap = saveBox.y >= cancelBox.y + cancelBox.height
    ? saveBox.y - cancelBox.y - cancelBox.height
    : saveBox.x - cancelBox.x - cancelBox.width
  expect(gap).toBeGreaterThanOrEqual(8)

  await name.press('End')
  await name.press('Backspace')
  await expect(name).toHaveValue('Tiend')
  await project.press('Space')
  await expect(project).not.toBeChecked()
  await project.press('Backspace')
  await expect(dialog).toBeHidden()
  await expect(open).toBeFocused()
  await open.click()
  await expect(name).toHaveValue('Tienda')
  await expect(project).toBeChecked()
  await name.press('Escape')
  await expect(dialog).toBeHidden()
  await open.click()
  await name.fill('Tienda nueva')
  await project.press('Space')
  await dialog.getByRole('checkbox', { name: 'Acme UI' }).check()
  await name.press('Enter')
  const updated = page.getByRole('region', { name: 'Tienda nueva' })
  await expect(updated.getByRole('button', { name: 'Acme UI' })).toBeVisible()
  await expect(updated.getByRole('button', { name: 'Alfred UI' })).toHaveCount(0)
})


test('workspace conversations use all members without a project prompt and remain separate from project chats', async ({ page }) => {
  const groupId = '3d795efd-1a63-405e-91c3-4c12d4568d7a'
  // A fulfilled Playwright SSE route closes immediately. Keep this fixture's
  // state stream open so the create control can be used while connected.
  await page.addInitScript(() => {
    class FixtureEvents extends EventTarget {
      private controller = new AbortController()
      constructor() {
        super()
        const { signal } = this.controller
        void fetch('/api/state', { signal }).then(response => response.text()).then(data => {
          if (!signal.aborted) this.dispatchEvent(new MessageEvent('state', { data, lastEventId: '1' }))
        }).catch(() => {})
      }
      close() { this.controller.abort() }
    }
    Object.defineProperty(window, 'EventSource', { value: FixtureEvents })
  })
  const fixture: PublicState = await page.evaluate(async () => (await fetch('/api/state')).json())
  await page.evaluate((id) => localStorage.setItem('alfred.projectGroups.v1', JSON.stringify([
    { id, name: 'Tienda', members: ['ui-project-0', 'ui-project-1', 'ui-removed-project'], memberNames: { 'ui-removed-project': 'Closed UI' } },
  ])), groupId)
  const projectIds = fixture.projects.slice(0, 2).map(({ id }) => id)
  await page.route('**/api/state', (route) => route.fulfill({ json: fixture }))
  const legacyChat = { ...fixture.conversations[1], id: 'ui-group-legacy', title: 'Tienda design', workspaceGroupId: groupId, workspaceProjectIds: projectIds, messages: [] }
  fixture.conversations.push(legacyChat)
  const chat = { ...fixture.conversations[0], id: 'ui-group-chat', title: 'Tienda planning', workspaceGroupId: groupId, workspaceProjectIds: projectIds, messages: [] }
  await page.route('**/api/conversations', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ workspaceGroupId: groupId, projectIds })
    fixture.conversations.push(chat)
    await route.fulfill({ json: chat })
  })
  await page.reload()
  const side = page.locator('.sidebar')
  const dock = side.getByRole('navigation', { name: 'Spaces', exact: true })
  const workspace = dock.getByRole('button', { name: 'Workspace: Tienda', exact: true })
  const rows = side.getByRole('navigation', { name: 'Conversations', exact: true })
  await sidebar(page)
  await workspace.click()
  await expect(rows.getByTitle('Alfred UI conversation')).toHaveCount(0)
  await expect(rows.getByTitle(legacyChat.title)).toBeVisible()
  const picker = side.getByRole('region', { name: 'Tienda', exact: true })
  await expect(picker.locator('[aria-pressed="true"]')).toHaveCount(0)
  const unavailable = picker.getByRole('button', { name: 'Closed UI' })
  await expect(unavailable).toBeDisabled()
  await unavailable.focus()
  await expect(picker.getByRole('tooltip')).toBeVisible()
  await expect(unavailable).toHaveAccessibleDescription('This project is not open in Alfred Workspace.')
  await page.keyboard.press('Enter')
  await expect(workspace).toHaveAttribute('aria-expanded', 'true')
  if (!await page.getByRole('button', { name: 'Open spaces', exact: true }).isVisible()) {
    await picker.getByRole('button', { name: 'Acme UI' }).hover()
    await unavailable.hover()
    await expect(picker.getByRole('tooltip')).toBeVisible()
  }
  await side.getByRole('button', { name: 'New conversation', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.conversation-title')).toHaveText(chat.title)
  await sidebar(page)
  await expect(rows.getByTitle(chat.title)).toBeVisible()
  await expect(rows.getByTitle(legacyChat.title)).toBeVisible()
  await expect(rows.getByTitle(legacyChat.title).locator('.conversation-status')).toHaveCount(0)
  await rows.getByTitle(legacyChat.title).click()
  await expect(page.locator('.conversation-title')).toHaveText(legacyChat.title)
  await sidebar(page)
  await rows.getByTitle(chat.title).click()
  await expect(page.locator('.conversation-title')).toHaveText(chat.title)
  await sidebar(page)
  await picker.getByRole('button', { name: 'Acme UI', exact: true }).click()
  await sidebar(page)
  await expect(rows.getByTitle('Acme UI conversation')).toBeVisible()
  await expect(rows.getByTitle(chat.title)).toHaveCount(0)
  await expect(rows.getByTitle(legacyChat.title)).toHaveCount(0)
  await workspace.click()
  await rows.getByTitle(chat.title).click()
  await expect(page.locator('.conversation-title')).toHaveText(chat.title)
  await page.reload()
  await expect(page.locator('.conversation-title')).toHaveText(chat.title)
  await sidebar(page)
  await expect(workspace).toHaveAttribute('aria-expanded', 'true')
})
