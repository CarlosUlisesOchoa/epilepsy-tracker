import { expect, type Browser, type Page } from '@playwright/test'

export const PASSWORD = 'una frase de prueba bastante larga'
const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
let ipCounter = 10

export const uniqueEmail = (label: string) => `${label}-${RUN}@example.test`

/** Each context gets its own client IP (as the reverse proxy would set it). */
export async function newContext(browser: Browser, options: Parameters<Browser['newContext']>[0] = {}) {
  ipCounter++
  return browser.newContext({
    ...options,
    extraHTTPHeaders: { 'x-real-ip': `10.20.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`, ...(options.extraHTTPHeaders ?? {}) },
  })
}

export async function signUp(page: Page, email: string, password = PASSWORD) {
  await page.goto('/sign-up')
  await expect(page.getByRole('heading', { name: 'Crear cuenta' })).toBeVisible()
  await page.getByLabel('Correo electrónico').fill(email)
  await page.getByLabel('Contraseña').fill(password)
  await page.getByRole('button', { name: 'Crear cuenta' }).click()
  await expect(page.getByText('Puedes intentar iniciar sesión con tus credenciales')).toBeVisible()
}

export async function logIn(page: Page, email: string, password = PASSWORD) {
  await page.goto('/login')
  await expect(page.getByRole('heading', { name: 'Iniciar sesión' })).toBeVisible()
  await page.getByLabel('Correo electrónico').fill(email)
  await page.getByLabel('Contraseña').fill(password)
  await page.getByRole('button', { name: 'Iniciar sesión' }).click()
}

export async function logInOk(page: Page, email: string, password = PASSWORD) {
  await logIn(page, email, password)
  await expect(page).toHaveURL(/\/crisis$/)
  await expect(page.getByRole('heading', { name: 'Registros' })).toBeVisible()
}

export const rows = (page: Page) => page.locator('table tbody tr')

export async function waitForList(page: Page) {
  await expect(page.getByText('Cargando…')).toHaveCount(0)
}
