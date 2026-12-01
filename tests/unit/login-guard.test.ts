import { beforeEach, describe, expect, it, vi } from 'vitest'

const authMock = vi.hoisted(() => ({
  handlers: { GET: vi.fn(), POST: vi.fn(async () => new Response(JSON.stringify({ url: 'http://localhost:3999' }))) },
}))
vi.mock('@/auth', () => authMock)

import { NextRequest } from 'next/server'
import { POST } from '@/app/api/auth/[...nextauth]/route'
import { resetConfigForTests } from '@/lib/config'
import { setRateLimitBackend } from '@/lib/rate-limit'
import { MemoryRateLimitBackend } from '@/lib/rate-limit/memory'
import { applyTestEnv } from '../support/env'

const ORIGIN = 'http://localhost:3999'

function login(email: string | null, ip = '203.0.113.20', path = '/api/auth/callback/credentials') {
  const body = new URLSearchParams({ csrfToken: 't', password: 'wrong password!!' })
  if (email !== null) body.set('email', email)
  return POST(
    new NextRequest(`${ORIGIN}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-real-ip': ip },
      body: body.toString(),
    }),
  )
}

beforeEach(() => {
  applyTestEnv({ TRUSTED_IP_HEADER: 'x-real-ip' })
  resetConfigForTests()
  setRateLimitBackend(new MemoryRateLimitBackend())
  authMock.handlers.POST.mockClear()
})

describe('POST /api/auth/callback/credentials rate limiting (before bcrypt)', () => {
  it('passes the untouched body to Auth.js when allowed', async () => {
    const res = await login('A@Example.com')
    expect(res.status).toBe(200)
    expect(authMock.handlers.POST).toHaveBeenCalledTimes(1)
    const forwarded = (authMock.handlers.POST.mock.calls[0] as unknown as [Request])[0]
    expect(new URLSearchParams(await forwarded.text()).get('email')).toBe('A@Example.com')
  })

  it('6th attempt of the same IP+email in 15 min → 429 + Retry-After; another pair is not affected', async () => {
    for (let i = 0; i < 5; i++) expect((await login('victim@example.com')).status).toBe(200)
    const sixth = await login(' VICTIM@example.com ') // same canonical pair
    expect(sixth.status).toBe(429)
    expect(Number(sixth.headers.get('retry-after'))).toBeGreaterThan(0)
    const body = await sixth.json()
    expect(body.url).toBe(`${ORIGIN}/login?error=rate_limited&code=rate_limited`) // Auth.js client shape
    expect(body.message).toMatch(/^Demasiados intentos/)
    expect(authMock.handlers.POST).toHaveBeenCalledTimes(5) // Auth.js (and bcrypt) never ran
    expect((await login('other@example.com')).status).toBe(200)
    expect((await login('victim@example.com', '198.51.100.77')).status).toBe(200) // no global account lock
  })

  it('31st attempt from one IP in 15 min → 429, counting bodies without email', async () => {
    for (let i = 0; i < 30; i++) expect((await login(i % 2 ? null : `u${i}@example.com`)).status).toBe(200)
    expect((await login('fresh@example.com')).status).toBe(429)
  })

  it('503 without invoking Auth.js when the limiter errors or times out', async () => {
    setRateLimitBackend({ limit: async () => Promise.reject(new Error('down')) })
    const res = await login('a@example.com')
    expect(res.status).toBe(503)
    expect((await res.json()).url).toContain('/login?error=unavailable')
    setRateLimitBackend({ limit: async () => ({ success: true, reason: 'timeout', reset: 0 }) })
    expect((await login('a@example.com')).status).toBe(503)
    expect(authMock.handlers.POST).not.toHaveBeenCalled()
  })

  it('pair-bucket failure also yields 503 (IP bucket ok)', async () => {
    let n = 0
    setRateLimitBackend({
      limit: async () => (n++ === 0 ? { success: true, reset: 0 } : Promise.reject(new Error('down'))),
    })
    expect((await login('a@example.com')).status).toBe(503)
    expect(authMock.handlers.POST).not.toHaveBeenCalled()
  })

  it('does not throttle other Auth.js POST actions (signout keeps native CSRF)', async () => {
    setRateLimitBackend({ limit: async () => Promise.reject(new Error('down')) })
    await login('a@example.com', '1.1.1.1', '/api/auth/signout')
    expect(authMock.handlers.POST).toHaveBeenCalledTimes(1)
  })
})
