/** Shared HTTP helpers for our own route handlers. Responses are always private and uncached. */

export const NO_STORE = 'private, no-store'

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': NO_STORE, ...headers },
  })
}

export function jsonError(
  status: number,
  code: string,
  message: string,
  headers: Record<string, string> = {},
  extra: Record<string, unknown> = {},
): Response {
  return json({ error: { code, message }, ...extra }, status, headers)
}

export const MESSAGES = {
  forbiddenOrigin: 'Origen no permitido.',
  unsupportedMediaType: 'El contenido debe enviarse como JSON.',
  payloadTooLarge: 'La solicitud es demasiado grande.',
  invalidJson: 'La solicitud no es JSON válido.',
  unauthorized: 'Necesitas iniciar sesión.',
  unavailable: 'El servicio no está disponible en este momento. Inténtalo de nuevo en unos minutos.',
  internal: 'Ha ocurrido un error. Inténtalo de nuevo.',
  signupAccepted: 'Puedes intentar iniciar sesión con tus credenciales',
} as const

export function rateLimitedMessage(retryAfterSeconds: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60))
  return `Demasiados intentos. Espera ${minutes} ${minutes === 1 ? 'minuto' : 'minutos'} e inténtalo de nuevo.`
}

/** Mutating endpoints: the Origin header is mandatory and must equal APP_URL's origin exactly. */
export function isSameOrigin(req: Request, appOrigin: string): boolean {
  const origin = req.headers.get('origin')
  return origin !== null && origin === appOrigin
}

export function isJsonContentType(req: Request): boolean {
  const type = req.headers.get('content-type')
  if (!type) return false
  return type.split(';')[0]!.trim().toLowerCase() === 'application/json'
}

export type BodyResult = { ok: true; text: string } | { ok: false; reason: 'too_large' | 'unreadable' }

/** Reads the body as UTF-8 text, aborting as soon as it exceeds `maxBytes` (before any parsing). */
export async function readBodyLimited(req: Request, maxBytes: number): Promise<BodyResult> {
  const declared = req.headers.get('content-length')
  if (declared !== null) {
    const n = Number(declared)
    if (!Number.isFinite(n) || n < 0) return { ok: false, reason: 'unreadable' }
    if (n > maxBytes) return { ok: false, reason: 'too_large' }
  }
  if (!req.body) return { ok: true, text: '' }
  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        return { ok: false, reason: 'too_large' }
      }
      chunks.push(value)
    }
  } catch {
    return { ok: false, reason: 'unreadable' }
  }
  const buf = new Uint8Array(total)
  let offset = 0
  for (const c of chunks) {
    buf.set(c, offset)
    offset += c.byteLength
  }
  try {
    return { ok: true, text: new TextDecoder('utf-8', { fatal: true }).decode(buf) }
  } catch {
    return { ok: false, reason: 'unreadable' }
  }
}

/** Logs only a non-sensitive error classification (never messages that may echo user data). */
export function logError(scope: string, error: unknown): void {
  const e = error as { name?: unknown; code?: unknown } | null
  const name = typeof e?.name === 'string' ? e.name : 'Error'
  const code = typeof e?.code === 'string' ? e.code : undefined
  console.error(`[${scope}]`, code ? `${name} (${code})` : name)
}
