import { describe, expect, it, vi } from 'vitest'

const users = vi.hoisted(() => ({ findCredentialsByEmail: vi.fn() }))
vi.mock('@/lib/auth/users', () => users)

import bcrypt from 'bcryptjs'
import { checkCredentials } from '@/lib/auth/credentials'
import { BCRYPT_COST, DUMMY_HASH } from '@/lib/auth/password'

describe('checkCredentials', () => {
  it('dummy hash has the same bcrypt cost as real hashes', () => {
    expect(BCRYPT_COST).toBe(12)
    expect(bcrypt.getRounds(DUMMY_HASH)).toBe(BCRYPT_COST)
  })

  it('unknown email: still runs one bcrypt comparison (against the dummy hash) and fails', async () => {
    users.findCredentialsByEmail.mockResolvedValue(null)
    const spy = vi.spyOn(bcrypt, 'compare')
    expect(await checkCredentials({ email: 'Nobody@Example.com', password: 'whatever password' })).toBeNull()
    expect(users.findCredentialsByEmail).toHaveBeenCalledWith('nobody@example.com')
    expect(spy).toHaveBeenCalledWith('whatever password', DUMMY_HASH)
  })

  it('wrong vs right password', async () => {
    const hash = await bcrypt.hash('correct horse battery', 4)
    users.findCredentialsByEmail.mockResolvedValue({ id: 'u1', password_hash: hash, session_version: 7 })
    expect(await checkCredentials({ email: 'a@b.co', password: 'wrong horse battery' })).toBeNull()
    expect(await checkCredentials({ email: 'a@b.co', password: 'correct horse battery' })).toEqual({ id: 'u1', sessionVersion: 7 })
  })

  it('rejects malformed input and passwords over 72 bytes without truncation', async () => {
    users.findCredentialsByEmail.mockClear()
    expect(await checkCredentials({ email: 'a@b.co' })).toBeNull()
    expect(await checkCredentials({ email: 'a@b.co', password: 'a'.repeat(73) })).toBeNull()
    expect(users.findCredentialsByEmail).not.toHaveBeenCalled()
  })
})
