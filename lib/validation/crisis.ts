import { z } from 'zod'
import { codePointLength } from '@/lib/validation/auth'

export const CRISIS_FIELD_LIMITS = {
  possibleTrigger: 200,
  rescueMedication: 200,
  seizureType: 100,
  notes: 2000,
} as const

export type CrisisField = keyof typeof CRISIS_FIELD_LIMITS

export const CRISIS_BODY_MAX_BYTES = 16 * 1024
export const CRISIS_PAGE_SIZE = 50

const FIELD_LABELS: Record<CrisisField, string> = {
  possibleTrigger: 'Posible detonante',
  rescueMedication: 'Medicamento de rescate',
  seizureType: 'Tipo de convulsión',
  notes: 'Notas adicionales',
}

/** Optional free text: absent/null/blank → null; trimmed; length in code points (= PG char_length). */
const optionalText = (field: CrisisField) =>
  z
    .union([z.string(), z.null()], { error: `«${FIELD_LABELS[field]}» debe ser texto.` })
    .optional()
    .transform((v) => {
      if (v == null) return null
      const trimmed = v.trim()
      return trimmed === '' ? null : trimmed
    })
    .refine((v) => v === null || codePointLength(v) <= CRISIS_FIELD_LIMITS[field], {
      message: `«${FIELD_LABELS[field]}» no puede superar ${CRISIS_FIELD_LIMITS[field]} caracteres.`,
    })
    .refine((v) => v === null || !v.includes('\u0000'), {
      message: `«${FIELD_LABELS[field]}» contiene caracteres no válidos.`,
    })

/** Strict: unknown keys (user_id, occurred_at, …) are rejected with 400. */
export const createCrisisSchema = z.strictObject(
  {
    requestId: z.uuid({ error: 'requestId debe ser un UUID.' }),
    possibleTrigger: optionalText('possibleTrigger'),
    rescueMedication: optionalText('rescueMedication'),
    seizureType: optionalText('seizureType'),
    notes: optionalText('notes'),
  },
  { error: (iss) => (iss.code === 'unrecognized_keys' ? 'Campos no permitidos en la solicitud.' : undefined) },
)

export type CreateCrisisInput = z.infer<typeof createCrisisSchema>

// ---- Cursor: opaque base64url of "<occurred_at with microseconds, UTC>|<id>" ----

const CURSOR_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type CrisisCursor = { occurredAt: string; id: string }

export function encodeCursor(cursor: CrisisCursor): string {
  return Buffer.from(`${cursor.occurredAt}|${cursor.id}`, 'utf8').toString('base64url')
}

export function decodeCursor(raw: string): CrisisCursor | null {
  if (raw.length === 0 || raw.length > 128 || !/^[A-Za-z0-9_-]+$/.test(raw)) return null
  const decoded = Buffer.from(raw, 'base64url').toString('utf8')
  const [occurredAt, id, ...rest] = decoded.split('|')
  if (rest.length || !occurredAt || !id || !CURSOR_TS.test(occurredAt) || !UUID.test(id)) return null
  if (Number.isNaN(Date.parse(occurredAt.slice(0, 23) + 'Z'))) return null
  return { occurredAt, id: id.toLowerCase() }
}
