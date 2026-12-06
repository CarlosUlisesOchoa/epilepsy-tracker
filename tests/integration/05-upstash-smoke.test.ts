import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { UpstashRateLimitBackend } from '@/lib/rate-limit/upstash'

/**
 * Optional smoke test against an ISOLATED Upstash database (staging/test only, never
 * production). Skips cleanly unless both variables are set. Keys use a throwaway environment
 * name so they can never collide with real buckets.
 */
const url = process.env.UPSTASH_SMOKE_REDIS_REST_URL
const token = process.env.UPSTASH_SMOKE_REDIS_REST_TOKEN

describe.skipIf(!url || !token)('Upstash smoke (isolated database)', () => {
  it('6th login attempt for the same pair is refused; another pair is not', async () => {
    const backend = new UpstashRateLimitBackend({ url: url!, token: token!, appEnv: `smoke-${randomUUID()}` })
    const pair = randomUUID()
    for (let i = 0; i < 5; i++) expect((await backend.limit('login-pair', pair)).success).toBe(true)
    const sixth = await backend.limit('login-pair', pair)
    expect(sixth.success).toBe(false)
    expect(sixth.reset).toBeGreaterThan(Date.now())
    expect((await backend.limit('login-pair', randomUUID())).success).toBe(true)
  })
})
