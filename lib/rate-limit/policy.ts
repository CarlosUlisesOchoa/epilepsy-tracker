/** Initial limits from the plan. Every attempt counts (not only failures). */
export const RATE_LIMITS = {
  'login-ip': { limit: 30, windowSeconds: 15 * 60 },
  'login-pair': { limit: 5, windowSeconds: 15 * 60 },
  'signup-ip': { limit: 5, windowSeconds: 60 * 60 },
  'signup-pair': { limit: 3, windowSeconds: 60 * 60 },
} as const

export type RateLimitOperation = keyof typeof RATE_LIMITS

export type LimitOutcome = {
  success: boolean
  /** Unix epoch milliseconds when the window frees a slot. */
  reset: number
  /** @upstash/ratelimit reports `timeout` (with success=true!) when Redis did not answer. */
  reason?: string
}

export interface RateLimitBackend {
  limit(operation: RateLimitOperation, identifier: string): Promise<LimitOutcome>
}

/** Key prefix per environment and operation: epilepsy:<env>:<operation>. */
export function keyPrefix(appEnv: string, operation: RateLimitOperation): string {
  return `epilepsy:${appEnv}:${operation}`
}
