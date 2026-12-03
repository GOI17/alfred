import { workspaceAction } from './workspace-action.js'
import { test, expect, type Page } from '@playwright/test'
import { mkdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { gitFixture } from './fixtures.js'

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => { localStorage.setItem('alfred.notifications.prompted', 'true'); localStorage.setItem('alfred.language', 'en') })
})

test('native selection cancellation keeps projects unchanged and remote errors stay visible', async ({
  page,
}, testInfo) => {
  await page.goto('/')
  await page.getByLabel('Connection code').fill('alfred-e2e-only')
  await page.getByRole('button', { name: 'Enter my workspace' }).click()
  await expect(page.getByRole('button', { name: 'Enter my workspace' })).toHaveCount(0)
  const stateResponse = await page.request.get('/api/state')
  expect(stateResponse.ok()).toBe(true)
  const before = await stateResponse.json()
  expect(Array.isArray(before.projects)).toBe(true)
  let selections = 0
  await page.route('**/api/projects/pick', async (route) => {
    selections++
    await route.fulfill(
      selections === 1
        ? { json: { project: null } }
        : {
            status: 403,
            json: {
              error: 'Add projects from localhost on the computer running Alfred.',
            },
          },
    )
  })
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (testInfo.project.name === 'phone')
      await page.getByRole('button', { name: 'Open spaces' }).click()
    await page.locator('.sidebar').getByRole('button', { name: 'Add space', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Add project' }).click()
    await expect.poll(() => selections).toBe(attempt)
    await expect(page.getByRole('status')).toHaveCount(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }
  await expect(page.getByRole('alert')).toContainText('Add projects from localhost')
  expect((await (await page.request.get('/api/state')).json()).projects).toEqual(before.projects)
})

async function selectFolder(page: Page, path: string) {
  await page.route('**/api/projects/pick', async (route) => {
    const response = await page.request.post('/api/projects', { data: { path } })
    expect(response.ok()).toBe(true)
    await route.fulfill({ json: { project: await response.json() } })
  })
  const response = page.waitForResponse('**/api/projects/pick')
  await page.locator('.sidebar').getByRole('button', { name: 'Add space', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Add project' }).click()
  await response
  await expect(page.getByRole('status')).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

test('project, native chat, panels, worktrees and mobile navigation', async ({
  page,
}, testInfo) => {
  const files = await gitFixture()
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  let projectId = ''
  let observer: Page | undefined
  try {
    if (testInfo.project.name === 'phone')
      await page.addInitScript(() =>
        Object.defineProperty(crypto, 'randomUUID', { value: undefined }),
      )
    await page.goto('/')
    await page.getByLabel('Connection code').fill('alfred-e2e-only')
    await page.getByRole('button', { name: 'Enter my workspace' }).click()
    const mobile = testInfo.project.name === 'phone'
    async function sidebar() {
      if (mobile) await page.getByRole('button', { name: 'Open spaces' }).click()
    }
    await sidebar()
    await selectFolder(page, files.repository)
    const state = await (await page.request.get('/api/state')).json()
    projectId = state.projects.find((item: { path: string }) => item.path === files.repository).id
    expect(state.projects.find((item: { id: string }) => item.id === projectId).name).toBe(
      'project with spaces',
    )
    await page.getByRole('button', { name: 'New conversation', exact: true }).first().click()
    await expect(page.getByRole('heading', { name: 'What shall we build today?' })).toBeVisible()
    await page.getByRole('button', { name: 'Explore this project' }).click()
    await expect(page.getByLabel('Message for Alfred')).toHaveValue('Explore this project')
    await page.getByRole('button', { name: 'Send message', exact: true }).click()
    await expect(page.getByRole('main', { name: 'Settings', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Continue with ChatGPT' })).toBeVisible()
    await page.getByRole('button', { name: 'Back to workspace', exact: true }).click()
    if (!mobile) {
      await page.getByRole('button', { name: 'Terminal', exact: true }).click()
      await expect(page.getByText('Shared session')).toBeVisible()
    }
    await workspaceAction(page, 'Delegated work')
    await expect(page.getByRole('heading', { name: 'All caught up' })).toBeVisible()
    await page.getByRole('button', { name: 'Git details', exact: true }).click()
    await expect(page.getByText('No local changes.', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: /The first idea/ })).toBeVisible()
    await page.getByRole('button', { name: /The first idea/ }).click()
    await expect(page.getByText('+hello', { exact: true })).toBeVisible()
    if (mobile) await page.getByRole('button', { name: 'Hide Delegated work', exact: true }).click()
    await expect(page.getByLabel('Message for Alfred')).toHaveValue('Explore this project')
    if (mobile) await workspaceAction(page, 'Delegated work')
    await page.screenshot({ path: testInfo.outputPath('workspace.png') })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    observer = await page.context().newPage()
    await observer.goto('/')
    await observer.locator('.workspace-picker > summary').click()
    await expect(
      observer.getByRole('button', { name: 'New worktree', exact: true }),
    ).toBeVisible()
    await page.locator('.workspace-picker > summary').click()
    await page.getByRole('button', { name: 'New worktree', exact: true }).click()
    await page.getByLabel('New branch name').fill('feature/phone')
    await page.getByRole('button', { name: 'Create worktree', exact: true }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'What shall we build today?' })).toBeVisible()
    await expect(observer.getByRole('button', { name: 'feature/phone', exact: true })).toBeVisible()
    await page.locator('.workspace-picker > summary').click()
    await page.getByRole('button', { name: 'Delete worktree feature/phone', exact: true }).click()
    await page.getByRole('button', { name: 'Confirm deletion' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(
      page.getByRole('button', { name: 'Delete worktree feature/phone', exact: true }),
    ).toHaveCount(0)
    await expect(observer.getByRole('button', { name: 'feature/phone', exact: true })).toHaveCount(
      0,
    )
    expect(errors).toEqual([])
  } finally {
    await observer?.close()
    if (projectId) await page.request.delete(`/api/projects/${projectId}`)
    await rm(files.root, { recursive: true, force: true })
  }
})

test('minimized terminal keeps its tab bar and receives output without reconnecting', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Terminal is a desktop workspace tool')
  const project = { id: 'project', name: 'Terminal fixture', path: '/fixture', kind: 'folder', createdAt: '' }
  const conversation = {
    id: 'conversation', projectId: project.id, workspacePath: project.path, title: 'Terminal fixture', createdAt: '', messages: [],
    layout: { type: 'split', id: 'root', direction: 'column', ratio: 0.5, children: [
      { type: 'pane', kind: 'chat', id: 'chat' }, { type: 'pane', kind: 'terminal', id: 'shell' },
    ] },
  }
  await page.addInitScript(() => {
    localStorage.setItem('alfred.project', 'project')
    localStorage.setItem('alfred.conversation', 'conversation')
  })
  const state = { projects: [project], conversations: [conversation], worktreeVersion: 0, agents: {}, providers: [], chatgpt: { accounts: [] } }
  await page.route('**/api/state', route => route.fulfill({ json: state }))
  await page.route('**/api/events?incremental=1', route => route.fulfill({
    contentType: 'text/event-stream',
    body: `id: 1\nevent: state\ndata: ${JSON.stringify(state)}\n\n`,
  }))
  await page.route('**/api/projects/project/worktrees', route => route.fulfill({
    json: [{ path: project.path, branch: '', main: true, locked: false }],
  }))
  let session: import('@playwright/test').WebSocketRoute | undefined
  let connections = 0
  await page.routeWebSocket('**/api/conversations/conversation/terminal/shell', socket => {
    session = socket
    connections++
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Terminal', exact: true }).click()
  const dock = page.getByRole('region', { name: 'Terminal', exact: true })
  const panel = dock.locator('[role="tabpanel"]')
  await expect(panel.getByText('Shared session')).toBeVisible()
  await dock.getByRole('button', { name: 'Maximize Terminal' }).click()
  await dock.getByRole('button', { name: 'Minimize Terminal' }).click()
  await expect(panel).toBeHidden()
  await expect(panel).toHaveCount(1)
  await expect(dock.getByRole('button', { name: 'Expand Terminal' })).toHaveAttribute('aria-expanded', 'false')
  await expect(dock.getByRole('button', { name: 'New terminal tab' })).toBeVisible()
  await expect(page.getByLabel('Message for Alfred')).toBeVisible()
  expect(await dock.evaluate(el => el.clientHeight)).toBe(await dock.locator('.tool-dock-heading').evaluate(el => Math.round(el.getBoundingClientRect().height)))

  const tab = (await dock.getByRole('tab', { name: 'Terminal 1' }).boundingBox())!
  const close = (await dock.getByRole('button', { name: 'Close terminal 1' }).boundingBox())!
  expect(close.width).toBeGreaterThanOrEqual(36)
  expect(close.height).toBeGreaterThanOrEqual(36)
  expect(close.x - (tab.x + tab.width)).toBeGreaterThanOrEqual(6)
  const controls = await dock.locator('.tool-dock-heading > button, .tool-dock-actions > button').evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect()))
  expect(controls).toHaveLength(3)
  for (let i = 1; i < controls.length; i++) expect(controls[i].left - controls[i - 1].right).toBeGreaterThanOrEqual(6)

  session!.send(JSON.stringify({ type: 'output', data: 'Output received while minimized' }))
  await dock.getByRole('tab', { name: 'Terminal 1' }).click()
  await expect(panel).toBeVisible()
  await expect(panel.locator('.xterm-rows')).toContainText('Output received while minimized')
  expect(connections).toBe(1)
})

test('adds and removes an ordinary folder without deleting its files', async ({
  page,
}, testInfo) => {
  const files = await gitFixture()
  const folder = join(files.root, 'plain folder')
  await mkdir(folder)
  let id = ''
  try {
    await page.goto('/')
    await page.getByLabel('Connection code').fill('alfred-e2e-only')
    await page.getByRole('button', { name: 'Enter my workspace' }).click()
    if (testInfo.project.name === 'phone')
      await page.getByRole('button', { name: 'Open spaces' }).click()
    await selectFolder(page, folder)
    const state = await (await page.request.get('/api/state')).json()
    id = state.projects.find((item: { path: string }) => item.path === folder).id
    if (testInfo.project.name === 'phone')
      await page.getByRole('button', { name: 'Open spaces' }).click()
    await expect(page.getByRole('button', { name: 'plain folder', exact: true })).toBeVisible()
    if (testInfo.project.name === 'phone')
      await page.locator('.sidebar').getByRole('button', { name: 'Close sidebar', exact: true }).click()
    await page.locator('.workspace-picker > summary').click()
    await expect(page.getByRole('button', { name: 'New worktree' })).toHaveCount(0)
    await page.locator('.workspace-picker > summary').click()
    if (testInfo.project.name === 'phone')
      await page.getByRole('button', { name: 'Open spaces' }).click()
    await page.getByRole('button', { name: 'Project actions', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Remove project', exact: true }).click()
    await page.getByRole('button', { name: 'Confirm deletion' }).click()
    await expect(page.getByRole('button', { name: 'plain folder', exact: true })).toHaveCount(0)
    expect((await stat(folder)).isDirectory()).toBe(true)
  } finally {
    if (id) await page.request.delete(`/api/projects/${id}`)
    await rm(files.root, { recursive: true, force: true })
  }
})
