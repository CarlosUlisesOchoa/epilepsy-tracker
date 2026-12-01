import path from 'node:path'
import { getSql } from '@/lib/db'
import { runMigrations } from '@/scripts/migrate-lib.mjs'

export const MIGRATIONS_DIR = path.resolve(import.meta.dirname, '../../db/migrations')

export async function migrate(): Promise<string[]> {
  return runMigrations(getSql(), MIGRATIONS_DIR)
}

export async function resetData() {
  await getSql()`TRUNCATE users CASCADE`
}

let counter = 0
export async function makeUser(prefix = 'user'): Promise<string> {
  counter++
  const rows = await getSql()`
    INSERT INTO users (email, password_hash)
    VALUES (${`${prefix}${counter}-${Date.now()}@example.com`}, 'x') RETURNING id`
  return rows[0]!.id as string
}
