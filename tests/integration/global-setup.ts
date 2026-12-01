import postgres from 'postgres'
import { DB_ENV, assertDisposable } from './db-env'

/** Wipes the disposable test database's public schema once before the suite. */
export default async function setup() {
  assertDisposable(DB_ENV.POSTGRES_DB)
  const sql = postgres({
    host: DB_ENV.POSTGRES_HOST,
    port: Number(DB_ENV.POSTGRES_PORT),
    database: DB_ENV.POSTGRES_DB,
    username: DB_ENV.POSTGRES_USER,
    password: DB_ENV.POSTGRES_PASSWORD,
    max: 1,
    onnotice: () => {},
  })
  try {
    await sql`DROP SCHEMA IF EXISTS public CASCADE`
    await sql`CREATE SCHEMA public`
  } finally {
    await sql.end()
  }
}
