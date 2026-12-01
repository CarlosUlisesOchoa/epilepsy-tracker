import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const session = vi.hoisted(() => ({ getSessionUserId: vi.fn<() => Promise<string | null>>() }))
vi.mock('@/lib/auth/session', () => session)

import { GET, POST } from '@/app/api/crisis/route'
import { resetConfigForTests } from '@/lib/config'
import { closeSql, getSql } from '@/lib/db'
import { makeUser, migrate, resetData } from './helpers'

const ORIGIN = 'http://localhost:3999'
const count = async () => (await getSql()`SELECT count(*)::int AS n FROM seizures`)[0]!.n as number

function post(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new Request(`${ORIGIN}/api/crisis`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  )
}

beforeEach(async () => {
  resetConfigForTests()
  await migrate()
  await resetData()
  session.getSessionUserId.mockReset()
})
afterAll(closeSql)

describe('/api/crisis route', () => {
  it('without a session: GET and POST → 401, nothing inserted', async () => {
    session.getSessionUserId.mockResolvedValue(null)
    const g = await GET(new Request(`${ORIGIN}/api/crisis`))
    expect(g.status).toBe(401)
    expect(g.headers.get('cache-control')).toBe('private, no-store')
    expect((await post({ requestId: randomUUID() })).status).toBe(401)
    expect(await count()).toBe(0)
  })

  it('201 on create, 200 with the same row on identical retry, 409 on reuse with other details', async () => {
    session.getSessionUserId.mockResolvedValue(await makeUser())
    const requestId = randomUUID()
    const first = await post({ requestId })
    expect(first.status).toBe(201)
    const again = await post({ requestId })
    expect(again.status).toBe(200)
    expect((await again.json()).item.id).toBe((await first.json()).item.id)
    expect((await post({ requestId, notes: 'cambio' })).status).toBe(409)
    expect(await count()).toBe(1)
  })

  it('injected owner/time fields → 400 without inserting', async () => {
    const victim = await makeUser('victim')
    session.getSessionUserId.mockResolvedValue(await makeUser('attacker'))
    for (const extra of [{ user_id: victim }, { userId: victim }, { occurred_at: '2000-01-01T00:00:00Z' }, { occurredAt: '2000-01-01' }]) {
      const res = await post({ requestId: randomUUID(), ...extra })
      expect(res.status, JSON.stringify(extra)).toBe(400)
    }
    expect(await count()).toBe(0)
  })

  it('400 for wrong types/lengths, 413 over 16 KiB, 415 non-JSON, 403 foreign or missing Origin', async () => {
    session.getSessionUserId.mockResolvedValue(await makeUser())
    expect((await post({ requestId: randomUUID(), notes: 42 })).status).toBe(400)
    expect((await post({ requestId: randomUUID(), seizureType: 'x'.repeat(101) })).status).toBe(400)
    expect((await post('{oops')).status).toBe(400)
    expect((await post({ requestId: randomUUID(), notes: 'x'.repeat(17 * 1024) })).status).toBe(413)
    expect((await post('requestId=x', { 'content-type': 'text/plain' })).status).toBe(415)
    expect((await post({ requestId: randomUUID() }, { origin: 'https://evil.example' })).status).toBe(403)
    const noOrigin = await POST(
      new Request(`${ORIGIN}/api/crisis`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requestId: randomUUID() }),
      }),
    )
    expect(noOrigin.status).toBe(403)
    expect(await count()).toBe(0)
  })

  it('GET lists only the session owner’s rows and validates the cursor', async () => {
    const a = await makeUser('a')
    const b = await makeUser('b')
    await getSql()`INSERT INTO seizures (user_id, request_id) SELECT ${a}, gen_random_uuid() FROM generate_series(1, 55)`
    session.getSessionUserId.mockResolvedValue(a)
    const pageA = await (await GET(new Request(`${ORIGIN}/api/crisis`))).json()
    expect(pageA.items).toHaveLength(50)
    session.getSessionUserId.mockResolvedValue(b)
    const withACursor = await GET(new Request(`${ORIGIN}/api/crisis?cursor=${pageA.nextCursor}`))
    expect(withACursor.status).toBe(200)
    expect(await withACursor.json()).toEqual({ items: [], nextCursor: null })
    expect((await GET(new Request(`${ORIGIN}/api/crisis?cursor=garbage!`))).status).toBe(400)
  })
})
