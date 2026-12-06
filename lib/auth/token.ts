/**
 * Session token rules, kept free of Next/Auth.js imports so they can be unit-tested with a
 * fake clock and lookup. Auth.js encrypts the JWT (JWE) and checks its own `exp`; on top of
 * that every read/write re-validates: absolute 8 h lifetime since authentication, the user
 * still exists, and the session version still matches (logout bumps it).
 */

export const SESSION_MAX_AGE_SECONDS = 8 * 60 * 60
const CLOCK_SKEW_SECONDS = 60

export type SessionClaims = {
  sub?: string
  /** session_version at sign-in */
  sv?: number
  /** authentication time (epoch seconds) */
  authTime?: number
  [key: string]: unknown
}

export type TokenDeps = {
  lookupSessionVersion: (userId: string) => Promise<number | null>
  nowSeconds?: () => number
}

const defaultNow = () => Math.floor(Date.now() / 1000)

/** Pure absolute-lifetime check (also safe for the edge). */
export function isWithinAbsoluteLifetime(authTime: unknown, nowSeconds: number): boolean {
  if (typeof authTime !== 'number' || !Number.isFinite(authTime)) return false
  if (authTime > nowSeconds + CLOCK_SKEW_SECONDS) return false
  return nowSeconds - authTime < SESSION_MAX_AGE_SECONDS
}

/** Implementation of the Auth.js `jwt` callback. Returning null ends the session. */
export async function resolveToken(
  { token, user }: { token: SessionClaims; user?: { id?: string; sessionVersion?: number } | null },
  deps: TokenDeps,
): Promise<SessionClaims | null> {
  const now = (deps.nowSeconds ?? defaultNow)()
  if (user) {
    if (typeof user.id !== 'string' || typeof user.sessionVersion !== 'number') return null
    // Only the minimum: id, version, auth time. No email, name or clinical data.
    return { sub: user.id, sv: user.sessionVersion, authTime: now }
  }
  if (typeof token.sub !== 'string' || typeof token.sv !== 'number') return null
  if (!isWithinAbsoluteLifetime(token.authTime, now)) return null
  const current = await deps.lookupSessionVersion(token.sub)
  if (current === null || current !== token.sv) return null
  return token
}
