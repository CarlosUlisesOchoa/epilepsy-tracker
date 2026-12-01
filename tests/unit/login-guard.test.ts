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

function post(path: string, body: string, contentType = 'application/x-www-form-urlencoded', ip = '203.0.113.20') {
  return POST(
    new NextRequest(`${ORIGIN}${path}`, {
      method: 'POST',
      headers: { 'content-type': contentType, 'x-real-ip': ip },
      body,
    }),
  )
}

function login(email: string | null, ip = '203.0.113.20', path = '/api/auth/callback/credentials') {
  const body = new URLSearchParams({ csrfToken: 't', password: 'wrong password!!' })
  if (email !== null) body.set('email', email)
  return post(path, body.toString(), 'application/x-www-form-urlencoded', ip)
}

const forwardedRequest = (n = 0) => (authMock.handlers.POST.mock.calls[n] as unknown as [Request])[0]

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

  it('refuses unsupported POST auth actions with 404 without calling Auth.js', async () => {
    for (const path of ['/api/auth/callback/github', '/api/auth/session', '/api/auth/signin/credentials', '/api/auth/callback']) {
      expect((await post(path, 'email=a%40b.co&password=x&csrfToken=t')).status, path).toBe(404)
    }
    expect(authMock.handlers.POST).not.toHaveBeenCalled()
  })
})

describe('pair-limit bypass regressions (review round 1)', () => {
  it('(a) JSON bodies are refused with 415 and never reach Auth.js', async () => {
    const json = JSON.stringify({ email: 'victim@example.com', password: 'guess', csrfToken: 't' })
    for (const type of ['application/json', 'application/x-www-form-urlencoded; x=application/json', 'text/plain', '']) {
      expect((await post('/api/auth/callback/credentials', json, type)).status, type).toBe(415)
    }
    expect(authMock.handlers.POST).not.toHaveBeenCalled()
  })

  it('(a) after 5 form attempts, switching to JSON cannot buy more guesses on the victim', async () => {
    for (let i = 0; i < 5; i++) expect((await login('victim@example.com')).status).toBe(200)
    const viaJson = await post(
      '/api/auth/callback/credentials',
      JSON.stringify({ email: 'victim@example.com', password: 'guess', csrfToken: 't' }),
      'application/json',
    )
    expect(viaJson.status).toBe(415)
    expect((await login('victim@example.com')).status).toBe(429)
    expect(authMock.handlers.POST).toHaveBeenCalledTimes(5)
  })

  it('(b) repeated email/password/csrfToken keys are refused with 400', async () => {
    const bodies = [
      'email=decoy%40example.com&email=victim%40example.com&password=guess&csrfToken=t',
      'email=victim%40example.com&password=a&password=b&csrfToken=t',
      'email=victim%40example.com&password=a&csrfToken=t&csrfToken=u',
    ]
    for (const b of bodies) expect((await post('/api/auth/callback/credentials', b)).status, b).toBe(400)
    expect(authMock.handlers.POST).not.toHaveBeenCalled()
  })

  it('(b) the pair bucket charged is the email Auth.js will authenticate', async () => {
    // Exhaust the victim pair, then try to smuggle the victim behind a decoy: refused, not charged to the decoy.
    for (let i = 0; i < 5; i++) await login('victim@example.com')
    const smuggled = await post(
      '/api/auth/callback/credentials',
      'email=decoy%40example.com&password=g&csrfToken=t&email=victim%40example.com',
    )
    expect(smuggled.status).toBe(400)
    expect((await login('decoy@example.com')).status).toBe(200)
    const f = forwardedRequest(5)
    expect(Object.fromEntries(new URLSearchParams(await f.text())).email).toBe('decoy@example.com')
  })

  it('extra slashes in the path are still treated as the credentials callback (guarded)', async () => {
    for (let i = 0; i < 5; i++) expect((await login('victim@example.com', '203.0.113.20', '/api/auth//callback//credentials')).status).toBe(200)
    expect((await login('victim@example.com', '203.0.113.20', '/api/auth/callback/credentials/')).status).toBe(429)
    expect(authMock.handlers.POST).toHaveBeenCalledTimes(5)
  })

  it('the forwarded request has no stale Content-Length and carries the exact parsed text', async () => {
    const body = '\uFEFFemail=a%40b.co&password=x&csrfToken=t'
    const bytes = new TextEncoder().encode(body)
    const res = await POST(
      new NextRequest(`${ORIGIN}/api/auth/callback/credentials`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'content-length': String(bytes.byteLength),
          'x-real-ip': '203.0.113.20',
        },
        body: bytes,
      }),
    )
    expect(res.status).toBe(200)
    const f = forwardedRequest()
    expect(f.headers.get('content-length')).toBeNull()
    expect(await f.text()).toBe('email=a%40b.co&password=x&csrfToken=t') // BOM stripped by the decoder
  })
})
