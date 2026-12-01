import { afterAll, describe, expect, it } from 'vitest'
import { closeSql, getSql } from '@/lib/db'
import { MIGRATIONS_DIR, migrate } from './helpers'
import { runMigrations } from '@/scripts/migrate-lib.mjs'

afterAll(closeSql)

describe('migrations on a clean database', () => {
  it('applies 001_initial from scratch, concurrently-safe, and a second run changes nothing', async () => {
    const sql = getSql()
    // Start from an empty schema regardless of which test file ran first.
    await sql`DROP SCHEMA IF EXISTS public CASCADE`
    await sql`CREATE SCHEMA public`
    // Three concurrent runners: the advisory/table locks serialize them; exactly one applies.
    const results = await Promise.all([1, 2, 3].map(() => runMigrations(sql, MIGRATIONS_DIR)))
    expect(results.flat()).toEqual(['001_initial'])

    const schemaBefore = await sql`
      SELECT table_name, column_name, data_type, is_nullable, column_default
      FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, column_name`
    expect(await migrate()).toEqual([])
    const schemaAfter = await sql`
      SELECT table_name, column_name, data_type, is_nullable, column_default
      FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, column_name`
    expect(schemaAfter).toEqual(schemaBefore)
    const versions = await sql`SELECT version FROM schema_migrations`
    expect(versions.map((r) => r.version)).toEqual(['001_initial'])
  })

  it('creates the expected tables, constraints and index', async () => {
    const sql = getSql()
    const cols = await sql`
      SELECT table_name, column_name, is_nullable FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name IN ('users', 'seizures')`
    const nullable = Object.fromEntries(cols.map((c) => [`${c.table_name}.${c.column_name}`, c.is_nullable]))
    expect(nullable).toMatchObject({
      'users.id': 'NO',
      'users.email': 'NO',
      'users.password_hash': 'NO',
      'users.session_version': 'NO',
      'users.created_at': 'NO',
      'seizures.user_id': 'NO',
      'seizures.occurred_at': 'NO',
      'seizures.request_id': 'NO',
      'seizures.possible_trigger': 'YES',
      'seizures.rescue_medication': 'YES',
      'seizures.seizure_type': 'YES',
      'seizures.notes': 'YES',
    })
    const idx = await sql`SELECT indexdef FROM pg_indexes WHERE indexname = 'seizures_user_occurred_idx'`
    expect(idx[0]?.indexdef).toContain('(user_id, occurred_at DESC, id DESC)')
  })

  it('enforces the canonical email CHECK and field length CHECKs in the database', async () => {
    const sql = getSql()
    await expect(sql`INSERT INTO users (email, password_hash) VALUES ('Upper@Example.com', 'x')`).rejects.toMatchObject({ code: '23514' })
    await expect(sql`INSERT INTO users (email, password_hash) VALUES (' a@example.com', 'x')`).rejects.toMatchObject({ code: '23514' })
    await expect(sql`INSERT INTO users (email, password_hash) VALUES ('no-at-sign', 'x')`).rejects.toMatchObject({ code: '23514' })
    const [u] = await sql`INSERT INTO users (email, password_hash) VALUES ('check@example.com', 'x') RETURNING id, session_version`
    expect(u!.session_version).toBe(1)
    for (const [col, max] of [['possible_trigger', 200], ['rescue_medication', 200], ['seizure_type', 100], ['notes', 2000]] as const) {
      await expect(
        sql`INSERT INTO seizures (user_id, request_id, ${sql(col)}) VALUES (${u!.id}, gen_random_uuid(), ${'x'.repeat(max + 1)})`,
      ).rejects.toMatchObject({ code: '23514' })
      await sql`INSERT INTO seizures (user_id, request_id, ${sql(col)}) VALUES (${u!.id}, gen_random_uuid(), ${'😀'.repeat(max)})`
    }
    await sql`TRUNCATE users CASCADE`
  })
})
