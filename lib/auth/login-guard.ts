import 'server-only'
import { getConfig } from '@/lib/config'
import { MESSAGES, json, rateLimitedMessage, readBodyLimited } from '@/lib/http'
import { clientIp, consume, ipIdentifier, pairIdentifier } from '@/lib/rate-limit'
import { normalizeEmail } from '@/lib/validation/auth'

const LOGIN_BODY_MAX_BYTES = 8 * 1024
const FORM_TYPE = 'application/x-www-form-urlencoded'
/** Keys Auth.js reads from the credentials callback body; each may appear at most once. */
const SINGLE_VALUE_KEYS = ['email', 'password', 'csrfToken'] as const

/**
 * Responses shaped for the Auth.js client: `signIn()` reads `data.url` and its `error`/`code`
 * query params; `message` carries the Spanish text for our own login form.
 */
function refusal(status: number, code: string, message: string, headers: Record<string, string> = {}) {
  const { APP_URL } = getConfig()
  const url = `${APP_URL}/login?error=${encodeURIComponent(code)}&code=${encodeURIComponent(code)}`
  return json({ url, error: code, message }, status, headers)
}

function limited(retryAfterSeconds: number) {
  return refusal(429, 'rate_limited', rateLimitedMessage(retryAfterSeconds), {
    'Retry-After': String(retryAfterSeconds),
  })
}

/**
 * Only plain form bodies. Auth.js (@auth/core getBody) picks JSON when the Content-Type merely
 * *contains* "application/json" and form when it contains the form type, so anything other than
 * an exact form media type (or one mentioning JSON anywhere) is refused: the guard must parse
 * exactly what Auth.js will parse.
 */
export function isStrictFormContentType(header: string | null): boolean {
  if (!header) return false
  const lower = header.toLowerCase()
  if (lower.includes('application/json')) return false
  return lower.split(';')[0]!.trim() === FORM_TYPE
}

export type GuardResult = { ok: true; body: string } | { ok: false; response: Response }

/**
 * Rate limits POST /api/auth/callback/credentials BEFORE Auth.js runs bcrypt. Every attempt
 * counts: first the per-IP bucket (even for invalid bodies), then the IP+email pair, where the
 * email is taken from the same parse Auth.js performs (URLSearchParams → Object.fromEntries)
 * after rejecting repeated keys. Limiter failure/timeout → 503 and Auth.js is never invoked.
 */
export async function guardCredentialsLogin(req: Request): Promise<GuardResult> {
  const cfg = getConfig()
  const ip = clientIp(req.headers, cfg.TRUSTED_IP_HEADER)
  if (!ip) return { ok: false, response: refusal(503, 'unavailable', MESSAGES.unavailable) }

  const byIp = await consume('login-ip', ipIdentifier(cfg.RATE_LIMIT_KEY_SECRET, ip))
  if (byIp.kind === 'unavailable') return { ok: false, response: refusal(503, 'unavailable', MESSAGES.unavailable) }
  if (byIp.kind === 'limited') return { ok: false, response: limited(byIp.retryAfterSeconds) }

  if (!isStrictFormContentType(req.headers.get('content-type'))) {
    return { ok: false, response: refusal(415, 'unsupported_media_type', 'Formato de solicitud no admitido.') }
  }

  const body = await readBodyLimited(req, LOGIN_BODY_MAX_BYTES)
  if (!body.ok) {
    return body.reason === 'too_large'
      ? { ok: false, response: refusal(413, 'payload_too_large', MESSAGES.payloadTooLarge) }
      : { ok: false, response: refusal(400, 'bad_request', 'Solicitud no válida.') }
  }

  const params = new URLSearchParams(body.text)
  if (SINGLE_VALUE_KEYS.some((k) => params.getAll(k).length > 1)) {
    return { ok: false, response: refusal(400, 'bad_request', 'Solicitud no válida.') }
  }
  // Identical to Auth.js: Object.fromEntries(new URLSearchParams(text)).email
  const fields: Record<string, string> = Object.fromEntries(params)
  const rawEmail = fields.email
  const email = rawEmail && rawEmail.trim() ? normalizeEmail(rawEmail) : null

  if (email) {
    const byPair = await consume('login-pair', pairIdentifier(cfg.RATE_LIMIT_KEY_SECRET, ip, email))
    if (byPair.kind === 'unavailable') {
      return { ok: false, response: refusal(503, 'unavailable', MESSAGES.unavailable) }
    }
    if (byPair.kind === 'limited') return { ok: false, response: limited(byPair.retryAfterSeconds) }
  }
  return { ok: true, body: body.text }
}
