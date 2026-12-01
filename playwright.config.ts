import { defineConfig, devices } from '@playwright/test'

/**
 * E2E against a production build (`next build && next start`) on 127.0.0.1:3310 with a
 * dedicated database (epilepsy_tracker_e2e) and the in-memory rate limiter. Ports/DB differ
 * from other projects on the shared server.
 */
const PORT = Number(process.env.E2E_PORT ?? 3310)
export const BASE_URL = `http://localhost:${PORT}`

const serverEnv = {
  APP_ENV: 'test',
  APP_URL: BASE_URL,
  PORT: String(PORT),
  SESSION_SECRET: process.env.E2E_SESSION_SECRET ?? 'e2e-session-secret-0123456789abcdefghijklmnopqrstuvwxyz',
  RATE_LIMIT_KEY_SECRET: process.env.E2E_RATE_LIMIT_KEY_SECRET ?? 'e2e-ratelimit-secret-0123456789abcdefghijklmnopqrstuv',
  RATE_LIMIT_BACKEND: 'memory',
  // Lets the suite give each test its own client IP, as the reverse proxy would.
  TRUSTED_IP_HEADER: 'x-real-ip',
  POSTGRES_HOST: process.env.POSTGRES_HOST ?? '127.0.0.1',
  POSTGRES_PORT: process.env.POSTGRES_PORT ?? '5432',
  POSTGRES_DB: process.env.E2E_POSTGRES_DB ?? 'epilepsy_tracker_e2e',
  POSTGRES_USER: process.env.POSTGRES_USER ?? 'postgres',
  POSTGRES_PASSWORD: process.env.POSTGRES_PASSWORD ?? '',
}

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  forbidOnly: !!process.env.CI,
  use: {
    baseURL: BASE_URL,
    locale: 'es-ES',
    timezoneId: 'America/Mexico_City',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, testIgnore: /mobile\.spec\.ts/ },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /mobile\.spec\.ts/ },
  ],
  webServer: {
    command: `node scripts/migrate.mjs && pnpm exec next start -H 127.0.0.1 -p ${PORT}`,
    url: `${BASE_URL}/login`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: serverEnv,
    stdout: 'pipe',
  },
})
