import { expect, test } from '@playwright/test'
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('alfred.language', 'es'))
  await page.route('**/api/projects/p/worktrees', route => route.fulfill({ json: [{ branch: 'busqueda', path: '/trees/busqueda', main: false, locked: false }] }))
  await page.route('**/api/conversations/c/files?*', route => route.fulfill({ json: { files: ['busqueda.ts'], truncated: false } }))
  await page.goto('/tests/workspace-search.html')
})
test('groups results by context and opens exact message using keyboard', async ({ page }) => {
  const input = page.getByRole('combobox', { name: 'Buscar en el espacio' })
  await input.fill('busqueda')
  const list = page.getByRole('listbox')
  for (const name of ['Conversaciones', 'Mensajes', 'Worktrees', 'Archivos (chat activo)']) await expect(list.getByRole('group', { name, exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Mensajes', exact: true }).click()
  await expect(page.getByRole('option')).toHaveCount(1)
  await input.press('Enter')
  await expect(page.locator('output')).toContainText('"messageId":"m"')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})
test('search filters retain spacing when they wrap', async ({ page }) => {
  const filters = page.locator('.workspace-search-filters')
  await expect(filters).toHaveCSS('column-gap', '8px')
  await expect(filters).toHaveCSS('row-gap', '8px')
  expect(await filters.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
})

test('search result context has readable text and space below the title', async ({ page }) => {
  await page.getByRole('combobox').fill('contextual')
  const context = page.getByRole('option').locator('small')
  await expect(context).not.toBeEmpty()
  await expect(context).toHaveCSS('font-size', '12px')
  await expect(context).toHaveCSS('margin-top', '4px')
})
test('worktree selection retains path, and empty search stays within viewport', async ({ page }) => {
  await page.getByRole('button', { name: 'Worktrees', exact: true }).click()
  const input = page.getByRole('combobox')
  await input.fill('missing-result')
  await expect(page.getByRole('dialog').getByRole('status')).toContainText('No se encontraron resultados.')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await input.fill('trees')
  await expect(page.getByRole('option')).toHaveCount(1)
  await input.press('ArrowDown'); await input.press('Enter')
  await expect(page.locator('output')).toContainText('"path":"/trees/busqueda"')
})
test('partial worktree failure does not suppress conversations and Escape dismisses', async ({ page }) => {
  await page.route('**/api/projects/p/worktrees', route => route.fulfill({ status: 500, json: { error: 'unavailable' } }))
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('No se pudieron cargar algunos worktrees.')
  await page.getByRole('combobox').fill('contextual')
  await expect(page.getByRole('listbox').getByRole('group', { name: 'Conversaciones', exact: true })).toBeVisible()
  await page.getByRole('combobox').press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('app opens search with Cmd+P and Ctrl+P and navigates to another conversation message', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('alfred.notifications.prompted', 'true')
    localStorage.setItem('alfred.project', 'p')
    localStorage.setItem('alfred.conversation', 'first')
  })
  const conversation = (id: string, text: string) => ({ id, projectId: 'p', workspacePath: '/repo', title: id, createdAt: '', layout: { type: 'pane', kind: 'chat', id: `pane-${id}` }, messages: [{ id: `message-${id}`, role: 'user', text, notes: [], createdAt: '' }] })
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/state') return route.fulfill({ json: {
      worktreeVersion: 0, projects: [{ id: 'p', name: 'Espacio A', path: '/repo', kind: 'git', createdAt: '' }],
      conversations: [conversation('first', 'Mensaje inicial'), conversation('second', 'Coincidencia única destino')],
      agents: {}, providers: [], chatgpt: { accounts: [] },
    } })
    if (path.endsWith('/worktrees')) return route.fulfill({ json: [{ branch: 'main', path: '/repo', main: true, locked: false }] })
    if (path.endsWith('/files')) return route.fulfill({ json: { files: [], truncated: false } })
    return route.fulfill({ status: 503, json: { error: 'Unavailable in search test' } })
  })
  await page.goto('/tests/workspace-search.html?app')
  await expect(page.locator('[data-message-id="message-first"]')).toBeVisible()
  await expect(page.locator('[role="dialog"]')).toHaveCount(0)
  await page.keyboard.press('Meta+p')
  const input = page.getByRole('combobox', { name: 'Buscar en el espacio' })
  await expect(input).toBeFocused()
  await input.fill('Coincidencia única')
  await expect(page.getByRole('option')).toHaveCount(1)
  await input.press('Enter')
  await expect(page.locator('[data-message-id="message-second"]')).toBeFocused()
  await expect.poll(() => page.evaluate(() => localStorage.getItem('alfred.conversation'))).toBe('second')
  await page.keyboard.press('Control+p')
  await expect(input).toBeFocused()
  await input.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})


test('long project and conversation names wrap without relying on hover', async ({ page, isMobile }) => {
  const name = `Proyecto ${'muy-largo-'.repeat(12)}sin-recortes`
  const title = `Conversación ${'muy-larga-'.repeat(12)}sin-recortes`
  await page.route('**/api/state', route => route.fulfill({ json: {
    worktreeVersion: 0, projects: [{ id: 'p', name, path: '/repo', kind: 'folder', createdAt: '' }],
    conversations: [{ id: 'c', projectId: 'p', workspacePath: '/repo', title, createdAt: '', layout: { type: 'pane', kind: 'chat', id: 'pane' }, messages: [] }],
    agents: {}, providers: [], chatgpt: { accounts: [] },
  } }))
  await page.addInitScript(() => {
    localStorage.setItem('alfred.project', 'p')
    localStorage.setItem('alfred.conversation', 'c')
    localStorage.setItem('alfred.notifications.prompted', 'true')
  })
  await page.setViewportSize({ width: isMobile ? 320 : 900, height: 720 })
  await page.goto('/tests/workspace-search.html?app')
  const assertWrapped = async (selector: string, text: string) => {
    const label = page.locator(selector)
    await expect(label).toBeVisible()
    await expect(label).toHaveText(text)
    expect(await label.evaluate(element => {
      const range = document.createRange()
      range.selectNodeContents(element)
      const rows = Array.from(range.getClientRects())
      const bounds = element.getBoundingClientRect()
      return rows.length > 1 && rows.every(row => row.left >= bounds.left - 1 && row.right <= bounds.right + 1 && row.bottom <= bounds.bottom + 1)
    })).toBe(true)
  }
  await assertWrapped('.breadcrumb-project', name)
  await assertWrapped('.conversation-title > span', title)
  await page.getByRole('button', { name: isMobile ? 'Abrir espacios' : 'Mostrar barra lateral', exact: true }).click()
  await assertWrapped('.space-overview-trigger > span', name)
  await assertWrapped('.conversation-summary > span', title)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('reopening search reuses the worktree list', async ({ page }) => {
  const filter = page.getByRole('button', { name: 'Worktrees', exact: true })
  await filter.click()
  await expect(page.getByRole('option', { name: /busqueda/ })).toBeVisible()

  let requests = 0
  await page.route('**/api/projects/p/worktrees', route => {
    requests++
    return route.fulfill({ json: [{ branch: 'cache-tree', path: '/trees/cache-tree', main: false, locked: false }] })
  })
  await page.reload()
  const input = page.getByRole('combobox')
  const result = page.getByRole('option', { name: /cache-tree/ })
  await filter.click()
  await expect(result).toBeVisible()
  await input.press('Escape')
  await page.getByRole('button', { name: 'Buscar', exact: true }).click()
  await filter.click()
  await expect(result).toBeVisible()
  expect(requests).toBe(1)
})
