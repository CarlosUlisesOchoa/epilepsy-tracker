import { createHmac } from 'node:crypto'
import { isIP } from 'node:net'

/**
 * HMAC-SHA256 identifier of the canonical value(s). Parts are JSON-encoded as an array, so
 * ("a|b","c") and ("a","b|c") can never collide. Raw IPs/emails never reach Redis.
 */
export function hashIdentifier(secret: string, parts: readonly string[]): string {
  return createHmac('sha256', secret).update(JSON.stringify(parts)).digest('hex')
}

export const ipIdentifier = (secret: string, ip: string) => hashIdentifier(secret, ['ip', ip])

export const pairIdentifier = (secret: string, ip: string, canonicalEmail: string) =>
  hashIdentifier(secret, ['ip+email', ip, canonicalEmail])

/** Placeholder bucket used in development/test when no proxy header is configured. */
export const LOCAL_IP = 'local'

/**
 * Exactly one trusted source: the header the reverse proxy overwrites (TRUSTED_IP_HEADER,
 * e.g. x-real-ip). X-Forwarded-For is never parsed. Returns null (→ 503) when the header is
 * configured but missing/invalid, which means the request did not come through the proxy.
 */
export function clientIp(headers: Headers, trustedHeader: string | undefined): string | null {
  if (!trustedHeader) return LOCAL_IP
  const raw = headers.get(trustedHeader)?.trim()
  if (!raw || raw.includes(',')) return null
  return isIP(raw) ? raw.toLowerCase() : null
}
