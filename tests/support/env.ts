/** Deterministic, obviously-fake configuration for tests (never real credentials). */
export const TEST_ENV = {
  APP_ENV: 'test',
  APP_URL: 'http://localhost:3999',
  SESSION_SECRET: 'test-session-secret-0123456789abcdefghijklmnopqrstuvwxyz',
  RATE_LIMIT_KEY_SECRET: 'test-ratelimit-secret-0123456789abcdefghijklmnopqrstuvw',
  RATE_LIMIT_BACKEND: 'memory',
  POSTGRES_HOST: '127.0.0.1',
  POSTGRES_PORT: '5432',
  POSTGRES_DB: 'unused_in_unit_tests',
  POSTGRES_USER: 'unused',
  POSTGRES_PASSWORD: 'unused',
} as const

export function applyTestEnv(overrides: Record<string, string | undefined> = {}) {
  for (const k of ['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'TRUSTED_IP_HEADER', 'AUTH_URL']) {
    delete process.env[k]
  }
  Object.assign(process.env, TEST_ENV)
  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
}
