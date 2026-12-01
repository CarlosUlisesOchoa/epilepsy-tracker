import 'server-only'
import { createHash, timingSafeEqual } from 'node:crypto'
import { decode } from 'next-auth/jwt'
import { bumpSessionVersion } from '@/lib/auth/users'
import { getConfig } from '@/lib/config'
import { MESSAGES, isSameOrigin, jsonError, logError, readBodyLimited } from '@/lib/http'
import { isStrictFormContentType } from '@/lib/auth/login-guard'

export function sessionCookieName(appUrl: string): string {
  return appUrl.startsWith('https://') ? '__Secure-authjs.session-token' : 'authjs.session-token'
}

export function csrfCookieName(appUrl: string): string {
  return appUrl.startsWith('https://') ? '__Host-authjs.csrf-token' : 'authjs.csrf-token'
}

const LOGOUT_BODY_MAX_BYTES = 4 * 1024

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  return ab.length === bb.length && timingSafeEqual(ab, bb)
}

/**
 * Same double-submit check as @auth/core createCSRFToken: the cookie is "token|hash" with
 * hash = sha256hex(token + secret), and the POSTed csrfToken must equal that token.
 */
export function isValidCsrf(cookieValue: string | null, bodyToken: string | null, secret: string): boolean {
  if (!cookieValue || !bodyToken) return false
  const [token, hash, ...rest] = cookieValue.split('|')
  if (rest.length || !token || !hash) return false
  const expected = createHash('sha256').update(`${token}${secret}`).digest('hex')
  return safeEqual(hash, expected) && safeEqual(token, bodyToken)
}

function readCookie(header: string | null, name: string): string | null {
  if (!header) return null
  const jar = new Map<string, string>()
  for (const part of header.split(';')) {
    const i = part.indexOf('=')
    if (i <= 0) continue
    let value = part.slice(i + 1).trim()
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1)
    // Same as Auth.js' cookie parser: values are URL-decoded (the csrf cookie's "|" is "%7C").
    try {
      if (value.includes('%')) value = decodeURIComponent(value)
    } catch {
      /* keep raw */
    }
    jar.set(part.slice(0, i).trim(), value)
  }
  if (jar.has(name)) return jar.get(name)!
  // Auth.js chunks large cookies as name.0, name.1, …
  const chunks: string[] = []
  for (let n = 0; jar.has(`${name}.${n}`); n++) chunks.push(jar.get(`${name}.${n}`)!)
  return chunks.length ? chunks.join('') : null
}

export type RevokeResult = { ok: true; body: string } | { ok: false; response: Response }

const csrfRefusal = () => jsonError(403, 'invalid_csrf', 'Solicitud no válida. Recarga la página e inténtalo de nuevo.')

/**
 * Logout step 1 (before Auth.js clears the cookie):
 *  1. same-origin check (403), form body only (415), size limit (413);
 *  2. Auth.js CSRF double-submit check against the csrf cookie (403) — BEFORE any bump, so a
 *     request without the token cannot log anyone out;
 *  3. bump the user's session_version so every copy of the cookie stops working. A failed DB
 *     update aborts with a visible 500 and the cookie is left in place so the user can retry
 *     (Auth.js' events.signOut would swallow the error and clear the cookie anyway).
 * A missing/undecryptable token has nothing to revoke and proceeds. Returns the body text to
 * forward to Auth.js, which re-validates CSRF and clears the cookie.
 */
export async function revokeSessionForLogout(req: Request): Promise<RevokeResult> {
  const cfg = getConfig()
  if (!isSameOrigin(req, cfg.APP_URL)) {
    return { ok: false, response: jsonError(403, 'forbidden_origin', MESSAGES.forbiddenOrigin) }
  }
  if (!isStrictFormContentType(req.headers.get('content-type'))) {
    return { ok: false, response: jsonError(415, 'unsupported_media_type', 'Formato de solicitud no admitido.') }
  }
  const body = await readBodyLimited(req, LOGOUT_BODY_MAX_BYTES)
  if (!body.ok) {
    return body.reason === 'too_large'
      ? { ok: false, response: jsonError(413, 'payload_too_large', MESSAGES.payloadTooLarge) }
      : { ok: false, response: csrfRefusal() }
  }
  const params = new URLSearchParams(body.text)
  if (params.getAll('csrfToken').length !== 1) return { ok: false, response: csrfRefusal() }
  const cookies = req.headers.get('cookie')
  if (!isValidCsrf(readCookie(cookies, csrfCookieName(cfg.APP_URL)), params.get('csrfToken'), cfg.SESSION_SECRET)) {
    return { ok: false, response: csrfRefusal() }
  }

  const name = sessionCookieName(cfg.APP_URL)
  const raw = readCookie(cookies, name)
  if (!raw) return { ok: true, body: body.text }

  let sub: unknown
  try {
    const token = await decode({ token: raw, secret: cfg.SESSION_SECRET, salt: name })
    sub = token?.sub
  } catch {
    return { ok: true, body: body.text } // not a token we issued: nothing to revoke
  }
  if (typeof sub !== 'string') return { ok: true, body: body.text }

  try {
    await bumpSessionVersion(sub)
    return { ok: true, body: body.text }
  } catch (error) {
    logError('logout', error)
    return {
      ok: false,
      response: jsonError(500, 'logout_failed', 'No se pudo cerrar la sesión. Inténtalo de nuevo.'),
    }
  }
}
