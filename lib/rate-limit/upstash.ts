import { Ratelimit } from '@upstash/ratelimit'
import { Redis } from '@upstash/redis'
import {
  RATE_LIMITS,
  keyPrefix,
  type LimitOutcome,
  type RateLimitBackend,
  type RateLimitOperation,
} from './policy'

export const UPSTASH_TIMEOUT_MS = 1500

type LimiterFactory = (operation: RateLimitOperation) => Pick<Ratelimit, 'limit'>

/** Distributed sliding window on Upstash Redis (https://upstash.com/docs/redis/sdks/ratelimit-ts). */
export class UpstashRateLimitBackend implements RateLimitBackend {
  private limiters = new Map<RateLimitOperation, Pick<Ratelimit, 'limit'>>()
  private readonly factory: LimiterFactory

  constructor(opts: { url: string; token: string; appEnv: string } | { factory: LimiterFactory }) {
    if ('factory' in opts) {
      this.factory = opts.factory
    } else {
      const redis = new Redis({ url: opts.url, token: opts.token, retry: { retries: 1 } })
      this.factory = (operation) =>
        new Ratelimit({
          redis,
          limiter: Ratelimit.slidingWindow(RATE_LIMITS[operation].limit, `${RATE_LIMITS[operation].windowSeconds} s`),
          prefix: keyPrefix(opts.appEnv, operation),
          analytics: false,
          timeout: UPSTASH_TIMEOUT_MS,
        })
    }
  }

  async limit(operation: RateLimitOperation, identifier: string): Promise<LimitOutcome> {
    let limiter = this.limiters.get(operation)
    if (!limiter) {
      limiter = this.factory(operation)
      this.limiters.set(operation, limiter)
    }
    const res = await limiter.limit(identifier)
    // The SDK fails OPEN on timeout ({ success: true, reason: 'timeout' }); we fail closed.
    if (res.reason === 'timeout') throw new Error('rate limit backend timed out')
    return { success: res.success, reset: res.reset, reason: res.reason }
  }
}
