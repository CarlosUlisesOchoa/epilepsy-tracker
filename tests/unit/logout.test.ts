import { beforeEach, describe, expect, it, vi } from 'vitest'

const authMock = vi.hoisted(() => ({
  handlers: {
    GET: vi.fn(),
    POST: vi.fn(
      async () =>
        new Response(JSON.stringify({ url: 'http://localhost:3999/login' }), {
          headers: { 'set-cookie': 'authjs.session-token=; Max-Age=0; Path=/' },
        }),
    ),
  },
}))
vi.mock('@/auth', () => authMock)
const users = vi.hoisted(() => ({ bumpSessionVersion: vi.fn(), getSessionVersion: vi.fn() }))
vi.mock('@/lib/auth/users', () => users)

import { createHash } from 'node:crypto'
import { encode } from 'next-auth/jwt'
import { NextRequest } from 'next/server'
import { POST } from '@/app/api/auth/[...nextauth]/route'
import { resetConfigForTests } from '@/lib/config'
import { TEST_ENV, applyTestEnv } from '../support/env'

const ORIGIN = 'http://localhost:3999'
const UID = '6f1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f'
const COOKIE = 'authjs.session-token'

async function sessionCookie(sub = UID) {
  const token = await encode({ token: { sub, sv: 1, authTime: Math.floor(Date.now() / 1000) }, secret: TEST_ENV.SESSION_SECRET, salt: COOKIE })
  return `${COOKIE}=${token}`
}

const CSRF_TOKEN = 'a'.repeat(64)
/** Cookie exactly as Auth.js issues it: "token|sha256hex(token + secret)". */
const csrfCookie = (token = CSRF_TOKEN, secret: string = TEST_ENV.SESSION_SECRET) =>
  // URL-encoded as Auth.js serializes it ("|" → "%7C").
  `authjs.csrf-token=${encodeURIComponent(`${token}|${createHash('sha256').update(`${token}${secret}`).digest('hex')}`)}`

function signout(headers: Record<string, string>, body = `csrfToken=${CSRF_TOKEN}&callbackUrl=%2Flogin`) {
  const cookie = [csrfCookie(), headers.cookie].filter(Boolean).join('; ')
  return POST(
    new NextRequest(`${ORIGIN}/api/auth/signout`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers, cookie },
      body,
    }),
  )
}

beforeEach(() => {
  applyTestEnv()
  resetConfigForTests()
  users.bumpSessionVersion.mockReset()
  authMock.handlers.POST.mockClear()
})

describe('POST /api/auth/signout (own revocation before Auth.js clears the cookie)', () => {
  it('bumps session_version for the token owner, then lets Auth.js (CSRF) clear the cookie', async () => {
    const res = await signout({ origin: ORIGIN, cookie: await sessionCookie() })
    expect(res.status).toBe(200)
    expect(users.bumpSessionVersion).toHaveBeenCalledWith(UID)
    expect(authMock.handlers.POST).toHaveBeenCalledTimes(1)
    expect(users.bumpSessionVersion.mock.invocationCallOrder[0]!).toBeLessThan(authMock.handlers.POST.mock.invocationCallOrder[0]!)
  })

  it('fails visibly (500) and keeps the cookie when the revocation cannot be stored', async () => {
    users.bumpSessionVersion.mockRejectedValue(new Error('db down'))
    const res = await signout({ origin: ORIGIN, cookie: await sessionCookie() })
    expect(res.status).toBe(500)
    expect((await res.json()).error.message).toBe('No se pudo cerrar la sesión. Inténtalo de nuevo.')
    expect(res.headers.get('set-cookie')).toBeNull()
    expect(authMock.handlers.POST).not.toHaveBeenCalled()
  })

  it('rejects a foreign or missing Origin with 403 and revokes nothing', async () => {
    const cookie = await sessionCookie()
    expect((await signout({ origin: 'https://evil.example', cookie })).status).toBe(403)
    expect((await signout({ cookie })).status).toBe(403)
    expect(users.bumpSessionVersion).not.toHaveBeenCalled()
    expect(authMock.handlers.POST).not.toHaveBeenCalled()
  })

  it('without a valid token there is nothing to revoke; Auth.js still clears cookies', async () => {
    expect((await signout({ origin: ORIGIN })).status).toBe(200)
    expect((await signout({ origin: ORIGIN, cookie: `${COOKIE}=garbage` })).status).toBe(200)
    const foreign = await encode({ token: { sub: UID }, secret: 'another-secret-another-secret-another-secret', salt: COOKIE })
    expect((await signout({ origin: ORIGIN, cookie: `${COOKIE}=${foreign}` })).status).toBe(200)
    expect(users.bumpSessionVersion).not.toHaveBeenCalled()
    expect(authMock.handlers.POST).toHaveBeenCalledTimes(3)
  })

  it('rejects a missing, wrong, repeated or forged csrfToken with 403 BEFORE any bump', async () => {
    const session = await sessionCookie()
    const cases: [string, Record<string, string>][] = [
      ['callbackUrl=%2Flogin', { origin: ORIGIN, cookie: session }], // missing token
      [`csrfToken=${'b'.repeat(64)}`, { origin: ORIGIN, cookie: session }], // wrong token
      [`csrfToken=${CSRF_TOKEN}&csrfToken=${CSRF_TOKEN}`, { origin: ORIGIN, cookie: session }], // repeated
    ]
    for (const [body, headers] of cases) {
      const res = await signout(headers, body)
      expect(res.status, body).toBe(403)
      expect(res.headers.get('set-cookie')).toBeNull()
    }
    // Forged cookie: attacker-chosen token with a hash made without the server secret.
    const forged = await POST(
      new NextRequest(`${ORIGIN}/api/auth/signout`, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          'content-type': 'application/x-www-form-urlencoded',
          cookie: `${csrfCookie('evil', 'not-the-secret')}; ${session}`,
        },
        body: 'csrfToken=evil',
      }),
    )
    expect(forged.status).toBe(403)
    // No csrf cookie at all.
    const noCookie = await POST(
      new NextRequest(`${ORIGIN}/api/auth/signout`, {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded', cookie: session },
        body: `csrfToken=${CSRF_TOKEN}`,
      }),
    )
    expect(noCookie.status).toBe(403)
    expect(users.bumpSessionVersion).not.toHaveBeenCalled()
    expect(authMock.handlers.POST).not.toHaveBeenCalled()
  })

  it('refuses non-form bodies with 415 and forwards the verified body to Auth.js', async () => {
    const res = await signout({ origin: ORIGIN, 'content-type': 'application/json' }, JSON.stringify({ csrfToken: CSRF_TOKEN }))
    expect(res.status).toBe(415)
    expect(users.bumpSessionVersion).not.toHaveBeenCalled()
    await signout({ origin: ORIGIN, cookie: await sessionCookie() })
    const forwarded = (authMock.handlers.POST.mock.calls[0] as unknown as [Request])[0]
    expect(forwarded.headers.get('content-length')).toBeNull()
    expect(new URLSearchParams(await forwarded.text()).get('csrfToken')).toBe(CSRF_TOKEN)
  })
})
