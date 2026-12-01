import 'server-only'
import { getSql } from '@/lib/db'
import { CRISIS_PAGE_SIZE, encodeCursor, type CreateCrisisInput, type CrisisCursor } from '@/lib/validation/crisis'

export type CrisisItem = {
  id: string
  /** ISO 8601 UTC (millisecond precision) – time PostgreSQL stored the record. */
  occurredAt: string
  possibleTrigger: string | null
  rescueMedication: string | null
  seizureType: string | null
  notes: string | null
}

type Row = {
  id: string
  occurred_at_us: string
  possible_trigger: string | null
  rescue_medication: string | null
  seizure_type: string | null
  notes: string | null
}

function toItem(row: Row): CrisisItem {
  return {
    id: row.id,
    occurredAt: `${row.occurred_at_us.slice(0, 23)}Z`,
    possibleTrigger: row.possible_trigger,
    rescueMedication: row.rescue_medication,
    seizureType: row.seizure_type,
    notes: row.notes,
  }
}

// occurred_at is rendered with full microsecond precision for stable cursors (JS Dates only
// keep milliseconds, which would skip/duplicate rows sharing a millisecond).
const columns = (sql: ReturnType<typeof getSql>) => sql`
  id,
  to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS occurred_at_us,
  possible_trigger, rescue_medication, seizure_type, notes`

export type CreateResult =
  | { status: 'created'; item: CrisisItem }
  | { status: 'existing'; item: CrisisItem }
  | { status: 'conflict' }

/**
 * Idempotent insert keyed by (user_id, request_id), resolved by the database (also under
 * concurrency: ON CONFLICT waits for the competing transaction). occurred_at is always the
 * server's now(); user_id always comes from the session.
 */
export async function createCrisis(userId: string, input: CreateCrisisInput): Promise<CreateResult> {
  const sql = getSql()
  const inserted = await sql<Row[]>`
    INSERT INTO seizures (user_id, request_id, possible_trigger, rescue_medication, seizure_type, notes)
    VALUES (${userId}, ${input.requestId}, ${input.possibleTrigger}, ${input.rescueMedication},
            ${input.seizureType}, ${input.notes})
    ON CONFLICT (user_id, request_id) DO NOTHING
    RETURNING ${columns(sql)}`
  if (inserted[0]) return { status: 'created', item: toItem(inserted[0]) }

  const existing = await sql<Row[]>`
    SELECT ${columns(sql)} FROM seizures
    WHERE user_id = ${userId} AND request_id = ${input.requestId}`
  const row = existing[0]
  if (!row) throw new Error('idempotency row vanished')
  const same =
    row.possible_trigger === input.possibleTrigger &&
    row.rescue_medication === input.rescueMedication &&
    row.seizure_type === input.seizureType &&
    row.notes === input.notes
  return same ? { status: 'existing', item: toItem(row) } : { status: 'conflict' }
}

export type CrisisPage = { items: CrisisItem[]; nextCursor: string | null }

/**
 * Owner-scoped, stable descending order (occurred_at DESC, id DESC), keyset pagination.
 * The cursor timestamp is sent as text: a parameter typed timestamptz would be serialized by
 * postgres.js through a JS Date and lose the microseconds.
 */
export async function listCrisis(userId: string, cursor: CrisisCursor | null): Promise<CrisisPage> {
  const sql = getSql()
  const rows = await sql<Row[]>`
    SELECT ${columns(sql)} FROM seizures
    WHERE user_id = ${userId}
    ${cursor ? sql`AND (occurred_at, id) < (${cursor.occurredAt}::text::timestamptz, ${cursor.id}::uuid)` : sql``}
    ORDER BY occurred_at DESC, id DESC
    LIMIT ${CRISIS_PAGE_SIZE + 1}`
  const page = rows.slice(0, CRISIS_PAGE_SIZE)
  const last = page[page.length - 1]
  const nextCursor =
    rows.length > CRISIS_PAGE_SIZE && last ? encodeCursor({ occurredAt: last.occurred_at_us, id: last.id }) : null
  return { items: page.map(toItem), nextCursor }
}
