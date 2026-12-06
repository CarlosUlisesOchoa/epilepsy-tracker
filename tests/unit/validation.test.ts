import { describe, expect, it } from 'vitest'
import {
  codePointLength,
  emailSchema,
  normalizeEmail,
  passwordSchema,
  signUpSchema,
  utf8ByteLength,
} from '@/lib/validation/auth'
import { createCrisisSchema, decodeCursor, encodeCursor } from '@/lib/validation/crisis'

const RID = '0b8c4a1e-6f3d-4b2a-9c1d-2e3f4a5b6c7d'

describe('email normalization', () => {
  it('trims and lowercases', () => {
    expect(normalizeEmail('  Ana.Perez@Example.COM \n')).toBe('ana.perez@example.com')
    expect(emailSchema.parse(' Ana@Example.com ')).toBe('ana@example.com')
  })
  it('enforces 254 characters max', () => {
    const local = 'a'.repeat(64)
    const domain = `${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.com` // 64+1+... = 260
    expect(emailSchema.safeParse(`${local}@${domain}`).success).toBe(false)
    const ok = `${local}@${'b'.repeat(63)}.${'c'.repeat(63)}.example.com`
    expect(ok.length).toBeLessThanOrEqual(254)
    expect(emailSchema.safeParse(ok).success).toBe(true)
  })
  it('rejects malformed emails', () => {
    for (const bad of ['', '   ', 'no-at', 'a@', '@b.com', 'a b@c.com', 'a@b']) {
      expect(emailSchema.safeParse(bad).success, bad).toBe(false)
    }
  })
})

describe('password rules (characters and UTF-8 bytes)', () => {
  it('counts characters as code points, minimum 15', () => {
    expect(passwordSchema.safeParse('a'.repeat(14)).success).toBe(false)
    expect(passwordSchema.safeParse('a'.repeat(15)).success).toBe(true)
    // 15 emoji = 15 characters (30 UTF-16 units, 60 bytes)
    expect(codePointLength('😀'.repeat(15))).toBe(15)
    expect(passwordSchema.safeParse('😀'.repeat(15)).success).toBe(true)
    expect(passwordSchema.safeParse('😀'.repeat(14)).success).toBe(false)
  })
  it('allows at most 72 UTF-8 bytes, never truncating', () => {
    expect(utf8ByteLength('ñ')).toBe(2)
    expect(passwordSchema.safeParse('ñ'.repeat(36)).success).toBe(true) // 72 bytes
    expect(passwordSchema.safeParse('ñ'.repeat(37)).success).toBe(false) // 74 bytes
    expect(passwordSchema.safeParse('a'.repeat(72)).success).toBe(true)
    expect(passwordSchema.safeParse('a'.repeat(73)).success).toBe(false)
    expect(passwordSchema.safeParse('😀'.repeat(19)).success).toBe(false) // 76 bytes
  })
  it('keeps spaces (no trimming)', () => {
    const pw = '   frase con espacios   '
    expect(signUpSchema.parse({ email: 'a@b.co', password: pw }).password).toBe(pw)
    // 14 visible chars padded with spaces reaches 15 → valid because spaces count
    expect(passwordSchema.safeParse(' abcdefghijklmn').success).toBe(true)
  })
  it('signup body is strict', () => {
    expect(signUpSchema.safeParse({ email: 'a@b.co', password: 'x'.repeat(15), admin: true }).success).toBe(false)
    expect(signUpSchema.safeParse({ email: 'a@b.co', password: 123 }).success).toBe(false)
  })
})

describe('crisis payload', () => {
  it('accepts only requestId with no details; empty/blank/absent → null', () => {
    expect(createCrisisSchema.parse({ requestId: RID })).toEqual({
      requestId: RID,
      possibleTrigger: null,
      rescueMedication: null,
      seizureType: null,
      notes: null,
    })
    const parsed = createCrisisSchema.parse({ requestId: RID, possibleTrigger: '', rescueMedication: '   ', seizureType: null, notes: '\n' })
    expect(parsed.possibleTrigger).toBeNull()
    expect(parsed.rescueMedication).toBeNull()
    expect(parsed.seizureType).toBeNull()
    expect(parsed.notes).toBeNull()
  })
  it('enforces per-field limits in characters: 200/200/100/2000', () => {
    const cases: [string, number][] = [
      ['possibleTrigger', 200],
      ['rescueMedication', 200],
      ['seizureType', 100],
      ['notes', 2000],
    ]
    for (const [field, max] of cases) {
      expect(createCrisisSchema.safeParse({ requestId: RID, [field]: 'é'.repeat(max) }).success, field).toBe(true)
      expect(createCrisisSchema.safeParse({ requestId: RID, [field]: '😀'.repeat(max) }).success, field).toBe(true)
      expect(createCrisisSchema.safeParse({ requestId: RID, [field]: 'x'.repeat(max + 1) }).success, field).toBe(false)
    }
  })
  it('rejects wrong types, bad requestId and injected owner/time fields', () => {
    expect(createCrisisSchema.safeParse({ requestId: RID, notes: 5 }).success).toBe(false)
    expect(createCrisisSchema.safeParse({ requestId: RID, notes: ['a'] }).success).toBe(false)
    expect(createCrisisSchema.safeParse({ requestId: 'nope' }).success).toBe(false)
    expect(createCrisisSchema.safeParse({}).success).toBe(false)
    const injected = createCrisisSchema.safeParse({ requestId: RID, user_id: RID, occurred_at: '2020-01-01' })
    expect(injected.success).toBe(false)
    expect(injected.error?.issues[0]?.message).toBe('Campos no permitidos en la solicitud.')
    expect(createCrisisSchema.safeParse({ requestId: RID, userId: RID }).success).toBe(false)
    expect(createCrisisSchema.safeParse({ requestId: RID, occurredAt: '2020-01-01' }).success).toBe(false)
  })
  it('rejects NUL characters (PostgreSQL text cannot store them)', () => {
    expect(createCrisisSchema.safeParse({ requestId: RID, notes: 'a\u0000b' }).success).toBe(false)
  })
})

describe('cursor', () => {
  it('round-trips', () => {
    const c = { occurredAt: '2026-12-01T10:00:00.123456Z', id: RID }
    expect(decodeCursor(encodeCursor(c))).toEqual(c)
  })
  it('rejects tampered or malformed cursors', () => {
    const b64 = (s: string) => Buffer.from(s).toString('base64url')
    for (const bad of [
      '',
      '!!!',
      b64('2026-12-01T10:00:00.123Z|' + RID), // ms precision not accepted
      b64('2026-12-01T10:00:00.123456Z|not-a-uuid'),
      b64('2026-12-01T10:00:00.123456Z|' + RID + '|x'),
      b64("2026-12-01T10:00:00.123456Z' OR 1=1|" + RID),
      'a'.repeat(200),
    ]) {
      expect(decodeCursor(bad), bad).toBeNull()
    }
  })
})
