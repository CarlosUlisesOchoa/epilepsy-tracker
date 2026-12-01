import 'server-only'
import { decode } from 'next-auth/jwt'
import { bumpSessionVersion } from '@/lib/auth/users'
import { getConfig } from '@/lib/config'
import { MESSAGES, isSameOrigin, jsonError, logError } from '@/lib/http'

export function sessionCookieName(appUrl: string): string {
  return appUrl.startsWith('https://') ? '__Secure-authjs.session-token' : 'authjs.session-token'
}

function readCookie(header: string | null, name: string): string | null {
  if (!header) return null
  const jar = new Map<string, string>()
  for (const part of header.split(';')) {
    const i = part.indexOf('=')
    if (i > 0) jar.set(part.slice(0, i).trim(), part.slice(i + 1).trim())
  }
  if (jar.has(name)) return jar.get(name)!
  // Auth.js chunks large cookies as name.0, name.1, …
  const chunks: string[] = []
  for (let n = 0; jar.has(`${name}.${n}`); n++) chunks.push(jar.get(`${name}.${n}`)!)
  return chunks.length ? chunks.join('') : null
}

export type RevokeResult = { ok: true } | { ok: false; response: Response }

/**
 * Logout step 1 (before Auth.js clears the cookie): same-origin check, then bump the user's
 * session_version so every copy of the cookie stops working. Unlike Auth.js' events.signOut
 * (whose errors are swallowed while the cookie is cleared anyway), a failed DB update here
 * aborts the logout with a visible 500 and the cookie is left in place so the user can retry.
 * A missing/undecryptable/expired token has nothing to revoke and proceeds.
 */
export async function revokeSessionForLogout(req: Request): Promise<RevokeResult> {
  const cfg = getConfig()
  if (!isSameOrigin(req, cfg.APP_URL)) {
    return { ok: false, response: jsonError(403, 'forbidden_origin', MESSAGES.forbiddenOrigin) }
  }
  const name = sessionCookieName(cfg.APP_URL)
  const raw = readCookie(req.headers.get('cookie'), name)
  if (!raw) return { ok: true }

  let sub: unknown
  try {
    const token = await decode({ token: raw, secret: cfg.SESSION_SECRET, salt: name })
    sub = token?.sub
  } catch {
    return { ok: true } // not a token we issued: nothing to revoke
  }
  if (typeof sub !== 'string') return { ok: true }

  try {
    await bumpSessionVersion(sub)
    return { ok: true }
  } catch (error) {
    logError('logout', error)
    return {
      ok: false,
      response: jsonError(500, 'logout_failed', 'No se pudo cerrar la sesión. Inténtalo de nuevo.'),
    }
  }
}
