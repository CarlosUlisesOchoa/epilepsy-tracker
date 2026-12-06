import { RATE_LIMITS, type LimitOutcome, type RateLimitBackend, type RateLimitOperation } from './policy'

/** In-process sliding-window log. Development/test only (config forbids it in staging/production). */
export class MemoryRateLimitBackend implements RateLimitBackend {
  private hits = new Map<string, number[]>()

  constructor(private readonly now: () => number = Date.now) {}

  async limit(operation: RateLimitOperation, identifier: string): Promise<LimitOutcome> {
    const { limit, windowSeconds } = RATE_LIMITS[operation]
    const windowMs = windowSeconds * 1000
    const now = this.now()
    const key = `${operation}:${identifier}`
    const recent = (this.hits.get(key) ?? []).filter((t) => t > now - windowMs)
    if (recent.length >= limit) {
      this.hits.set(key, recent)
      return { success: false, reset: recent[0]! + windowMs }
    }
    recent.push(now)
    this.hits.set(key, recent)
    return { success: true, reset: recent[0]! + windowMs }
  }

  reset(): void {
    this.hits.clear()
  }
}
