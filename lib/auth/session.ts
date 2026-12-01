import 'server-only'
import { auth } from '@/auth'

/**
 * Node-side session check for every read/write: Auth.js verifies the encrypted JWT and its
 * expiry, and our jwt callback re-checks absolute lifetime, user existence and version.
 * Returns the user id or null (→ 401 / redirect).
 */
export async function getSessionUserId(): Promise<string | null> {
  try {
    const session = await auth()
    const id = (session?.user as { id?: unknown } | undefined)?.id
    return typeof id === 'string' && id ? id : null
  } catch {
    return null
  }
}
