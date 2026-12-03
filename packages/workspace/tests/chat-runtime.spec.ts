import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('alfred.language', 'es'))
  await page.route('**/api/**', route => route.fulfill({ json: {} }))
  await page.goto('/tests/chat-runtime.html')
})

test('chat attachments open inline and only download on request', async ({ page }) => {
  const downloads: string[] = []
  page.on('download', download => downloads.push(download.suggestedFilename()))
  await page.getByRole('button', { name: 'Cargar adjuntos' }).click()
  const imageTrigger = page.getByRole('button', { name: 'Ver: imagen.gif' })
  await imageTrigger.click()
  const imageDialog = page.getByRole('dialog', { name: 'imagen.gif' })
  const image = imageDialog.getByRole('img', { name: 'imagen.gif' })
  await expect(image).toBeVisible()
  await expect(image).toHaveJSProperty('naturalWidth', 1)
  await page.keyboard.press('Escape')
  await expect(imageDialog).toBeHidden()
  await expect(imageTrigger).toBeFocused()

  await page.getByRole('button', { name: 'Ver: nota.html' }).press('Enter')
  const textDialog = page.getByRole('dialog', { name: 'nota.html' })
  await expect(textDialog.getByRole('region', { name: 'Contenido del archivo' })).toHaveText('<strong>Alfred</strong>')
  expect(await textDialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  expect(downloads).toEqual([])
  const download = page.waitForEvent('download')
  await textDialog.getByRole('link', { name: 'Descargar' }).click()
  expect((await download).suggestedFilename()).toBe('nota.html')
  await textDialog.getByRole('button', { name: 'Cerrar' }).click()

  await page.getByRole('button', { name: 'Ver: dañada.png' }).click()
  const damaged = page.getByRole('dialog', { name: 'dañada.png' })
  await expect(damaged.getByRole('status')).toContainText('No se pudo mostrar la vista previa')
  await expect(damaged.getByRole('link', { name: 'Descargar' })).toBeVisible()
  expect(downloads).toEqual(['nota.html'])
})

test('runtime phases preserve partial results and draft without claiming success', async ({ page }) => {
  const input = page.getByRole('textbox', { name: 'Mensaje para Alfred' })
  await input.fill('Borrador conservado')
  for (const [phase, text] of [['running', 'está trabajando'], ['waiting', 'en espera'], ['error', 'El agente encontró un error'], ['idle', 'Runtime inactivo']]) {
    await page.getByRole('button', { name: phase, exact: true }).click()
    if (phase === 'idle') await expect(page.locator('.chat-runtime-state')).toHaveCount(0)
    else await expect(page.locator('.chat-runtime-state')).toContainText(text)
    await expect(input).toHaveValue('Borrador conservado')
    await expect(page.getByText('Resultado parcial conservado', { exact: true })).toBeVisible()
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('lost send response preserves draft and blocks keyboard resubmission', async ({ page, isMobile }) => {
  let calls = 0
  await page.route('**/api/conversations/fixture/messages', route => { calls++; return route.abort() })
  const input = page.getByRole('textbox', { name: 'Mensaje para Alfred' })
  await input.fill('No duplicar')
  if (isMobile) await page.getByRole('button', { name: 'Enviar mensaje', exact: true }).click()
  else await input.press('Enter')
  await expect(page.locator('.chat-runtime-state')).toContainText('No se pudo confirmar')
  await expect(input).toHaveValue('No duplicar')
  await expect(page.getByRole('button', { name: 'Enviar mensaje', exact: true })).toBeDisabled()
  if (!isMobile) await input.press('Enter')
  expect(calls).toBe(1)
  expect(await page.evaluate(() => sessionStorage.getItem('alfred.draft.fixture'))).toBe('No duplicar')
})

test('accepted send clears draft but does not report completed execution', async ({ page, isMobile }) => {
  let calls = 0
  await page.route('**/api/conversations/fixture/messages', route => { calls++; return route.fulfill({ json: {} }) })
  const input = page.getByRole('textbox', { name: 'Mensaje para Alfred' })
  await input.fill('Enviar una vez')
  if (isMobile) await page.getByRole('button', { name: 'Enviar mensaje', exact: true }).click()
  else await input.press('Enter')
  await expect(input).toHaveValue('')
  await expect(input).toBeFocused()
  await expect(page.locator('.chat-runtime-state')).toHaveCount(0)
  expect(calls).toBe(1)
})

for (const uncertain of [false, true]) test(`stop waits for response and does not undo effects; uncertain=${uncertain}`, async ({ page }) => {
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  let calls = 0
  await page.route('**/api/conversations/fixture/stop', async route => {
    calls++
    await gate
    if (uncertain) await route.abort()
    else await route.fulfill({ json: {} })
  })
  await page.getByRole('button', { name: 'running', exact: true }).click()
  const stop = page.getByRole('button', { name: 'Detener respuesta y pausar cola' })
  await stop.click()
  await expect(page.locator('.chat-runtime-state')).toContainText('Detención solicitada')
  await expect(stop).toBeDisabled()
  release()
  if (uncertain) {
    await expect(page.locator('.chat-runtime-state')).toContainText('No se pudo confirmar')
    await expect(stop).toBeDisabled()
  } else {
    await page.getByRole('button', { name: 'idle', exact: true }).click()
    await expect(page.locator('.chat-runtime-state')).toContainText('Detención confirmada')
    await expect(page.locator('.chat-runtime-state')).toContainText('No se revierten')
  }
  await expect(page.getByText('Resultado parcial conservado', { exact: true })).toBeVisible()
  expect(calls).toBe(1)
})

test('blocked recovery asks before discarding and keeps the queue paused', async ({ page }) => {
  const actions: unknown[] = []
  await page.route('**/api/conversations/fixture/queue/*', route => {
    expect(route.request().url()).toContain('/queue/discard-recovery')
    actions.push(route.request().postDataJSON())
    return route.fulfill({ json: { ok: true } })
  })
  await page.goto('/tests/chat-runtime.html?recovery=blocked')
  const discard = page.getByRole('button', { name: 'Descartar intento interrumpido' })
  const resume = page.getByRole('button', { name: 'Reanudar cola' })
  const dialog = page.getByRole('dialog', { name: '¿Descartar el intento interrumpido?' })
  await expect(resume).toHaveCount(0)
  await discard.click()
  await expect(dialog).toContainText('Los mensajes en cola seguirán pausados.')
  await expect(dialog.getByRole('button', { name: 'Cancelar' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  expect(actions).toEqual([])
  await discard.click()
  await dialog.getByRole('button', { name: 'Descartar intento', exact: true }).click()
  await expect.poll(() => actions).toEqual([{ attemptId: 'partial' }])
  // Simulate the state update from the server; it does not automatically resume.
  await page.getByRole('button', { name: 'idle', exact: true }).click()
  await expect(resume).toBeEnabled()
  await expect(page.getByText('Resultado parcial conservado', { exact: true })).toBeVisible()
  expect(actions).toHaveLength(1)
})

test('a blocked resume response does not claim the model resumed', async ({ page }) => {
  await page.route('**/api/conversations/fixture/queue/resume', route => route.fulfill({ json: {
    ok: false, status: 'blocked', recovery: { reason: 'unknown-tool-outcome', attemptId: 'partial' },
  } }))
  await page.goto('/tests/chat-runtime.html?recovery=paused')
  await page.getByRole('button', { name: 'Reanudar cola' }).click()
  await expect(page.getByRole('alert')).toContainText('La cola sigue pausada')
  await expect(page.getByText('Cola pausada · 0')).toBeVisible()
})

for (const reducedMotion of ['reduce', 'no-preference'] as const) test(`streaming preserves reading and focus; motion=${reducedMotion}`, async ({ page }) => {
  await page.emulateMedia({ reducedMotion })
  await page.getByRole('button', { name: 'Cargar historial', exact: true }).click()
  const history = page.getByRole('region', { name: 'Historial de conversación' })
  const latest = page.getByRole('button', { name: 'Volver a lo más reciente' })
  const gap = () => history.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight)
  await expect.poll(() => history.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(200)
  await expect.poll(gap).toBeLessThan(2)
  const fragment = () => page.getByRole('button', { name: 'Fragmento', exact: true }).evaluate((el: HTMLButtonElement) => el.click())
  const input = page.getByRole('textbox', { name: 'Mensaje para Alfred' })
  await input.fill('Borrador durante streaming')
  await fragment()
  await expect.poll(gap).toBeLessThan(2)
  await expect(input).toBeFocused()
  await history.focus()
  await history.press('PageUp')
  await expect(latest).toBeVisible()
  // PageUp has native browser animation even with CSS scroll-behavior:auto.
  const top = await history.evaluate(el => new Promise<number>(resolve => {
    let previous = el.scrollTop, stable = 0
    const sample = () => {
      stable = el.scrollTop === previous ? stable + 1 : 0
      previous = el.scrollTop
      if (stable >= 10) resolve(previous)
      else requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  }))
  const heightBeforeFragment = await history.evaluate(el => el.scrollHeight)
  await fragment()
  await expect.poll(() => history.evaluate(el => el.scrollHeight)).toBeGreaterThan(heightBeforeFragment)
  await expect(history).toBeFocused()
  expect(await history.evaluate(el => el.scrollTop)).toBeCloseTo(top, 0)
  await latest.focus()
  await latest.press('Enter')
  await expect(latest).toBeHidden()
  await expect(history).toBeFocused()
  await expect.poll(gap).toBeLessThan(2)
  await fragment()
  await expect.poll(gap).toBeLessThan(2)
  await expect(input).toHaveValue('Borrador durante streaming')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

for (const theme of ['light', 'dark'] as const) test(`context indicator remains visible and opens details in ${theme}`, async ({ page }) => {
  await page.emulateMedia({ colorScheme: theme })
  const trigger = page.getByRole('button', { name: /^Contexto:/ })
  const ring = trigger.locator('.context-token-count')
  await expect(ring).toBeVisible()
  await trigger.scrollIntoViewIfNeeded()
  const geometry = await ring.evaluate(element => {
    const rect = element.getBoundingClientRect()
    const button = element.closest('button')!
    const bounds = button.getBoundingClientRect()
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
    return {
      width: rect.width, height: rect.height,
      contained: rect.left >= bounds.left && rect.right <= bounds.right && rect.top >= bounds.top && rect.bottom <= bounds.bottom,
      painted: !!hit && element.contains(hit),
    }
  })
  expect(geometry.width).toBeGreaterThanOrEqual(36)
  expect(geometry.height).toBeGreaterThanOrEqual(36)
  expect(geometry.contained).toBe(true)
  expect(geometry.painted).toBe(true)
  await trigger.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Contexto', exact: true })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('Contexto ocupado')
  const progress = dialog.getByRole('progressbar', { name: 'Uso de contexto' })
  await expect(progress).toHaveJSProperty('value', 10)
  expect((await progress.boundingBox())?.height).toBeGreaterThanOrEqual(10)
  const geometryOfDialog = () => dialog.evaluate(el => {
    const { left, top, width, height } = el.getBoundingClientRect()
    return { x: left + width / 2 - innerWidth / 2, y: top + height / 2 - innerHeight / 2, overflows: el.scrollWidth > el.clientWidth }
  })
  const bounds = await geometryOfDialog()
  expect(bounds.x).toBeCloseTo(0, 0)
  expect(bounds.y).toBeCloseTo(0, 0)
  expect(bounds.overflows).toBe(false)
  const source = dialog.getByText('Fuente de capacidad: Medición del agente', { exact: true })
  await expect(source).toBeHidden()
  await dialog.locator('summary').filter({ hasText: /^Detalles$/ }).press('Enter')
  await expect(source).toBeVisible()
  await dialog.locator('summary').filter({ hasText: 'Compactación avanzada' }).press('Enter')
  const options = dialog.getByRole('group', { name: 'Reducir contexto' })
  const reduction = options.getByRole('button', { name: '30%' })
  const gaps = await options.getByRole('button').evaluateAll(buttons => buttons.slice(1).map((button, index) => {
    const previous = buttons[index]!.getBoundingClientRect()
    const current = button.getBoundingClientRect()
    return current.top === previous.top ? current.left - previous.right : current.top - previous.bottom
  }))
  expect(gaps).toHaveLength(2)
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(8)
  expect((await geometryOfDialog()).overflows).toBe(false)
  let compactions = 0
  await page.route('**/api/conversations/fixture/compact', route => { compactions++; return route.fulfill({ json: {} }) })
  await reduction.press('Enter')
  const confirmation = page.getByRole('dialog', { name: 'Confirmar acción' })
  await expect(confirmation.getByRole('button', { name: 'Confirmar' })).toHaveAttribute('aria-keyshortcuts', 'Enter')
  await expect(confirmation.getByRole('button', { name: 'Cancelar' })).toHaveAttribute('aria-keyshortcuts', 'Backspace')
  await page.keyboard.press('Backspace')
  await expect(confirmation).toBeHidden()
  expect(compactions).toBe(0)
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
})


test('composer reserves aligned actions as its panel narrows', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 900 })
  const panel = page.locator('.chat-panel')
  const input = page.getByRole('textbox', { name: 'Mensaje para Alfred' })
  await input.fill('Borrador al ajustar el panel')
  for (const busy of [false, true]) {
    await page.getByRole('button', { name: busy ? 'running' : 'idle', exact: true }).click()
    for (const width of [900, 700, 620, 480, 320]) {
      await panel.evaluate((el, width) => {
        el.style.flex = 'none'
        el.style.width = `${width}px`
      }, width)
      const geometry = await page.locator('.composer-footer').evaluate(el => {
        const bounds = el.getBoundingClientRect()
        const controls = el.querySelector('.attachment-controls')!.getBoundingClientRect()
        const actions = el.querySelector('.queue-send-actions')!.getBoundingClientRect()
        const buttons = [...el.querySelectorAll('button')].map(button => button.getBoundingClientRect())
        return {
          sameRow: actions.top < controls.bottom && actions.bottom > controls.top,
          separate: actions.left - controls.right >= 6,
          controlsSpaced: ['.attachment-controls', '.queue-send-actions'].every(selector => {
            const items = [...el.querySelector(selector)!.children].filter(item => item.getClientRects().length).map(item => item.getBoundingClientRect())
            return items.slice(1).every((rect, i) => rect.left - items[i].right >= 6)
          }),
          contained: buttons.every(rect => rect.left >= bounds.left && rect.right <= bounds.right + 1),
          centers: [...el.querySelectorAll('.queue-send-actions button')].map(button => {
            const rect = button.getBoundingClientRect()
            return rect.top + rect.height / 2
          }),
        }
      })
      expect(geometry.sameRow, `width=${width}, busy=${busy}`).toBe(true)
      expect(geometry.separate).toBe(true)
      expect(geometry.controlsSpaced).toBe(true)
      expect(geometry.contained).toBe(true)
      expect(Math.max(...geometry.centers) - Math.min(...geometry.centers)).toBeLessThan(1)
      await expect(input).toHaveValue('Borrador al ajustar el panel')
    }
  }
})


test('search navigation reveals and focuses a virtualized message without losing draft', async ({ page }) => {
  await page.getByRole('button', { name: 'Cargar historial' }).click()
  const input = page.getByRole('textbox', { name: 'Mensaje para Alfred' })
  await input.fill('Borrador antes de buscar')
  await page.getByRole('button', { name: 'Buscar primer mensaje' }).click()
  const message = page.locator('[data-message-id="stream-0"]')
  await expect(message).toBeFocused()
  await expect(message).toContainText('Mensaje 0')
  await expect(input).toHaveValue('Borrador antes de buscar')
})

test('composer switches from voice to send to stop, and exposes chat commands with icons', async ({ page }) => {
  const footer = page.locator('.composer-footer')
  const input = page.getByRole('textbox', { name: 'Mensaje para Alfred' })
  await expect(footer.getByRole('button', { name: 'Iniciar voz' })).toBeVisible()
  await input.fill('Un mensaje')
  await expect(footer.getByRole('button', { name: 'Enviar mensaje' })).toBeVisible()
  await footer.getByRole('button', { name: 'Enviar mensaje' }).click()
  await expect(input).toHaveValue('')
  await page.getByRole('button', { name: 'running', exact: true }).click()
  await expect(footer.getByRole('button', { name: 'Detener respuesta y pausar cola' })).toBeVisible()
  await page.getByRole('button', { name: 'Abrir paleta de comandos' }).click()
  const files = page.getByRole('option', { name: 'Adjuntar archivos', exact: true })
  await expect(files.locator('svg')).toBeVisible()
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), files.click()])
  await chooser.setFiles({ name: 'nota.txt', mimeType: 'text/plain', buffer: Buffer.from('nota') })
  await expect(page.getByRole('button', { name: 'Quitar nota.txt' })).toBeVisible()
  await page.getByRole('button', { name: 'Abrir paleta de comandos' }).click()
  const voice = page.getByRole('option', { name: 'Ajustes de voz', exact: true })
  await expect(voice.locator('svg')).toBeVisible()
  await voice.click()
  await expect(page.getByRole('dialog', { name: 'Ajustes de voz' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('slash command palette keeps the selected row inside its scroll area', async ({ page }) => {
  const input = page.getByRole('textbox', { name: 'Mensaje para Alfred' })
  await input.fill('/')
  const palette = page.locator('.composer-suggestions')
  const heading = palette.getByText('Comandos', { exact: true })
  const options = page.getByRole('listbox', { name: 'Comandos' }).getByRole('option')
  const scroll = palette.locator('.composer-suggestions-scroll')
  const selectedFits = () => scroll.evaluate((element) => {
    const option = element.querySelector('[aria-selected="true"]')?.getBoundingClientRect()
    const bounds = element.getBoundingClientRect()
    return !!option && option.top >= bounds.top + 1 && option.bottom <= bounds.bottom - 1
  })
  await expect(options.first()).toHaveAttribute('aria-selected', 'true')
  await expect(options.first().locator('svg')).toBeVisible()
  await expect.poll(selectedFits).toBe(true)
  const headingBefore = await heading.boundingBox()
  await input.press('ArrowUp')
  await expect(options.last()).toHaveAttribute('aria-selected', 'true')
  await expect.poll(selectedFits).toBe(true)
  await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
  expect(await heading.boundingBox()).toEqual(headingBefore)
  await input.press('ArrowDown')
  await expect(options.first()).toHaveAttribute('aria-selected', 'true')
  await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBe(0)
  await expect.poll(selectedFits).toBe(true)
  await input.press('Escape')
  await expect(palette).toBeHidden()
  await expect(input).toBeFocused()
})

test('model search, reasoning effort and speed apply together on Enter', async ({ page, isMobile }) => {
  const updates: unknown[] = []
  await page.route('**/api/providers/openai/models', route => route.fulfill({ json: [
    { id: 'fixture', name: 'Modelo actual' },
    { id: 'reasoning', name: 'Modelo lógico', reasoningEfforts: ['low', 'medium', 'max'], serviceTiers: ['fast'] },
  ] }))
  await page.route('**/api/providers/openai/model', route => {
    updates.push(route.request().postDataJSON())
    return route.fulfill({ json: { ok: true } })
  })
  const opener = page.getByRole('button', { name: 'Seleccionar modelo: fixture', exact: true })
  await opener.click()
  const picker = page.getByRole('region', { name: 'Seleccionar modelo', exact: true })
  const browse = picker.getByRole('button', { name: 'Modelo actual', exact: true })
  const query = picker.getByRole('searchbox', { name: 'Buscar modelos' })
  await expect(browse).toHaveAttribute('aria-expanded', 'false')
  await expect(query).toBeHidden()
  const speed = picker.getByRole('button', { name: 'Velocidad de respuesta rápida' })
  const speedHint = picker.getByRole('tooltip')
  await expect(picker.getByRole('combobox')).toHaveCount(0)
  await expect(speed).toBeDisabled()
  await expect(speed).toHaveAccessibleDescription('La velocidad no se puede ajustar en este modelo.')
  await expect(picker.getByText('La velocidad no se puede ajustar en este modelo.')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(opener).toHaveAttribute('aria-expanded', 'true')
  await expect.poll(async () => {
    const panel = await picker.boundingBox()
    const anchor = await opener.boundingBox()
    if (!panel || !anchor) return false
    return panel.width <= 290 && panel.x >= 0 && panel.x + panel.width <= page.viewportSize()!.width
      && panel.x < anchor.x + anchor.width && panel.x + panel.width > anchor.x
      && Math.abs(anchor.y - panel.y - panel.height - 8) <= 1
  }).toBe(true)
  await browse.press('Enter')
  await expect(query).toBeFocused()
  await query.fill('logico')
  await expect(page.getByRole('button', { name: 'Modelo actual fixture' })).toHaveCount(0)
  const modelOption = page.getByRole('button', { name: 'Modelo lógico reasoning' })
  await expect(modelOption.locator('small')).toHaveCSS('font-size', '12px')
  await expect(modelOption.locator('small')).toHaveCSS('margin-top', '4px')
  await modelOption.click()
  const slider = page.getByRole('slider', { name: 'Esfuerzo de razonamiento' })
  await expect(speed).toBeEnabled()
  await expect(speed).toHaveAttribute('aria-pressed', 'false')
  if (isMobile) {
    await expect(picker.locator('.model-speed-touch-summary')).toHaveText('Velocidad actual: Velocidad estándar. Cambiar a: Rápida · Mayor consumo.')
    await picker.getByRole('button', { name: 'Modelo lógico', exact: true }).press('Shift+Tab')
  }
  else await speed.hover()
  await expect(speedHint).toContainText('Rápida')
  await expect(speedHint).toContainText('Mayor consumo')
  await speed.press('Space')
  await expect(speed).toHaveAttribute('aria-pressed', 'true')
  await expect(speedHint).toHaveText('Velocidad estándar')
  if (isMobile) await expect(picker.locator('.model-speed-touch-summary')).toHaveText('Velocidad actual: Rápida. Cambiar a: Velocidad estándar.')
  await speed.press('Enter')
  await expect(speed).toHaveAttribute('aria-pressed', 'false')
  await speed.click()
  expect(updates).toHaveLength(0)
  await slider.press('End')
  await expect(slider).toHaveAttribute('aria-valuetext', 'Máximo')
  await expect(speed).toHaveAttribute('aria-pressed', 'true')
  await query.press('Enter')
  await expect(picker).toHaveCount(0)
  expect(updates).toEqual([{ model: 'reasoning', reasoningEffort: 'max', serviceTier: 'fast' }])
})


for (const mac of [false, true]) test(`compact model card pulses on effort changes and discards on Escape (Mac: ${mac})`, async ({ page }) => {
  await page.evaluate((mac) => {
    Object.defineProperty(navigator, 'platform', { value: mac ? 'MacIntel' : 'Linux armv8l' })
    Object.defineProperty(navigator, 'maxTouchPoints', { value: mac ? 0 : 5 })
    const pulses: number[] = []
    Object.defineProperty(window, 'effortPulses', { value: pulses })
    Object.defineProperty(navigator, 'vibrate', { value: (duration: number) => { pulses.push(duration); return true } })
  }, mac)
  let nativePulses = 0
  await page.route('**/api/reasoning-haptics', route => {
    expect(route.request().method()).toBe('POST')
    nativePulses++
    return route.fulfill({ json: { ok: true } })
  })
  const pulses = () => page.evaluate(() => (window as Window & { effortPulses?: number[] }).effortPulses)
  await page.route('**/api/providers/openai/models', route => route.fulfill({ json: [
    { id: 'fixture', name: 'Modelo actual', reasoningEfforts: ['low', 'medium', 'high'] },
  ] }))
  let saves = 0
  await page.route('**/api/providers/openai/model', route => { saves++; return route.fulfill({ json: {} }) })
  const opener = page.getByRole('button', { name: 'Seleccionar modelo: fixture', exact: true })
  await opener.focus()
  await opener.press('Enter')
  const picker = page.getByRole('region', { name: 'Seleccionar modelo', exact: true })
  const slider = picker.getByRole('slider', { name: 'Esfuerzo de razonamiento' })
  const apply = picker.getByRole('button', { name: 'Aplicar', exact: true })
  await expect(apply.locator('kbd[title="Enter"] svg')).toBeVisible()
  await expect(apply.locator('kbd')).toHaveText('')
  expect(await pulses()).toEqual([])
  expect(nativePulses).toBe(0)
  await slider.press('End')
  await slider.press('End')
  await expect(slider).toHaveAttribute('aria-valuetext', 'Alto')
  await picker.getByRole('button', { name: 'Restablecer esfuerzo de razonamiento' }).click()
  await expect(slider).toHaveAttribute('aria-valuetext', 'Predeterminado del proveedor')
  await slider.press('ArrowRight')
  await expect(slider).toHaveAttribute('aria-valuetext', 'Bajo')
  await picker.getByRole('button', { name: 'Modelo actual', exact: true }).click()
  const search = picker.getByRole('searchbox', { name: 'Buscar modelos' })
  await search.fill('modelo')
  await search.press('Escape')
  await expect(picker).toHaveCount(0)
  await expect(opener).toBeFocused()
  expect(saves).toBe(0)
  await expect.poll(() => nativePulses).toBe(mac ? 3 : 0)
  expect(await pulses()).toEqual(mac ? [] : [10, 10, 10])
})


test('model popover dismisses without blocking the composer', async ({ page }) => {
  await page.route('**/api/providers/openai/models', route => route.fulfill({ json: [
    { id: 'fixture', name: 'Modelo actual', reasoningEfforts: ['low', 'medium', 'high'] },
  ] }))
  const input = page.getByRole('textbox', { name: 'Mensaje para Alfred' })
  const opener = page.getByRole('button', { name: 'Seleccionar modelo: fixture', exact: true })
  const picker = page.getByRole('region', { name: 'Seleccionar modelo', exact: true })
  await input.fill('Borrador conservado')
  await opener.click()
  await picker.getByRole('slider', { name: 'Esfuerzo de razonamiento' }).press('End')
  // Click a visible part of the composer outside the floating card.
  await input.click({ position: { x: 6, y: 6 } })
  await expect(picker).toHaveCount(0)
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('Borrador conservado')
  await opener.click()
  await expect(picker.getByRole('slider')).toHaveAttribute('aria-valuetext', 'Predeterminado del proveedor')
})

for (const theme of ['light', 'dark'] as const) test(`access level dialog keeps options readable in ${theme}`, async ({ page }) => {
  await page.emulateMedia({ colorScheme: theme })
  const trigger = page.getByRole('button', { name: 'Solicitar aprobación', exact: true })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: 'Nivel de acceso', exact: true })
  await expect(dialog).toBeVisible()
  const group = dialog.getByRole('group', { name: 'Permisos del agente' })
  const selected = group.getByRole('radio', { name: /^Solicitar aprobación/ })
  await expect(selected).toBeChecked()
  const highlighted = await group.locator('label').evaluateAll(labels => labels.map(label => getComputedStyle(label).borderColor))
  expect(highlighted[1]).not.toBe(highlighted[0])
  const rows = await group.locator('label').evaluateAll(labels => labels.map(label => {
    const { top, bottom, height } = label.getBoundingClientRect()
    return { top, bottom, height }
  }))
  expect(rows).toHaveLength(3)
  expect(rows.every((row, i) => row.height >= 44 && (!i || row.top - rows[i - 1]!.bottom >= 8))).toBe(true)
  const bounds = await dialog.evaluate(el => {
    const { left, top, width, height } = el.getBoundingClientRect()
    return { x: left + width / 2 - innerWidth / 2, y: top + height / 2 - innerHeight / 2, overflows: el.scrollWidth > el.clientWidth }
  })
  expect(bounds.x).toBeCloseTo(0, 0)
  expect(bounds.y).toBeCloseTo(0, 0)
  expect(bounds.overflows).toBe(false)
  await dialog.locator('summary').press('Enter')
  await expect(dialog.getByText(/^Se guarda por conversación/)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()
})

test('reopening the model picker is instant, including during a stale catalog refresh', async ({ page }) => {
  let requests = 0
  let release = () => {}
  const refresh = new Promise<void>(resolve => { release = resolve })
  const now = Date.now()
  await page.clock.setFixedTime(now)
  await page.route('**/api/providers/openai/models', async route => {
    requests++
    if (requests > 1) await refresh
    await route.fulfill({ json: [{ id: 'fixture', name: 'Modelo actual', reasoningEfforts: ['low', 'high'] }] })
  })
  const opener = page.getByRole('button', { name: 'Seleccionar modelo: fixture', exact: true })
  const picker = page.getByRole('region', { name: 'Seleccionar modelo', exact: true })
  const slider = picker.getByRole('slider', { name: 'Esfuerzo de razonamiento' })
  await opener.click()
  await expect(slider).toBeVisible()
  await page.keyboard.press('Escape')
  await opener.click()
  await expect(slider).toBeVisible()
  expect(requests).toBe(1)
  await page.keyboard.press('Escape')
  await page.clock.setFixedTime(now + 301_000)
  try {
    await opener.click()
    await expect.poll(() => requests).toBe(2)
    await expect(slider).toBeVisible()
    await expect(picker.getByRole('button', { name: 'Aplicar' })).toBeEnabled()
    await expect(picker.getByText('Cargando modelos…')).toHaveCount(0)
  } finally { release() }
})


test('switching between visited providers uses their cached catalogs', async ({ page }) => {
  let openaiReads = 0, anthropicReads = 0
  await page.route('**/api/providers/openai/models?scope=fixture-openai', route => {
    openaiReads++
    return route.fulfill({ json: [{ id: 'fixture', name: 'Modelo OpenAI' }] })
  })
  await page.route('**/api/providers/anthropic/models?scope=fixture-connection', route => {
    anthropicReads++
    return route.fulfill({ json: [{ id: 'claude-fixture', name: 'Modelo Anthropic' }] })
  })
  await page.goto('/tests/chat-runtime.html?provider-catalogs')
  await page.getByRole('button', { name: 'Seleccionar modelo: fixture', exact: true }).click()
  const picker = page.getByRole('region', { name: 'Seleccionar modelo', exact: true })
  await picker.getByRole('button', { name: 'Modelo OpenAI', exact: true }).click()
  const openai = picker.getByRole('button', { name: 'OpenAI Conectado', exact: true })
  const anthropic = picker.getByRole('button', { name: 'Anthropic Conectado', exact: true })
  const openaiModel = picker.getByRole('button', { name: 'Modelo OpenAI fixture' })
  const anthropicModel = picker.getByRole('button', { name: 'Modelo Anthropic claude-fixture' })
  await expect(openaiModel).toBeVisible()
  await anthropic.click()
  await expect(anthropicModel).toBeVisible()
  await openai.click()
  await expect(openaiModel).toBeVisible()
  await anthropic.click()
  await expect(anthropicModel).toBeVisible()
  expect([openaiReads, anthropicReads]).toEqual([1, 1])
})

for (const theme of ['light', 'dark'] as const) test(`inspector: previews and readable actions in ${theme}`, async ({ page, isMobile }) => {
  await page.emulateMedia({ colorScheme: theme })
  await page.goto('/tests/chat-runtime.html?inspector')
  await expect(page.locator('html')).toHaveAttribute('data-color-mode', theme)
  const inspector = page.getByRole('complementary', { name: 'Cambios y actividad' })
  const attach = inspector.getByRole('button', { name: 'Adjuntar una fuente' })
  const more = inspector.getByRole('button', { name: 'Ver todas' })
  await more.click()
  const source = inspector.getByRole('button', { name: /^Ver: 3-/ })
  await expect(source).toBeVisible()
  const downloads: string[] = []
  page.on('download', file => downloads.push(file.suggestedFilename()))
  await source.press('Enter')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('region', { name: 'Contenido del archivo' })).toHaveText('Fuente 3')
  expect(downloads).toEqual([])
  await expect(dialog.getByRole('link', { name: 'Descargar' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(source).toBeFocused()
  await inspector.getByText('Actividad', { exact: true }).click()
  for (const longText of [source.locator('span').last(), inspector.locator('ol li')]) {
    await expect(longText).toHaveCSS('overflow-wrap', 'anywhere')
    expect(await longText.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
  if (isMobile) {
    const icon = (await attach.boundingBox())!
    expect(icon.width).toBeGreaterThanOrEqual(44)
    expect(icon.height).toBeGreaterThanOrEqual(44)
    expect((await source.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  }
  await inspector.getByRole('button', { name: 'Ver menos' }).click()
  await expect(source).toBeHidden()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
