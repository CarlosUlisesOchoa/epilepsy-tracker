import { beforeEach, describe, expect, it, vi } from 'vitest'

const users = vi.hoisted(() => ({ createUserIfAbsent: vi.fn() }))
vi.mock('@/lib/auth/users', () => users)
const pw = vi.hoisted(() => ({ hashPassword: vi.fn(async () => '$2b$12$fakehash') }))
vi.mock('@/lib/auth/password', () => pw)

import { POST } from '@/app/api/auth/signup/route'
import { resetConfigForTests } from '@/lib/config'
import { setRateLimitBackend } from '@/lib/rate-limit'
import { MemoryRateLimitBackend } from '@/lib/rate-limit/memory'
import { applyTestEnv } from '../support/env'

const ORIGIN = 'http://localhost:3999'
const ACCEPTED = 'Puedes intentar iniciar sesión con tus credenciales'
const PASSWORD = 'una frase de prueba larga'

function signup(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new Request(`${ORIGIN}/api/auth/signup`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json', 'x-real-ip': '203.0.113.9', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  )
}

beforeEach(() => {
  applyTestEnv({ TRUSTED_IP_HEADER: 'x-real-ip' })
  resetConfigForTests()
  setRateLimitBackend(new MemoryRateLimitBackend())
  users.createUserIfAbsent.mockReset()
  pw.hashPassword.mockClear()
})

describe('POST /api/auth/signup', () => {
  it('answers identically for a new and a duplicate email, without signing in', async () => {
    users.createUserIfAbsent.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    const fresh = await signup({ email: 'New@Example.com', password: PASSWORD })
    const dup = await signup({ email: 'new@example.com', password: PASSWORD + 'x' }, { 'x-real-ip': '203.0.113.10' })
    expect(fresh.status).toBe(200)
    expect(dup.status).toBe(200)
    expect(await fresh.json()).toEqual({ message: ACCEPTED })
    expect(await dup.json()).toEqual({ message: ACCEPTED })
    expect(fresh.headers.get('set-cookie')).toBeNull()
    expect(fresh.headers.get('cache-control')).toBe('private, no-store')
    expect(users.createUserIfAbsent).toHaveBeenNthCalledWith(1, 'new@example.com', '$2b$12$fakehash')
    expect(pw.hashPassword).toHaveBeenCalledTimes(2) // duplicate path also hashes (timing)
  })

  it('rejects foreign/missing Origin (403) and non-JSON (415)', async () => {
    expect((await signup({}, { origin: 'https://evil.example' })).status).toBe(403)
    const noOrigin = await POST(
      new Request(`${ORIGIN}/api/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }),
    )
    expect(noOrigin.status).toBe(403)
    expect((await signup('email=a', { 'content-type': 'application/x-www-form-urlencoded' })).status).toBe(415)
    expect(users.createUserIfAbsent).not.toHaveBeenCalled()
  })

  it('validates in the server: 400 with Spanish message, 413 for big bodies', async () => {
    const short = await signup({ email: 'a@example.com', password: 'corta' })
    expect(short.status).toBe(400)
    expect((await short.json()).error.message).toMatch(/al menos 15 caracteres/)
    expect((await signup({ email: 'a@example.com', password: 'ñ'.repeat(37) })).status).toBe(400)
    expect((await signup('{not json')).status).toBe(400)
    expect((await signup({ email: 'a@example.com', password: 'x'.repeat(5000) })).status).toBe(413)
    expect(users.createUserIfAbsent).not.toHaveBeenCalled()
  })

  it('limits 3 per IP+email per hour with 429 + Retry-After', async () => {
    users.createUserIfAbsent.mockResolvedValue(false)
    for (let i = 0; i < 3; i++) expect((await signup({ email: 'p@example.com', password: PASSWORD })).status).toBe(200)
    const fourth = await signup({ email: 'p@example.com', password: PASSWORD })
    expect(fourth.status).toBe(429)
    expect(Number(fourth.headers.get('retry-after'))).toBeGreaterThan(0)
    expect((await fourth.json()).error.message).toMatch(/^Demasiados intentos/)
  })

  it('limits 5 per IP per hour, counting invalid bodies too', async () => {
    for (let i = 0; i < 5; i++) expect((await signup('{bad')).status).toBe(400)
    const sixth = await signup({ email: 'q@example.com', password: PASSWORD })
    expect(sixth.status).toBe(429)
    // Another IP is unaffected.
    users.createUserIfAbsent.mockResolvedValue(true)
    expect((await signup({ email: 'q@example.com', password: PASSWORD }, { 'x-real-ip': '198.51.100.1' })).status).toBe(200)
  })

  it('returns 503 and creates no user when the limiter fails or times out', async () => {
    setRateLimitBackend({ limit: async () => Promise.reject(new Error('down')) })
    expect((await signup({ email: 'r@example.com', password: PASSWORD })).status).toBe(503)
    setRateLimitBackend({ limit: async () => ({ success: true, reason: 'timeout', reset: 0 }) })
    expect((await signup({ email: 'r@example.com', password: PASSWORD })).status).toBe(503)
    expect(users.createUserIfAbsent).not.toHaveBeenCalled()
    expect(pw.hashPassword).not.toHaveBeenCalled()
  })

  it('returns 503 when the trusted IP header is missing (request bypassed the proxy)', async () => {
    const res = await POST(
      new Request(`${ORIGIN}/api/auth/signup`, {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/json', 'x-forwarded-for': '1.2.3.4' },
        body: JSON.stringify({ email: 's@example.com', password: PASSWORD }),
      }),
    )
    expect(res.status).toBe(503)
  })
})
