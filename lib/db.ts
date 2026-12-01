import 'server-only'
import postgres from 'postgres'
import { parseDbConfig } from '@/lib/config'

/** One postgres.js pool per process (kept on globalThis so dev HMR does not leak pools). */
type Sql = postgres.Sql<Record<string, never>>

const globalForDb = globalThis as unknown as { __epilepsySql?: Sql }

function createPool(): Sql {
  const cfg = parseDbConfig()
  return postgres({
    host: cfg.POSTGRES_HOST,
    port: cfg.POSTGRES_PORT,
    database: cfg.POSTGRES_DB,
    username: cfg.POSTGRES_USER,
    password: cfg.POSTGRES_PASSWORD,
    max: cfg.POSTGRES_POOL_MAX,
    ssl: cfg.POSTGRES_SSL === 'require' ? 'require' : false,
    idle_timeout: 30,
    connect_timeout: 10,
    // Never print notices (they could echo values) and keep Date parsing default.
    onnotice: () => {},
    connection: { application_name: 'epilepsy-tracker' },
  })
}

export function getSql(): Sql {
  if (!globalForDb.__epilepsySql) globalForDb.__epilepsySql = createPool()
  return globalForDb.__epilepsySql
}

/** Test seam: close the pool (integration tests). */
export async function closeSql(): Promise<void> {
  const sql = globalForDb.__epilepsySql
  globalForDb.__epilepsySql = undefined
  if (sql) await sql.end({ timeout: 5 })
}
