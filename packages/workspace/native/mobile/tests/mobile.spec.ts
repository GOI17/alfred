import { expect, test } from '@playwright/test'

const key = 'sk-test_000000000000000000000'

test('import, permission, proposal, approval, history and local editing offline', async ({ page, context }) => {
  let calls = 0
  await page.route('https://api.openai.com/v1/chat/completions', async route => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type' } }); return
    }
    const messages = route.request().postDataJSON().messages
    const sent = messages.at(-1).content
    calls++
    if (calls === 1) expect(sent).toBe('Hola')
    else expect(JSON.parse(sent).document).toEqual({ name: 'demo.txt', text: 'Original\n' })
    await route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ answer: calls === 1 ? 'Sin adjunto.' : 'Cambio preparado.', replacement: 'Aprobado\n' }) } }] } })
  })
  await page.goto('/')
  await page.getByLabel('Nuevo proyecto').fill('Prueba móvil')
  await page.getByRole('button', { name: 'Crear' }).click()
  await page.getByLabel('Importar copia').setInputFiles({ name: 'demo.txt', mimeType: 'text/plain', buffer: Buffer.from('Original\n') })
  await expect(page.getByLabel('Contenido de demo.txt')).toHaveValue('Original\n')
  await page.getByRole('button', { name: 'Ajustes', exact: true }).click()
  await page.getByLabel('Clave de OpenAI').fill(key)
  await page.getByRole('button', { name: 'Guardar ajustes' }).click()
  await expect(page.getByRole('status')).toHaveText('Ajustes guardados.')
  await page.getByRole('button', { name: 'Chat', exact: true }).click()
  await page.getByLabel('Mensaje', { exact: true }).fill('Hola')
  await page.getByRole('button', { name: 'Enviar' }).click()
  await expect(page.getByText('Sin adjunto.')).toBeVisible()
  await expect(page.getByText('Revisar cambio')).toHaveCount(0)
  await page.getByLabel('Mensaje', { exact: true }).fill('Cambia la primera línea')
  await page.getByLabel('Adjuntar demo.txt').check()
  await page.getByRole('button', { name: 'Enviar' }).click()
  await expect(page.getByText('Revisar cambio')).toBeVisible()
  await page.getByRole('button', { name: 'Archivos', exact: true }).click()
  await expect(page.getByLabel('Contenido de demo.txt')).toHaveValue('Original\n')
  await page.getByRole('button', { name: 'Chat', exact: true }).click()
  await page.getByText('Revisar cambio').click()
  await expect(page.getByLabel('Diferencias')).toContainText('Aprobado')
  await page.getByRole('button', { name: 'Aplicar cambio' }).click()
  await expect(page.getByText('Cambio aplicado al archivo local.')).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('Contenido de demo.txt')).toHaveValue('Aprobado\n')
  await context.setOffline(true)
  await expect(page.getByText(/Sin conexión/)).toBeVisible()
  await page.getByLabel('Contenido de demo.txt').fill('Editado sin red')
  await page.getByRole('button', { name: 'Guardar archivo' }).click()
  await expect(page.getByRole('status')).toHaveText('Archivo guardado.')
  await page.getByRole('button', { name: 'Chat', exact: true }).click()
  await expect(page.getByText('Cambio preparado.')).toBeVisible()
  await page.getByLabel('Mensaje', { exact: true }).fill('No debe salir')
  await expect(page.getByRole('button', { name: 'Enviar' })).toBeDisabled()
  expect(calls).toBe(2)
})
