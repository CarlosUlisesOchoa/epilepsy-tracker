import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { bumpSessionVersion, createUserIfAbsent, findCredentialsByEmail, getSessionVersion } from '@/lib/auth/users'
import { closeSql, getSql } from '@/lib/db'
import { migrate, resetData } from './helpers'

beforeEach(async () => {
  await migrate()
  await resetData()
})
afterAll(closeSql)

describe('users', () => {
  it('simultaneous sign-ups with the same email create exactly one row and never overwrite', async () => {
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) => createUserIfAbsent('race@example.com', `hash-${i}`)),
    )
    expect(results.filter(Boolean)).toHaveLength(1)
    const rows = await getSql()`SELECT password_hash FROM users WHERE email = 'race@example.com'`
    expect(rows).toHaveLength(1)
    const winner = rows[0]!.password_hash
    expect(await createUserIfAbsent('race@example.com', 'attacker-hash')).toBe(false)
    expect((await findCredentialsByEmail('race@example.com'))!.password_hash).toBe(winner)
  })

  it('session version starts at 1, bumps on logout, and is null for unknown/malformed ids', async () => {
    await createUserIfAbsent('v@example.com', 'h')
    const { id } = (await findCredentialsByEmail('v@example.com'))!
    expect(await getSessionVersion(id)).toBe(1)
    await bumpSessionVersion(id)
    expect(await getSessionVersion(id)).toBe(2)
    expect(await getSessionVersion('00000000-0000-4000-8000-000000000000')).toBeNull()
    expect(await getSessionVersion("' OR 1=1 --")).toBeNull()
  })
})
