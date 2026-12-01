export const AUTH_BASE_PATH = '/api/auth'

/**
 * Mirrors @auth/core parseActionAndProviderId: the segments after the base path, ignoring
 * empty ones (so "/api/auth//callback///credentials" → ["callback", "credentials"]). Our route
 * decides on these parsed segments, never on the raw pathname string.
 */
export function authSegments(pathname: string): string[] | null {
  if (!pathname.startsWith(AUTH_BASE_PATH)) return null
  const rest = pathname.slice(AUTH_BASE_PATH.length)
  if (rest && !rest.startsWith('/')) return null
  return rest.split('/').filter(Boolean)
}

export type AuthPostAction = 'credentials' | 'signout' | 'unsupported'

/** The only POST actions this app supports; everything else is refused (404). */
export function classifyAuthPost(pathname: string): AuthPostAction {
  const s = authSegments(pathname)
  if (!s) return 'unsupported'
  if (s.length === 2 && s[0] === 'callback' && s[1] === 'credentials') return 'credentials'
  if (s.length === 1 && s[0] === 'signout') return 'signout'
  return 'unsupported'
}
