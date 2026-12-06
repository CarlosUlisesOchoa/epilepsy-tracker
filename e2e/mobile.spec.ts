import { expect, test, type Page } from '@playwright/test'
import { logInOk, newContext, rows, signUp, uniqueEmail, waitForList } from './helpers'

/** The page itself must never scroll horizontally. Compared against the layout viewport
 *  (clientWidth) and the emulated device width, NOT window.innerWidth, which grows with the
 *  overflow on mobile and would hide it. */
async function expectNoPageOverflow(page: Page, viewportWidth: number) {
  const m = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    bodyScrollWidth: document.body.scrollWidth,
  }))
  expect(m.scrollWidth, JSON.stringify(m)).toBeLessThanOrEqual(m.clientWidth)
  expect(m.scrollWidth, JSON.stringify(m)).toBeLessThanOrEqual(viewportWidth)
  expect(m.bodyScrollWidth, JSON.stringify(m)).toBeLessThanOrEqual(viewportWidth)
}

test('móvil: registrar sin y con detalles, solo la tabla se desplaza; la página nunca desborda', async ({ browser }) => {
  const ctx = await newContext(browser, { ...test.info().project.use })
  const page = await ctx.newPage()
  const viewportWidth = page.viewportSize()!.width
  expect(viewportWidth).toBe(412) // Pixel 7

  const email = uniqueEmail('movil')
  await signUp(page, email)
  await expectNoPageOverflow(page, viewportWidth)
  await logInOk(page, email)
  await waitForList(page)
  await expectNoPageOverflow(page, viewportWidth)

  // Without details (QA reproduction: overflow appeared as soon as this row rendered).
  await page.getByRole('button', { name: 'Registrar crisis ahora' }).tap()
  await expect(page.getByRole('status')).toHaveText('Crisis registrada')
  await expect(rows(page)).toHaveCount(1)
  await expectNoPageOverflow(page, viewportWidth)

  await page.getByText('Añadir detalles').tap()
  await page.getByLabel('Tipo de convulsión').fill('Ausencia')
  await page.getByLabel('Notas adicionales').fill('Una nota larga '.repeat(20))
  await page.getByRole('button', { name: 'Registrar crisis ahora' }).tap()
  await expect(page.getByRole('status')).toHaveText('Crisis registrada')
  await expect(rows(page)).toHaveCount(2)
  await expectNoPageOverflow(page, viewportWidth)

  const region = page.getByRole('region', { name: 'Tabla de crisis registradas' })
  const box = await region.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }))
  expect(box.scrollWidth).toBeGreaterThan(box.clientWidth) // the table scrolls inside its container
  await region.evaluate((el) => el.scrollTo({ left: el.scrollWidth }))
  await expectNoPageOverflow(page, viewportWidth)

  await page.reload()
  await waitForList(page)
  await expect(rows(page)).toHaveCount(2)
  await expectNoPageOverflow(page, viewportWidth)
  await ctx.close()
})
