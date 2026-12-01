import 'server-only'
import { getSql } from '@/lib/db'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type CredentialRow = { id: string; password_hash: string; session_version: number }

/** Inserts the user unless the email exists. Never overwrites. Returns whether a row was created. */
export async function createUserIfAbsent(email: string, passwordHash: string): Promise<boolean> {
  const sql = getSql()
  const rows = await sql`
    INSERT INTO users (email, password_hash) VALUES (${email}, ${passwordHash})
    ON CONFLICT (email) DO NOTHING
    RETURNING id`
  return rows.length === 1
}

export async function findCredentialsByEmail(email: string): Promise<CredentialRow | null> {
  const sql = getSql()
  const rows = await sql<CredentialRow[]>`
    SELECT id, password_hash, session_version FROM users WHERE email = ${email}`
  return rows[0] ?? null
}

/** null when the user no longer exists. */
export async function getSessionVersion(userId: string): Promise<number | null> {
  if (!UUID.test(userId)) return null
  const sql = getSql()
  const rows = await sql<{ session_version: number }[]>`
    SELECT session_version FROM users WHERE id = ${userId}`
  return rows[0]?.session_version ?? null
}

/** Invalidates every session of the user (logout closes all sessions in this MVP). */
export async function bumpSessionVersion(userId: string): Promise<void> {
  if (!UUID.test(userId)) return
  const sql = getSql()
  await sql`UPDATE users SET session_version = session_version + 1 WHERE id = ${userId}`
}
