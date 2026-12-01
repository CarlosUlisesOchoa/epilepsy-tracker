import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createCrisis, listCrisis } from '@/lib/crisis/repository'
import { closeSql, getSql } from '@/lib/db'
import { createCrisisSchema, decodeCursor } from '@/lib/validation/crisis'
import { makeUser, migrate, resetData } from './helpers'

const input = (extra: Record<string, unknown> = {}) => createCrisisSchema.parse({ requestId: randomUUID(), ...extra })

beforeEach(async () => {
  await migrate()
  await resetData()
})
afterAll(closeSql)

describe('crisis persistence', () => {
  it('stores a no-detail record with NULLs and the server time', async () => {
    const user = await makeUser()
    const before = Date.now()
    const res = await createCrisis(user, input({ possibleTrigger: '', notes: '   ' }))
    const after = Date.now()
    expect(res.status).toBe('created')
    if (res.status === 'conflict') throw new Error()
    expect(res.item).toMatchObject({ possibleTrigger: null, rescueMedication: null, seizureType: null, notes: null })
    const t = Date.parse(res.item.occurredAt)
    expect(t).toBeGreaterThanOrEqual(before - 2000)
    expect(t).toBeLessThanOrEqual(after + 2000)
    const raw = await getSql()`SELECT possible_trigger, notes, user_id FROM seizures`
    expect(raw).toEqual([{ possible_trigger: null, notes: null, user_id: user }])
  })

  it('stores all four details verbatim (trimmed)', async () => {
    const user = await makeUser()
    const res = await createCrisis(
      user,
      input({ possibleTrigger: ' falta de sueño ', rescueMedication: 'diazepam', seizureType: 'tónico-clónica', notes: '<b>no html</b>' }),
    )
    if (res.status === 'conflict') throw new Error()
    expect(res.item).toMatchObject({
      possibleTrigger: 'falta de sueño',
      rescueMedication: 'diazepam',
      seizureType: 'tónico-clónica',
      notes: '<b>no html</b>',
    })
  })

  it('is idempotent under concurrency: one row, 1 created + N existing; different details → conflict', async () => {
    const user = await makeUser()
    const same = input({ notes: 'igual' })
    const results = await Promise.all(Array.from({ length: 10 }, () => createCrisis(user, same)))
    expect(results.filter((r) => r.status === 'created')).toHaveLength(1)
    expect(results.filter((r) => r.status === 'existing')).toHaveLength(9)
    const ids = new Set(results.map((r) => (r.status === 'conflict' ? null : r.item.id)))
    expect(ids.size).toBe(1)
    expect((await getSql()`SELECT count(*)::int AS n FROM seizures`)[0]!.n).toBe(1)
    expect((await createCrisis(user, { ...same, notes: 'otra' })).status).toBe('conflict')
    expect((await getSql()`SELECT count(*)::int AS n FROM seizures`)[0]!.n).toBe(1)
  })

  it('the same requestId from another user creates that user’s own row and never returns the other’s', async () => {
    const a = await makeUser('a')
    const b = await makeUser('b')
    const shared = input({ notes: 'privado de A' })
    const ra = await createCrisis(a, shared)
    const rb = await createCrisis(b, { ...shared, notes: null })
    expect(ra.status).toBe('created')
    expect(rb.status).toBe('created')
    if (rb.status === 'conflict' || ra.status === 'conflict') throw new Error()
    expect(rb.item.id).not.toBe(ra.item.id)
    expect(rb.item.notes).toBeNull()
  })
})

describe('listing and pagination', () => {
  it('pages 50 at a time with a stable order even when timestamps are equal', async () => {
    const user = await makeUser()
    const sql = getSql()
    // 120 rows sharing the exact same occurred_at (microseconds included), plus 3 older ones.
    await sql`
      INSERT INTO seizures (user_id, request_id, occurred_at)
      SELECT ${user}, gen_random_uuid(), '2026-11-30T10:00:00.123456Z' FROM generate_series(1, 120)`
    await sql`
      INSERT INTO seizures (user_id, request_id, occurred_at)
      SELECT ${user}, gen_random_uuid(), '2026-11-29T10:00:00.000001Z' FROM generate_series(1, 3)`

    const seen: string[] = []
    let cursor: string | null = null
    const sizes: number[] = []
    do {
      const page = await listCrisis(user, cursor ? decodeCursor(cursor) : null)
      sizes.push(page.items.length)
      seen.push(...page.items.map((i) => i.id))
      cursor = page.nextCursor
    } while (cursor)
    expect(sizes).toEqual([50, 50, 23])
    expect(new Set(seen).size).toBe(123)
    const expected = await sql`SELECT id FROM seizures WHERE user_id = ${user} ORDER BY occurred_at DESC, id DESC`
    expect(seen).toEqual(expected.map((r) => r.id))
  })

  it('no next cursor on an exact page boundary', async () => {
    const user = await makeUser()
    await getSql()`INSERT INTO seizures (user_id, request_id) SELECT ${user}, gen_random_uuid() FROM generate_series(1, 50)`
    const page = await listCrisis(user, null)
    expect(page.items).toHaveLength(50)
    expect(page.nextCursor).toBeNull()
  })

  it('always filters by owner, including when using another user’s cursor', async () => {
    const a = await makeUser('a')
    const b = await makeUser('b')
    await getSql()`INSERT INTO seizures (user_id, request_id) SELECT ${a}, gen_random_uuid() FROM generate_series(1, 60)`
    const pageA = await listCrisis(a, null)
    expect(pageA.nextCursor).not.toBeNull()
    expect((await listCrisis(b, null)).items).toEqual([])
    expect((await listCrisis(b, decodeCursor(pageA.nextCursor!))).items).toEqual([])
    expect((await listCrisis(a, decodeCursor(pageA.nextCursor!))).items).toHaveLength(10)
  })
})
