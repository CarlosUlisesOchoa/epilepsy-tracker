import { describe, expect, it } from 'vitest'
import { isJsonContentType, isSameOrigin, rateLimitedMessage, readBodyLimited } from '@/lib/http'

const ORIGIN = 'https://diario.example'
const req = (headers: Record<string, string>, body?: BodyInit) =>
  new Request(`${ORIGIN}/api/x`, { method: 'POST', headers, body, duplex: 'half' } as RequestInit)

describe('origin check', () => {
  it('requires an Origin identical to APP_URL', () => {
    expect(isSameOrigin(req({ origin: ORIGIN }), ORIGIN)).toBe(true)
    expect(isSameOrigin(req({}), ORIGIN)).toBe(false)
    expect(isSameOrigin(req({ origin: 'null' }), ORIGIN)).toBe(false)
    expect(isSameOrigin(req({ origin: 'https://evil.example' }), ORIGIN)).toBe(false)
    expect(isSameOrigin(req({ origin: 'http://diario.example' }), ORIGIN)).toBe(false)
    expect(isSameOrigin(req({ origin: `${ORIGIN}.evil.com` }), ORIGIN)).toBe(false)
    expect(isSameOrigin(req({ origin: `${ORIGIN}:443` }), ORIGIN)).toBe(false)
  })
})

describe('content type', () => {
  it('accepts only application/json (with optional parameters)', () => {
    expect(isJsonContentType(req({ 'content-type': 'application/json' }))).toBe(true)
    expect(isJsonContentType(req({ 'content-type': 'Application/JSON; charset=utf-8' }))).toBe(true)
    expect(isJsonContentType(req({ 'content-type': 'text/plain' }))).toBe(false)
    expect(isJsonContentType(req({ 'content-type': 'application/x-www-form-urlencoded' }))).toBe(false)
    expect(isJsonContentType(req({}))).toBe(false)
  })
})

describe('body size limit', () => {
  it('rejects a declared Content-Length over the limit before reading', async () => {
    const r = req({ 'content-length': '20000' }, 'x')
    expect(await readBodyLimited(r, 16384)).toEqual({ ok: false, reason: 'too_large' })
  })
  it('rejects a streamed body over the limit', async () => {
    const big = new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < 5; i++) c.enqueue(new Uint8Array(5000))
        c.close()
      },
    })
    expect(await readBodyLimited(req({}, big), 16384)).toEqual({ ok: false, reason: 'too_large' })
  })
  it('reads bodies within the limit (exact boundary)', async () => {
    expect(await readBodyLimited(req({}, 'a'.repeat(16384)), 16384)).toEqual({ ok: true, text: 'a'.repeat(16384) })
  })
  it('rejects invalid UTF-8', async () => {
    expect(await readBodyLimited(req({}, new Uint8Array([0xff, 0xfe])), 100)).toEqual({ ok: false, reason: 'unreadable' })
  })
})

describe('rate limit message', () => {
  it('is Spanish and rounds up to minutes', () => {
    expect(rateLimitedMessage(30)).toBe('Demasiados intentos. Espera 1 minuto e inténtalo de nuevo.')
    expect(rateLimitedMessage(61)).toBe('Demasiados intentos. Espera 2 minutos e inténtalo de nuevo.')
  })
})
