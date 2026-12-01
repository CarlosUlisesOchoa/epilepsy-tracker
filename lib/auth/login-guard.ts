import 'server-only'
import { getConfig } from '@/lib/config'
import { MESSAGES, json, rateLimitedMessage } from '@/lib/http'
import { clientIp, consume, ipIdentifier, pairIdentifier } from '@/lib/rate-limit'
import { normalizeEmail } from '@/lib/validation/auth'
import { readBodyLimited } from '@/lib/http'

export const CREDENTIALS_CALLBACK_PATH = '/api/auth/callback/credentials'
const LOGIN_BODY_MAX_BYTES = 8 * 1024

/**
 * Responses shaped for the Auth.js client: `signIn()` reads `data.url` and its `error`/`code`
 * query params; `message` carries the Spanish text for our own login form.
 */
function refusal(status: number, code: string, message: string, headers: Record<string, string> = {}) {
  const { APP_URL } = getConfig()
  const url = `${APP_URL}/login?error=${encodeURIComponent(code)}&code=${encodeURIComponent(code)}`
  return json({ url, error: code, message }, status, headers)
}

export type GuardResult = { ok: true; body: string } | { ok: false; response: Response }

/**
 * Rate limits POST /api/auth/callback/credentials BEFORE Auth.js runs bcrypt. Every attempt
 * counts: first the per-IP bucket (even for unparseable bodies), then the IP+email pair.
 * Limiter failure/timeout → 503 and Auth.js is never invoked (no session can be created).
 */
export async function guardCredentialsLogin(req: Request): Promise<GuardResult> {
  const cfg = getConfig()
  const ip = clientIp(req.headers, cfg.TRUSTED_IP_HEADER)
  if (!ip) return { ok: false, response: refusal(503, 'unavailable', MESSAGES.unavailable) }

  const byIp = await consume('login-ip', ipIdentifier(cfg.RATE_LIMIT_KEY_SECRET, ip))
  if (byIp.kind === 'unavailable') return { ok: false, response: refusal(503, 'unavailable', MESSAGES.unavailable) }
  if (byIp.kind === 'limited') {
    return {
      ok: false,
      response: refusal(429, 'rate_limited', rateLimitedMessage(byIp.retryAfterSeconds), {
        'Retry-After': String(byIp.retryAfterSeconds),
      }),
    }
  }

  const body = await readBodyLimited(req, LOGIN_BODY_MAX_BYTES)
  if (!body.ok) {
    return body.reason === 'too_large'
      ? { ok: false, response: refusal(413, 'payload_too_large', MESSAGES.payloadTooLarge) }
      : { ok: false, response: refusal(400, 'bad_request', MESSAGES.invalidJson) }
  }

  let email: string | null = null
  try {
    const raw = new URLSearchParams(body.text).get('email')
    if (raw && raw.trim()) email = normalizeEmail(raw)
  } catch {
    email = null
  }
  if (email) {
    const byPair = await consume('login-pair', pairIdentifier(cfg.RATE_LIMIT_KEY_SECRET, ip, email))
    if (byPair.kind === 'unavailable') {
      return { ok: false, response: refusal(503, 'unavailable', MESSAGES.unavailable) }
    }
    if (byPair.kind === 'limited') {
      return {
        ok: false,
        response: refusal(429, 'rate_limited', rateLimitedMessage(byPair.retryAfterSeconds), {
          'Retry-After': String(byPair.retryAfterSeconds),
        }),
      }
    }
  }
  return { ok: true, body: body.text }
}
