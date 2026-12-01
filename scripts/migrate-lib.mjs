import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'

// Arbitrary constant shared by every migrator process: serializes concurrent runs.
const MIGRATION_LOCK_KEY = 7_340_521_903

/**
 * Applies every pending db/migrations/*.sql file in lexical order. Each file runs in its own
 * transaction holding a transaction-level advisory lock plus an exclusive lock on
 * schema_migrations, so concurrent executions wait and then see the work as done. Re-running
 * is a no-op. Returns the versions applied by this call.
 *
 * @param {import('postgres').Sql} sql
 * @param {string} dir
 * @param {(msg: string) => void} [log]
 */
export async function runMigrations(sql, dir, log = () => {}) {
  const files = (await readdir(dir)).filter((f) => /^\d+_[a-z0-9_]+\.sql$/.test(f)).sort()
  const applied = []
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(${MIGRATION_LOCK_KEY})`
    await tx`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version    TEXT        PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
  })
  for (const file of files) {
    const version = file.replace(/\.sql$/, '')
    const body = await readFile(path.join(dir, file), 'utf8')
    await sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(${MIGRATION_LOCK_KEY})`
      await tx`LOCK TABLE schema_migrations IN EXCLUSIVE MODE`
      const done = await tx`SELECT 1 FROM schema_migrations WHERE version = ${version}`
      if (done.length) return
      await tx.unsafe(body)
      await tx`INSERT INTO schema_migrations (version) VALUES (${version})`
      applied.push(version)
      log(`applied ${version}`)
    })
  }
  return applied
}
