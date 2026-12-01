import { getSessionUserId } from '@/lib/auth/session'
import { getConfig } from '@/lib/config'
import { createCrisis, listCrisis } from '@/lib/crisis/repository'
import { MESSAGES, isJsonContentType, isSameOrigin, json, jsonError, logError, readBodyLimited } from '@/lib/http'
import { CRISIS_BODY_MAX_BYTES, createCrisisSchema, decodeCursor } from '@/lib/validation/crisis'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    const userId = await getSessionUserId()
    if (!userId) return jsonError(401, 'unauthorized', MESSAGES.unauthorized)
    const rawCursor = new URL(req.url).searchParams.get('cursor')
    const cursor = rawCursor === null ? null : decodeCursor(rawCursor)
    if (rawCursor !== null && !cursor) return jsonError(400, 'invalid_cursor', 'Cursor no válido.')
    return json(await listCrisis(userId, cursor), 200)
  } catch (error) {
    logError('crisis:list', error)
    return jsonError(500, 'internal', MESSAGES.internal)
  }
}

/** Does not depend on Redis: saving with a valid session works even if Upstash is down. */
export async function POST(req: Request) {
  try {
    const cfg = getConfig()
    if (!isSameOrigin(req, cfg.APP_URL)) return jsonError(403, 'forbidden_origin', MESSAGES.forbiddenOrigin)
    if (!isJsonContentType(req)) return jsonError(415, 'unsupported_media_type', MESSAGES.unsupportedMediaType)
    const userId = await getSessionUserId()
    if (!userId) return jsonError(401, 'unauthorized', MESSAGES.unauthorized)

    const body = await readBodyLimited(req, CRISIS_BODY_MAX_BYTES)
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
    const parsed = createCrisisSchema.safeParse(data)
    if (!parsed.success) {
      return jsonError(400, 'invalid_input', parsed.error.issues[0]?.message ?? 'Datos no válidos.')
    }

    const result = await createCrisis(userId, parsed.data)
    if (result.status === 'conflict') {
      return jsonError(409, 'request_id_conflict', 'Esta solicitud ya se usó con otros detalles.')
    }
    return json({ item: result.item }, result.status === 'created' ? 201 : 200)
  } catch (error) {
    logError('crisis:create', error)
    return jsonError(500, 'internal', MESSAGES.internal)
  }
}
