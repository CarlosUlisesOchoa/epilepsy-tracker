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

function signout(headers: Record<string, string>) {
  return POST(
    new NextRequest(`${ORIGIN}/api/auth/signout`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
      body: 'csrfToken=t&callbackUrl=%2Flogin',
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
})
