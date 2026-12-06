import { hashPassword } from '@/lib/auth/password'
import { createUserIfAbsent } from '@/lib/auth/users'
import { getConfig } from '@/lib/config'
import { MESSAGES, isJsonContentType, isSameOrigin, json, jsonError, logError, rateLimitedMessage, readBodyLimited } from '@/lib/http'
import { clientIp, consume, ipIdentifier, pairIdentifier } from '@/lib/rate-limit'
import { signUpSchema } from '@/lib/validation/auth'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const SIGNUP_BODY_MAX_BYTES = 4 * 1024

function limited(retryAfterSeconds: number) {
  return jsonError(429, 'rate_limited', rateLimitedMessage(retryAfterSeconds), {
    'Retry-After': String(retryAfterSeconds),
  })
}

/**
 * Same 200 + message for a new or an already registered email (no enumeration) and no
 * automatic sign-in.
 */
export async function POST(req: Request) {
  try {
    const cfg = getConfig()
    if (!isSameOrigin(req, cfg.APP_URL)) return jsonError(403, 'forbidden_origin', MESSAGES.forbiddenOrigin)
    if (!isJsonContentType(req)) return jsonError(415, 'unsupported_media_type', MESSAGES.unsupportedMediaType)

    const ip = clientIp(req.headers, cfg.TRUSTED_IP_HEADER)
    if (!ip) return jsonError(503, 'unavailable', MESSAGES.unavailable)
    // Per-IP bucket first, even for bodies that turn out to be invalid.
    const byIp = await consume('signup-ip', ipIdentifier(cfg.RATE_LIMIT_KEY_SECRET, ip))
    if (byIp.kind === 'unavailable') return jsonError(503, 'unavailable', MESSAGES.unavailable)
    if (byIp.kind === 'limited') return limited(byIp.retryAfterSeconds)

    const body = await readBodyLimited(req, SIGNUP_BODY_MAX_BYTES)
    if (!body.ok) {
      return body.reason === 'too_large'
        ? jsonError(413, 'payload_too_large', MESSAGES.payloadTooLarge)
        : jsonError(400, 'invalid_json', MESSAGES.invalidJson)
    }
    let data: unknown
    try {
      data = JSON.parse(body.text)
    } catch {
      return jsonError(400, 'invalid_json', MESSAGES.invalidJson)
    }
    const parsed = signUpSchema.safeParse(data)
    if (!parsed.success) {
      return jsonError(400, 'invalid_input', parsed.error.issues[0]?.message ?? 'Datos no válidos.')
    }
    const { email, password } = parsed.data

    const byPair = await consume('signup-pair', pairIdentifier(cfg.RATE_LIMIT_KEY_SECRET, ip, email))
    if (byPair.kind === 'unavailable') return jsonError(503, 'unavailable', MESSAGES.unavailable)
    if (byPair.kind === 'limited') return limited(byPair.retryAfterSeconds)

    // Hash first in both paths so a duplicate costs the same time as a new account.
    const hash = await hashPassword(password)
    await createUserIfAbsent(email, hash)
    return json({ message: MESSAGES.signupAccepted }, 200)
  } catch (error) {
    logError('signup', error)
    return jsonError(500, 'internal', MESSAGES.internal)
  }
}
