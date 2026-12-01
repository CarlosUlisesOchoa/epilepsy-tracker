import { randomUUID } from 'node:crypto'
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { PASSWORD, logIn, logInOk, newContext, rows, signUp, uniqueEmail, waitForList } from './helpers'

test.describe.configure({ mode: 'serial' })

const A = uniqueEmail('ana')
const B = uniqueEmail('beto')
let ctxA: BrowserContext
let ctxB: BrowserContext
let pageA: Page
let pageB: Page

test.beforeAll(async ({ browser }) => {
  ctxA = await newContext(browser)
  ctxB = await newContext(browser)
  pageA = await ctxA.newPage()
  pageB = await ctxB.newPage()
})

test.afterAll(async () => {
  await ctxA?.close()
  await ctxB?.close()
})

test('sin sesión: / y /crisis redirigen a /login y la API responde 401', async ({ browser, baseURL }) => {
  const ctx = await newContext(browser)
  const page = await ctx.newPage()
  await page.goto('/')
  await expect(page).toHaveURL(/\/login$/)
  await page.goto('/crisis')
  await expect(page).toHaveURL(/\/login$/)
  expect(await page.locator('html').getAttribute('lang')).toBe('es')
  const api = await ctx.request.get('/api/crisis')
  expect(api.status()).toBe(401)
  const post = await ctx.request.post('/api/crisis', {
    headers: { Origin: baseURL!, 'Content-Type': 'application/json' },
    data: { requestId: randomUUID() },
  })
  expect(post.status()).toBe(401)
  await ctx.close()
})

test('alta (nueva y duplicada con la misma respuesta) y login; errores indistinguibles', async () => {
  await signUp(pageA, A)
  await signUp(pageB, B)
  // Duplicate sign-up: identical message, no session created.
  await signUp(pageB, A, 'otra contraseña distinta y larga')
  expect((await ctxB.cookies()).some((c) => c.name.includes('session-token'))).toBe(false)

  await logIn(pageA, A, 'contraseña equivocada larga')
  await expect(pageA.locator('#login-error')).toHaveText('Correo o contraseña incorrectos')
  await logIn(pageA, uniqueEmail('nadie'), PASSWORD)
  await expect(pageA.locator('#login-error')).toHaveText('Correo o contraseña incorrectos')

  await logInOk(pageA, A)
  await logInOk(pageB, B)
})

test('A guarda una crisis sin detalles en una pulsación y otra con cuatro detalles', async () => {
  await waitForList(pageA)
  await expect(pageA.getByText('Aún no has registrado crisis')).toBeVisible()

  const t0 = Date.now()
  await pageA.getByRole('button', { name: 'Registrar crisis ahora' }).click()
  await expect(pageA.getByRole('status')).toHaveText('Crisis registrada')
  await expect(rows(pageA)).toHaveCount(1)
  await expect(rows(pageA).first().getByText('—')).toHaveCount(4)
  const iso = await rows(pageA).first().locator('time').getAttribute('datetime')
  expect(Math.abs(Date.parse(iso!) - t0)).toBeLessThan(60_000)
  // Local time with a visible zone.
  await expect(pageA.getByText('Horas en tu zona horaria: America/Mexico_City')).toBeVisible()
  await expect(rows(pageA).first().locator('time')).toContainText(/GMT-6|CST/)

  await pageA.getByText('Añadir detalles').click()
  await pageA.getByLabel('Posible detonante').fill('Falta de sueño')
  await pageA.getByLabel('Medicamento de rescate').fill('Diazepam 10 mg')
  await pageA.getByLabel('Tipo de convulsión').fill('Tónico-clónica')
  await pageA.getByLabel('Notas adicionales').fill('<script>alert(1)</script> duró 2 minutos')
  await pageA.getByRole('button', { name: 'Registrar crisis ahora' }).click()
  await expect(pageA.getByRole('status')).toHaveText('Crisis registrada')
  await expect(rows(pageA)).toHaveCount(2)
  const first = rows(pageA).first()
  await expect(first).toContainText('Falta de sueño')
  await expect(first).toContainText('Diazepam 10 mg')
  await expect(first).toContainText('Tónico-clónica')
  await expect(first).toContainText('<script>alert(1)</script> duró 2 minutos') // escaped, shown as text
  await expect(pageA.getByLabel('Posible detonante')).toHaveValue('') // form reset after success

  const times = await rows(pageA).locator('time').evaluateAll((els) => els.map((e) => e.getAttribute('datetime')!))
  expect(Date.parse(times[0]!)).toBeGreaterThanOrEqual(Date.parse(times[1]!))
})

test('recargar, salir y volver a entrar: mismas dos filas', async () => {
  const snapshot = async () => rows(pageA).allInnerTexts()
  const before = await snapshot()
  await pageA.reload()
  await waitForList(pageA)
  await expect(rows(pageA)).toHaveCount(2)
  expect(await snapshot()).toEqual(before)

  await pageA.getByRole('button', { name: 'Cerrar sesión' }).click()
  await expect(pageA).toHaveURL(/\/login$/)
  await logInOk(pageA, A)
  await waitForList(pageA)
  await expect(rows(pageA)).toHaveCount(2)
  expect(await snapshot()).toEqual(before)
})

test('doble pulsación: una sola fila', async () => {
  let posts = 0
  await pageA.route('**/api/crisis', async (route) => {
    if (route.request().method() === 'POST') {
      posts++
      await new Promise((r) => setTimeout(r, 800))
    }
    await route.continue()
  })
  await pageA.getByRole('button', { name: 'Registrar crisis ahora' }).dblclick()
  await expect(pageA.getByRole('button', { name: 'Registrar crisis ahora' })).toBeDisabled()
  await expect(pageA.getByRole('status')).toHaveText('Crisis registrada')
  await expect(rows(pageA)).toHaveCount(3)
  expect(posts).toBe(1)
  await pageA.unroute('**/api/crisis')
})

test('fallo de red: sin éxito prematuro; reintento con la misma clave no duplica', async () => {
  // 1) Request never reaches the server.
  await pageA.route('**/api/crisis', (route) => (route.request().method() === 'POST' ? route.abort('internetdisconnected') : route.continue()))
  await pageA.getByText('Añadir detalles').click()
  await pageA.getByLabel('Notas adicionales').fill('sin conexión')
  await pageA.getByRole('button', { name: 'Registrar crisis ahora' }).click()
  await expect(pageA.getByRole('alert').filter({ hasText: 'No se pudo guardar la crisis' })).toBeVisible()
  await expect(pageA.getByText('Crisis registrada', { exact: true })).toHaveCount(0)
  await expect(pageA.getByLabel('Notas adicionales')).toHaveValue('sin conexión') // form kept
  await pageA.unroute('**/api/crisis')

  // 2) Server saves but the response is lost.
  const keys: string[] = []
  await pageA.route('**/api/crisis', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    keys.push(route.request().postDataJSON().requestId)
    await route.fetch()
    await route.abort('connectionreset')
  })
  await pageA.getByRole('button', { name: 'Registrar crisis ahora' }).click()
  await expect(pageA.getByRole('alert').filter({ hasText: 'No se pudo guardar la crisis' })).toBeVisible()
  await expect(pageA.getByText('Crisis registrada', { exact: true })).toHaveCount(0)
  await pageA.unroute('**/api/crisis')

  // 3) Retry: same key, server answers 200 with the existing row → exactly one new row.
  let retryKey = ''
  pageA.once('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/crisis')) retryKey = r.postDataJSON().requestId
  })
  await pageA.getByRole('button', { name: 'Registrar crisis ahora' }).click()
  await expect(pageA.getByRole('status')).toHaveText('Crisis registrada')
  expect(new Set([...keys, retryKey]).size).toBe(1)
  await expect(rows(pageA)).toHaveCount(4)
  await expect(rows(pageA).filter({ hasText: 'sin conexión' })).toHaveCount(1)
})

test('teclado: abrir detalles y registrar sin ratón', async () => {
  await pageA.reload()
  await waitForList(pageA)
  await pageA.locator('summary').focus()
  await pageA.keyboard.press('Enter')
  await expect(pageA.getByLabel('Posible detonante')).toBeVisible()
  await pageA.keyboard.press('Tab')
  await expect(pageA.getByLabel('Posible detonante')).toBeFocused()
  await pageA.keyboard.type('Luz intermitente')
  for (let i = 0; i < 4; i++) await pageA.keyboard.press('Tab')
  await expect(pageA.getByRole('button', { name: 'Registrar crisis ahora' })).toBeFocused()
  await pageA.keyboard.press('Enter')
  await expect(pageA.getByRole('status')).toHaveText('Crisis registrada')
  await expect(rows(pageA)).toHaveCount(5)
})

test('B ve su tabla vacía, también usando el cursor de A; «Ver más» pagina a A', async ({ baseURL }) => {
  // Give A more than one page (50) of records through the real API.
  for (let i = 0; i < 50; i++) {
    const r = await ctxA.request.post('/api/crisis', {
      headers: { Origin: baseURL!, 'Content-Type': 'application/json' },
      data: { requestId: randomUUID(), notes: `lote ${i}` },
    })
    expect(r.status()).toBe(201)
  }
  const pageOfA = await (await ctxA.request.get('/api/crisis')).json()
  expect(pageOfA.items).toHaveLength(50)
  expect(pageOfA.nextCursor).toBeTruthy()

  const bWithCursor = await ctxB.request.get(`/api/crisis?cursor=${pageOfA.nextCursor}`)
  expect(bWithCursor.status()).toBe(200)
  expect(await bWithCursor.json()).toEqual({ items: [], nextCursor: null })

  await pageB.reload()
  await waitForList(pageB)
  await expect(pageB.getByText('Aún no has registrado crisis')).toBeVisible()
  await expect(rows(pageB)).toHaveCount(0)

  await pageA.reload()
  await waitForList(pageA)
  await expect(rows(pageA)).toHaveCount(50)
  await pageA.getByRole('button', { name: 'Ver más' }).click()
  await expect(rows(pageA)).toHaveCount(55)
  await expect(pageA.getByRole('button', { name: 'Ver más' })).toHaveCount(0)
})

test('seguridad: POST de otro origen 403, flags de cookie, cookie previa al logout → 401', async ({ browser, baseURL }) => {
  const foreign = await ctxA.request.post('/api/crisis', {
    headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
    data: { requestId: randomUUID() },
  })
  expect(foreign.status()).toBe(403)
  const noOrigin = await ctxA.request.fetch('/api/crisis', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    data: JSON.stringify({ requestId: randomUUID() }),
  })
  // Playwright's APIRequestContext sends no Origin by default.
  expect(noOrigin.status()).toBe(403)
  const wrongType = await ctxA.request.post('/api/crisis', {
    headers: { Origin: baseURL!, 'Content-Type': 'text/plain' },
    data: JSON.stringify({ requestId: randomUUID() }),
  })
  expect(wrongType.status()).toBe(415)
  const injected = await ctxA.request.post('/api/crisis', {
    headers: { Origin: baseURL!, 'Content-Type': 'application/json' },
    data: { requestId: randomUUID(), user_id: randomUUID(), occurred_at: '2000-01-01T00:00:00Z' },
  })
  expect(injected.status()).toBe(400)

  const session = (await ctxA.cookies()).find((c) => c.name.endsWith('authjs.session-token'))!
  expect(session).toBeTruthy()
  expect(session.httpOnly).toBe(true)
  expect(session.sameSite).toBe('Lax')
  expect(session.path).toBe('/')
  expect(session.domain).toBe('localhost') // host-only, no Domain attribute
  expect(session.expires - Date.now() / 1000).toBeLessThanOrEqual(8 * 3600 + 5)
  expect(await pageA.evaluate(() => Object.keys(localStorage).length)).toBe(0)

  // Same-origin logout POST without the CSRF token: rejected, session still valid.
  const noToken = await ctxA.request.post('/api/auth/signout', {
    headers: { Origin: baseURL! },
    form: { callbackUrl: '/login' },
  })
  expect(noToken.status()).toBe(403)
  const wrongToken = await ctxA.request.post('/api/auth/signout', {
    headers: { Origin: baseURL! },
    form: { csrfToken: 'x'.repeat(64) },
  })
  expect(wrongToken.status()).toBe(403)
  expect((await ctxA.request.get('/api/crisis')).status()).toBe(200)

  const captured = await ctxA.cookies()
  await pageA.getByRole('button', { name: 'Cerrar sesión' }).click()
  await expect(pageA).toHaveURL(/\/login$/)

  const replay = await newContext(browser)
  await replay.addCookies(captured)
  expect((await replay.request.get('/api/crisis')).status()).toBe(401)
  const page = await replay.newPage()
  await page.goto('/crisis')
  await expect(page).toHaveURL(/\/login$/)
  await replay.close()
})

test('límite de login: 6.º intento del mismo par → 429; otro par no consume ese cupo', async ({ browser }) => {
  const ctx = await newContext(browser)
  const page = await ctx.newPage()
  const victim = uniqueEmail('victima')
  for (let i = 0; i < 5; i++) {
    await logIn(page, victim, `intento incorrecto número ${i}`)
    await expect(page.locator('#login-error')).toHaveText('Correo o contraseña incorrectos')
  }
  const sixth = page.waitForResponse((r) => r.url().includes('/api/auth/callback/credentials'))
  await logIn(page, victim, 'sexto intento incorrecto')
  const res = await sixth
  expect(res.status()).toBe(429)
  expect(Number(res.headers()['retry-after'])).toBeGreaterThan(0)
  await expect(page.locator('#login-error')).toHaveText(/^Demasiados intentos/)
  // Same IP, other email: not affected by that pair's bucket.
  await logIn(page, B, 'contraseña incorrecta pero otro par')
  await expect(page.locator('#login-error')).toHaveText('Correo o contraseña incorrectos')
  await logInOk(page, B)
  await ctx.close()
})

test('login: cuerpos JSON (415), claves repetidas (400) y rutas POST desconocidas (404) no llegan a Auth.js', async ({ browser }) => {
  const ctx = await newContext(browser)
  const { csrfToken } = await (await ctx.request.get('/api/auth/csrf')).json()
  const asJson = await ctx.request.post('/api/auth/callback/credentials', {
    headers: { 'Content-Type': 'application/json' },
    data: { email: A, password: PASSWORD, csrfToken },
  })
  expect(asJson.status()).toBe(415)
  const dup = await ctx.request.post('/api/auth/callback/credentials', {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    data: `email=decoy%40example.test&email=${encodeURIComponent(A)}&password=${encodeURIComponent(PASSWORD)}&csrfToken=${csrfToken}`,
  })
  expect(dup.status()).toBe(400)
  expect((await ctx.cookies()).some((c) => c.name.includes('session-token'))).toBe(false)
  for (const path of ['/api/auth/session', '/api/auth/callback/github']) {
    expect((await ctx.request.post(path, { form: { csrfToken } })).status(), path).toBe(404)
  }
  await ctx.close()
})
