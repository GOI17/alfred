import { expect, test } from '@playwright/test'

test('shared responsive Workspace stays autonomous and requires explicit approval', async ({ page, context, baseURL }) => {
  let calls = 0
  const daemonCalls: string[] = []
  const pageErrors: string[] = []
  page.on('pageerror', error => pageErrors.push(error.message))
  // Capacitor loads its built resource files without a network connection.
  await page.route(`${baseURL}/**`, async route => {
    const path = new URL(route.request().url()).pathname
    if (path !== '/' && !/^\/assets\/[A-Za-z0-9_.-]+$/.test(path)) return route.fallback()
    await route.fulfill({ path: path === '/' ? 'dist/index.html' : `dist${path}` })
  })
  await page.route('**/api/**', route => { daemonCalls.push(route.request().url()); return route.abort() })
  await page.route('https://api.openai.com/v1/chat/completions', async route => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type' }
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    const messages = route.request().postDataJSON().messages
    const sent = messages.at(-1).content
    calls++
    if (calls === 1) expect(sent).toBe('Hola')
    else expect(JSON.parse(sent).document).toEqual({ name: 'demo.txt', text: 'Original\n' })
    await route.fulfill({ headers, json: { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ answer: calls === 1 ? 'Sin adjunto.' : 'Cambio preparado.', replacement: 'Aprobado\n' }) } }] } })
  })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const files = async () => { await button('Workspace actions').click(); await button('Files').click() }
  await page.goto('/')
  await expect(page.locator('.workspace-header-unified')).toBeVisible()
  await button('Add space').click()
  await page.getByLabel('Project name').fill('Prueba móvil')
  await button('Create project').click()
  await button('New conversation').click()
  const message = page.getByLabel('Message for Alfred')
  await expect(message).toBeVisible()
  await files()
  await page.getByLabel('Import text file').setInputFiles({ name: 'demo.txt', mimeType: 'text/plain', buffer: Buffer.from('Original\n') })
  const document = page.locator('.cm-content[aria-label="demo.txt"]')
  await expect(document).toContainText('Original')
  await button('Hide Files').click()
  await button('Open spaces').click()
  await button('Settings').click()
  await page.getByLabel('API key', { exact: true }).fill('sk-test_000000000000000000000')
  await button('Save connection').click()
  await expect(page.getByText('Connection saved.', { exact: false })).toBeVisible()
  await button('Back to workspace').click()
  await message.fill('Hola'); await button('Send message').click()
  await expect(page.getByText('Sin adjunto.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Review changes' })).toHaveCount(0)
  await files(); await button('demo.txt').click(); await button('Attach to chat').click()
  await expect(page.getByText('Sending shares this file', { exact: false })).toBeVisible()
  await message.fill('Cambia la primera línea'); await button('Send message').click()
  await expect(page.getByRole('region', { name: 'Differences' })).toContainText('+ Aprobado')
  await files(); await button('demo.txt').click(); await expect(document).toContainText('Original')
  await button('Hide Files').click()
  await context.setOffline(true)
  await expect(page.getByText('Offline. Your files', { exact: false })).toBeVisible()
  await button('Approve write').click()
  await expect(page.getByRole('region', { name: 'Review changes' })).toHaveCount(0)
  await files(); await button('demo.txt').click(); await expect(document).toContainText('Aprobado')
  await document.fill('Editado sin red'); await button('Save file').click()
  await expect(button('Save file')).toBeDisabled()
  await button('Hide Files').click()
  await message.fill('No debe salir'); await expect(button('Send message')).toBeDisabled()
  await page.reload()
  await expect(page.getByText('Cambio preparado.')).toBeVisible()
  await files(); await button('demo.txt').click(); await expect(document).toContainText('Editado sin red')
  expect(calls).toBe(2)
  expect(daemonCalls).toEqual([])
  expect(pageErrors).toEqual([])
})
