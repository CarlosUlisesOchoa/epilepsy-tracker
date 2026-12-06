import { describe, expect, it, vi } from 'vitest'
import { SESSION_MAX_AGE_SECONDS, isWithinAbsoluteLifetime, resolveToken } from '@/lib/auth/token'

const UID = '6f1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f'
const T0 = 1_800_000_000

describe('session token (clock / expiry / version)', () => {
  it('stamps only id, version and auth time at sign-in', async () => {
    const lookup = vi.fn()
    const token = await resolveToken(
      { token: { name: 'x', email: 'leak@example.com', picture: 'p' }, user: { id: UID, sessionVersion: 3 } },
      { lookupSessionVersion: lookup, nowSeconds: () => T0 },
    )
    expect(token).toEqual({ sub: UID, sv: 3, authTime: T0 })
    expect(lookup).not.toHaveBeenCalled()
  })

  it('re-checks the database on every read', async () => {
    const lookup = vi.fn().mockResolvedValue(1)
    const deps = { lookupSessionVersion: lookup, nowSeconds: () => T0 + 60 }
    const token = { sub: UID, sv: 1, authTime: T0 }
    expect(await resolveToken({ token }, deps)).toBe(token)
    expect(await resolveToken({ token }, deps)).toBe(token)
    expect(lookup).toHaveBeenCalledTimes(2)
  })

  it('expires exactly 8 h after authentication, regardless of activity', async () => {
    const lookup = vi.fn().mockResolvedValue(1)
    const token = { sub: UID, sv: 1, authTime: T0 }
    const at = (s: number) => resolveToken({ token }, { lookupSessionVersion: lookup, nowSeconds: () => s })
    expect(await at(T0 + SESSION_MAX_AGE_SECONDS - 1)).toBe(token)
    expect(await at(T0 + SESSION_MAX_AGE_SECONDS)).toBeNull()
    expect(await at(T0 + 30 * 24 * 3600)).toBeNull()
  })

  it('rejects auth times in the future beyond clock skew', () => {
    expect(isWithinAbsoluteLifetime(T0 + 30, T0)).toBe(true)
    expect(isWithinAbsoluteLifetime(T0 + 3600, T0)).toBe(false)
    expect(isWithinAbsoluteLifetime(undefined, T0)).toBe(false)
    expect(isWithinAbsoluteLifetime('1', T0)).toBe(false)
  })

  it('ends the session when the version moved (logout) or the user is gone', async () => {
    const token = { sub: UID, sv: 1, authTime: T0 }
    expect(await resolveToken({ token }, { lookupSessionVersion: async () => 2, nowSeconds: () => T0 })).toBeNull()
    expect(await resolveToken({ token }, { lookupSessionVersion: async () => null, nowSeconds: () => T0 })).toBeNull()
  })

  it('rejects tokens missing claims', async () => {
    const deps = { lookupSessionVersion: async () => 1, nowSeconds: () => T0 }
    expect(await resolveToken({ token: { sv: 1, authTime: T0 } }, deps)).toBeNull()
    expect(await resolveToken({ token: { sub: UID, authTime: T0 } }, deps)).toBeNull()
    expect(await resolveToken({ token: { sub: UID, sv: 1 } }, deps)).toBeNull()
  })

  it('propagates lookup errors (Auth.js then drops the session: fail closed)', async () => {
    const token = { sub: UID, sv: 1, authTime: T0 }
    await expect(
      resolveToken({ token }, { lookupSessionVersion: async () => Promise.reject(new Error('db down')), nowSeconds: () => T0 }),
    ).rejects.toThrow()
  })
})
