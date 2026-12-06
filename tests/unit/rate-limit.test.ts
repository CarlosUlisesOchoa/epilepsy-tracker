import { afterEach, describe, expect, it, vi } from 'vitest'

const ratelimitCtor = vi.hoisted(() => vi.fn())
vi.mock('@upstash/ratelimit', () => {
  class Ratelimit {
    static slidingWindow = (limit: number, window: string) => ({ kind: 'sliding', limit, window })
    opts: unknown
    constructor(opts: unknown) {
      ratelimitCtor(opts)
      this.opts = opts
    }
    async limit() {
      return { success: true, reset: Date.now() + 1000, limit: 1, remaining: 0, pending: Promise.resolve() }
    }
  }
  return { Ratelimit }
})

import { consume, setRateLimitBackend } from '@/lib/rate-limit'
import { clientIp, hashIdentifier, ipIdentifier, pairIdentifier } from '@/lib/rate-limit/keys'
import { MemoryRateLimitBackend } from '@/lib/rate-limit/memory'
import { RATE_LIMITS, keyPrefix } from '@/lib/rate-limit/policy'
import { UPSTASH_TIMEOUT_MS, UpstashRateLimitBackend } from '@/lib/rate-limit/upstash'

const SECRET = 'k'.repeat(40)

afterEach(() => setRateLimitBackend(null))

describe('identifiers', () => {
  it('are HMAC-SHA256 hex, deterministic and secret-dependent', () => {
    const a = ipIdentifier(SECRET, '203.0.113.7')
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    expect(ipIdentifier(SECRET, '203.0.113.7')).toBe(a)
    expect(ipIdentifier('z'.repeat(40), '203.0.113.7')).not.toBe(a)
    expect(a).not.toContain('203.0.113.7')
  })
  it('delimit IP+email unambiguously', () => {
    expect(hashIdentifier(SECRET, ['a|b', 'c'])).not.toBe(hashIdentifier(SECRET, ['a', 'b|c']))
    expect(pairIdentifier(SECRET, '1.2.3.4', 'x@y.z')).not.toBe(ipIdentifier(SECRET, '1.2.3.4'))
  })
  it('prefix keys per environment and operation', () => {
    expect(keyPrefix('staging', 'login-pair')).toBe('epilepsy:staging:login-pair')
    expect(keyPrefix('production', 'signup-ip')).toBe('epilepsy:production:signup-ip')
  })
})

describe('client IP: single trusted source', () => {
  const h = (o: Record<string, string>) => new Headers(o)
  it('uses a local bucket only when no header is configured (dev/test)', () => {
    expect(clientIp(h({ 'x-forwarded-for': '6.6.6.6' }), undefined)).toBe('local')
  })
  it('reads only the configured header and never X-Forwarded-For', () => {
    expect(clientIp(h({ 'x-real-ip': '198.51.100.4', 'x-forwarded-for': '6.6.6.6' }), 'x-real-ip')).toBe('198.51.100.4')
    expect(clientIp(h({ 'x-forwarded-for': '6.6.6.6' }), 'x-real-ip')).toBeNull()
  })
  it('rejects lists and non-IP values', () => {
    expect(clientIp(h({ 'x-real-ip': '1.1.1.1, 2.2.2.2' }), 'x-real-ip')).toBeNull()
    expect(clientIp(h({ 'x-real-ip': 'evil' }), 'x-real-ip')).toBeNull()
    expect(clientIp(h({ 'x-real-ip': '2001:DB8::1' }), 'x-real-ip')).toBe('2001:db8::1')
  })
})

describe('sliding windows (memory backend)', () => {
  it('limits per operation and recovers after the window', async () => {
    let now = 1_000_000
    const mem = new MemoryRateLimitBackend(() => now)
    for (let i = 0; i < 5; i++) expect((await mem.limit('login-pair', 'p')).success).toBe(true)
    const sixth = await mem.limit('login-pair', 'p')
    expect(sixth.success).toBe(false)
    expect(sixth.reset).toBe(1_000_000 + 15 * 60 * 1000)
    expect((await mem.limit('login-pair', 'other-pair')).success).toBe(true) // independent bucket
    now += 15 * 60 * 1000 + 1
    expect((await mem.limit('login-pair', 'p')).success).toBe(true)
  })
  it('uses the planned initial limits', () => {
    expect(RATE_LIMITS['login-ip']).toEqual({ limit: 30, windowSeconds: 900 })
    expect(RATE_LIMITS['login-pair']).toEqual({ limit: 5, windowSeconds: 900 })
    expect(RATE_LIMITS['signup-ip']).toEqual({ limit: 5, windowSeconds: 3600 })
    expect(RATE_LIMITS['signup-pair']).toEqual({ limit: 3, windowSeconds: 3600 })
  })
})

describe('consume()', () => {
  it('returns Retry-After seconds when limited', async () => {
    setRateLimitBackend({ limit: async () => ({ success: false, reset: 10_000 + 90_500 }) })
    expect(await consume('login-pair', 'x', () => 10_000)).toEqual({ kind: 'limited', retryAfterSeconds: 91 })
  })
  it('fails closed on backend errors', async () => {
    setRateLimitBackend({ limit: async () => Promise.reject(new Error('ECONNRESET')) })
    expect(await consume('login-ip', 'x')).toEqual({ kind: 'unavailable' })
  })
  it("converts the SDK's permissive timeout (success=true, reason=timeout) into unavailable", async () => {
    const backend = new UpstashRateLimitBackend({
      factory: () => ({
        limit: async () => ({ success: true, reason: 'timeout', reset: 0, limit: 0, remaining: 0, pending: Promise.resolve() }),
      }) as never,
    })
    setRateLimitBackend(backend)
    expect(await consume('login-ip', 'x')).toEqual({ kind: 'unavailable' })
    setRateLimitBackend({ limit: async () => ({ success: true, reason: 'timeout', reset: 0 }) })
    expect(await consume('signup-ip', 'x')).toEqual({ kind: 'unavailable' })
  })
})

describe('Upstash wiring', () => {
  it('creates one sliding-window limiter per operation with env-scoped prefix and timeout', async () => {
    ratelimitCtor.mockClear()
    const backend = new UpstashRateLimitBackend({ url: 'https://fake.upstash.io', token: 't', appEnv: 'staging' })
    await backend.limit('login-pair', 'id1')
    await backend.limit('login-pair', 'id2')
    await backend.limit('signup-ip', 'id3')
    expect(ratelimitCtor).toHaveBeenCalledTimes(2)
    const first = ratelimitCtor.mock.calls[0]![0]
    expect(first).toMatchObject({
      prefix: 'epilepsy:staging:login-pair',
      limiter: { kind: 'sliding', limit: 5, window: '900 s' },
      timeout: UPSTASH_TIMEOUT_MS,
      analytics: false,
    })
    expect(ratelimitCtor.mock.calls[1]![0]).toMatchObject({
      prefix: 'epilepsy:staging:signup-ip',
      limiter: { kind: 'sliding', limit: 5, window: '3600 s' },
    })
  })
})
