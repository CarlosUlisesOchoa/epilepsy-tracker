#!/usr/bin/env node
// Deployment-time migration command (`pnpm db:migrate`). Never exposed as a web route.
// Uses MIGRATION_POSTGRES_USER/PASSWORD (a role with DDL rights) when set; the application
// role (POSTGRES_USER) should only have DML rights in staging/production.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import postgres from 'postgres'
import { runMigrations } from './migrate-lib.mjs'

const env = process.env
const required = ['POSTGRES_HOST', 'POSTGRES_DB']
const missing = required.filter((k) => !env[k])
const user = env.MIGRATION_POSTGRES_USER || env.POSTGRES_USER
if (!user) missing.push('MIGRATION_POSTGRES_USER or POSTGRES_USER')
if (missing.length) {
  console.error(`[migrate] missing configuration: ${missing.join(', ')}`)
  process.exit(1)
}
const deployed = env.APP_ENV === 'staging' || env.APP_ENV === 'production'
if (deployed && !env.MIGRATION_POSTGRES_USER) {
  console.error('[migrate] MIGRATION_POSTGRES_USER is required in staging/production (separate DDL role)')
  process.exit(1)
}

const sql = postgres({
  host: env.POSTGRES_HOST,
  port: Number(env.POSTGRES_PORT || 5432),
  database: env.POSTGRES_DB,
  username: user,
  password: env.MIGRATION_POSTGRES_USER ? env.MIGRATION_POSTGRES_PASSWORD ?? '' : env.POSTGRES_PASSWORD ?? '',
  ssl: env.POSTGRES_SSL === 'require' ? 'require' : false,
  max: 1,
  onnotice: () => {},
})

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'db', 'migrations')
try {
  const applied = await runMigrations(sql, dir, (m) => console.log(`[migrate] ${m}`))
  console.log(applied.length ? `[migrate] done (${applied.length} applied)` : '[migrate] up to date, nothing to apply')
} catch (error) {
  console.error('[migrate] failed:', error?.code ?? error?.name ?? 'error', error?.message ?? '')
  process.exitCode = 1
} finally {
  await sql.end({ timeout: 5 })
}
