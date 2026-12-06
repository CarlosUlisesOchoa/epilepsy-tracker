import 'server-only'
import { getConfig } from '@/lib/config'
import { MemoryRateLimitBackend } from './memory'
import { RATE_LIMITS, type RateLimitBackend, type RateLimitOperation } from './policy'
import { UpstashRateLimitBackend } from './upstash'

export { clientIp, ipIdentifier, pairIdentifier } from './keys'
export type { RateLimitOperation } from './policy'

export type RateDecision =
  | { kind: 'allowed' }
  | { kind: 'limited'; retryAfterSeconds: number }
  | { kind: 'unavailable' }

let backend: RateLimitBackend | null = null

function resolveBackend(): RateLimitBackend {
  if (backend) return backend
  const cfg = getConfig()
  backend =
    cfg.RATE_LIMIT_BACKEND === 'memory'
      ? new MemoryRateLimitBackend()
      : new UpstashRateLimitBackend({
          url: cfg.UPSTASH_REDIS_REST_URL!,
          token: cfg.UPSTASH_REDIS_REST_TOKEN!,
          appEnv: cfg.APP_ENV,
        })
  return backend
}

/** Test seam: inject a backend (null re-resolves from config). */
export function setRateLimitBackend(next: RateLimitBackend | null): void {
  backend = next
}

/**
 * Spends one attempt. Fails CLOSED: any error/timeout → `unavailable` (callers answer 503 and
 * must not authenticate or create a user).
 */
export async function consume(
  operation: RateLimitOperation,
  identifier: string,
  now: () => number = Date.now,
): Promise<RateDecision> {
  try {
    const res = await resolveBackend().limit(operation, identifier)
    if (res.reason === 'timeout') return { kind: 'unavailable' }
    if (res.success) return { kind: 'allowed' }
    const fallback = RATE_LIMITS[operation].windowSeconds
    const seconds = Number.isFinite(res.reset) ? Math.ceil((res.reset - now()) / 1000) : fallback
    return { kind: 'limited', retryAfterSeconds: Math.min(Math.max(1, seconds), fallback) }
  } catch (error) {
    console.error('[rate-limit] backend unavailable', { operation, error: (error as Error)?.name })
    return { kind: 'unavailable' }
  }
}
