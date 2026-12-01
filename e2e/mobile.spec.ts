import { expect, test } from '@playwright/test'
import { logInOk, newContext, rows, signUp, uniqueEmail, waitForList } from './helpers'

test('móvil: registrar con detalles, tabla desplazable y sin scroll horizontal de página', async ({ browser }) => {
  const ctx = await newContext(browser, { ...test.info().project.use })
  const page = await ctx.newPage()
  const email = uniqueEmail('movil')
  await signUp(page, email)
  await logInOk(page, email)
  await waitForList(page)
  await page.getByText('Añadir detalles').tap()
  await page.getByLabel('Tipo de convulsión').fill('Ausencia')
  await page.getByRole('button', { name: 'Registrar crisis ahora' }).tap()
  await expect(page.getByRole('status')).toHaveText('Crisis registrada')
  await expect(rows(page)).toHaveCount(1)

  const region = page.getByRole('region', { name: 'Tabla de crisis registradas' })
  const { scrollWidth, clientWidth } = await region.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }))
  expect(scrollWidth).toBeGreaterThan(clientWidth) // the table scrolls inside its region
  const pageOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(pageOverflow).toBeLessThanOrEqual(0)
  await ctx.close()
})
